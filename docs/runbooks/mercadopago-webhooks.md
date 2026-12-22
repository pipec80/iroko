# Webhooks de Mercado Pago (Suscripciones)

Guía para configurar, probar y diagnosticar los avisos que Mercado Pago envía a
Iroko. Solo cubre Suscripciones en Chile. Última validación: 2026-12-22.

## 1. Requisitos

| Requisito       | Qué exige Mercado Pago                                                                                                                    | Cómo lo cumple Iroko                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Dirección       | URL HTTPS pública. No puede ser `localhost`.                                                                                              | `https://www.chelipe.com/api/webhooks/mercadopago`. Sin `www` el sitio responde `308` y el aviso se pierde.                     |
| Respuesta       | `200` o `201` en menos de 22 segundos.                                                                                                    | `200` al terminar. Consulta la API con un límite de 10 segundos y avisa en los registros desde 15.                              |
| Reintentos      | Cada 15 minutos sin confirmación; después del tercero el plazo se alarga.                                                                 | Los errores temporales responden `500` para que Mercado Pago reintente.                                                         |
| Firma           | HMAC-SHA256 con la clave secreta de la aplicación, en `x-signature`.                                                                      | Se valida antes de leer nada. Rechaza firmas de más de 5 minutos.                                                               |
| Repetidos       | El mismo aviso puede llegar más de una vez.                                                                                               | El repetido responde `duplicate`. Si el aviso no trae un `id` utilizable, se usa suscripción + estado + `last_modified`.        |
| Contenido       | El aviso solo trae el tópico y el identificador.                                                                                          | Siempre se consulta el recurso en la API y se usa ese estado.                                                                   |
| Prueba y cuenta | Suscripciones no emite credenciales de prueba: se usan las **de producción de la cuenta vendedora de prueba**. En real, las de tu cuenta. | `MERCADOPAGO_ACCESS_TOKEN` y `MERCADOPAGO_WEBHOOK_SECRET` deben ser de la misma aplicación. Al cambiar de cuenta cambian ambas. |

### Aviso de ejemplo

```http
POST /api/webhooks/mercadopago?data.id=<ID>&type=subscription_preapproval
x-signature: ts=1704908010,v1=<HMAC en hexadecimal>
x-request-id: <ID de la solicitud>

{ "id": 12345, "type": "subscription_preapproval", "action": "updated", "data": { "id": "<ID>" } }
```

El texto que se firma es `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`. El
`data.id` sale de la URL, en minúsculas. Si un valor no viene, se omite su parte.

## 2. Receptor

El receptor ya existe. No crees otro:

- Entrada y cuerpo sin procesar: [route.ts](../../src/app/api/webhooks/[provider]/route.ts).
- Firma y consulta del recurso: [mercadopago.ts](../../src/lib/billing/providers/mercadopago.ts).
- Persistencia, repetidos y registros: [webhook-handler.ts](../../src/lib/billing/webhook-handler.ts).

Ejemplo mínimo de la validación, solo para entenderla (Node.js 24, sin SDK):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function isValidSignature({ dataId, requestId, ts, v1, secret }) {
  const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest();
  const received = Buffer.from(v1, 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}
```

## 3. Configuración

En _Tus integraciones_ → la aplicación que cobra → _Webhooks_ → _Configurar
notificaciones_:

- **URL:** `https://www.chelipe.com/api/webhooks/mercadopago`
- **Eventos:** Pagos (`payment`), Planes y suscripciones
  (`subscription_preapproval`, `subscription_authorized_payment`) y Reclamos
  (`topic_claims_integration_wh`).

La clave secreta de esa pantalla va en `MERCADOPAGO_WEBHOOK_SECRET`.

La documentación se contradice. La guía de
[notificaciones de Suscripciones](https://www.mercadopago.cl/developers/es/docs/subscriptions/subscription-notifications)
indica configurar el panel y dice que la suscripción no tiene un campo para la
URL. La de [webhooks](https://www.mercadopago.cl/developers/es/docs/subscriptions/additional-content/your-integrations/notifications/webhooks)
dice que el panel no sirve para Suscripciones. En Iroko **manda el panel**: el
2026-12-21 los avisos llegaron al corregir solo esa URL. Por eso Iroko no envía
ninguna URL al crear la suscripción.

No uses `save_webhook` del MCP mientras muestre la aplicación
`2362506445185072`: la que cobra es `1941001846461879`.

## 4. Simulación local

El simulador del MCP solo sirve para Orders, no para Suscripciones. Esta prueba
firma avisos y los envía al receptor local. Consulta datos reales de la cuenta de
prueba, sin modificarlos.

1. Levanta Supabase local y la aplicación (`pnpm dev`). `.env.local` necesita
   `BILLING_DEFAULT_PROVIDER=mercadopago` y las tres variables `MERCADOPAGO_*`.
2. Guarda este ejemplo fuera del repositorio y ejecútalo desde la raíz con
   `node --env-file=.env.local <archivo> <tópico> <id>`:

```js
// Ejemplo de prueba: solo contra localhost.
import { createHmac, randomUUID } from 'node:crypto';

const [type, dataId, id = randomUUID()] = process.argv.slice(2);
const origin = process.env.WEBHOOK_TEST_ORIGIN ?? 'http://localhost:3000';
const ts = String(Date.now());
const requestId = randomUUID();
const v1 = createHmac('sha256', process.env.MERCADOPAGO_WEBHOOK_SECRET)
  .update(`id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`)
  .digest('hex');

const response = await fetch(
  `${origin}/api/webhooks/mercadopago?data.id=${encodeURIComponent(dataId)}&type=${type}`,
  {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-request-id': requestId,
      'x-signature': `ts=${ts},v1=${v1}`,
    },
    body: JSON.stringify({ id, type, action: 'updated', data: { id: dataId } }),
  },
);
console.log(response.status, await response.text());
```

Para que un aviso se aplique, la base local debe tener la compra
(`billing.checkout_intents`) con el mismo `external_reference`.

### Resultado del 2026-12-22

Con una suscripción de prueba real y la base local, los once casos dieron lo
esperado:

| Caso                                    | Respuesta | Resultado                   |
| --------------------------------------- | --------- | --------------------------- |
| Firma inválida                          | `400`     | `invalid_signature`         |
| Firma de hace 10 minutos                | `400`     | `invalid_signature`         |
| Identificador de la URL ≠ el del cuerpo | `400`     | `invalid_signature`         |
| Cobro de la suscripción                 | `200`     | `applied`, factura pagada   |
| Suscripción autorizada                  | `200`     | `applied`, acceso activo    |
| Suscripción repetida                    | `200`     | `duplicate`                 |
| Cobro repetido                          | `200`     | `duplicate`                 |
| Pago del mismo cobro                    | `200`     | `applied`, sin otra factura |
| Tópico que no usamos                    | `200`     | `ignored`                   |
| Recurso inexistente                     | `500`     | Mercado Pago reintenta      |
| Reclamo que no se puede leer            | `200`     | Registrado sin detalle      |

## 5. Comprobación después de un aviso real

```sql
SELECT event_type, created_at, processed_at
FROM billing.events WHERE provider = 'mercadopago' ORDER BY id DESC LIMIT 5;
```

- `billing.checkout_intents.status` pasa a `confirmed`.
- `billing.subscriptions.status` pasa a `active`, con fin de período.
- `billing.invoices` tiene una sola factura `paid` por cobro.

## 6. Fallas

| Síntoma                                         | Qué revisar                                                                                                                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No llega nada                                   | La URL del panel (con `www`), los eventos marcados y la aplicación correcta.                                                                            |
| `400 invalid_signature`                         | La clave secreta es de otra aplicación, o el reloj difiere más de 5 minutos.                                                                            |
| `500 provider_verification_failed`              | La API no respondió, el recurso no existe o el token es de otra cuenta.                                                                                 |
| `mercadopago_fetch_failed_429` en los registros | Demasiadas consultas seguidas a la API. Iroko ya repitió la lectura una vez; responde `500` y Mercado Pago reintenta. Al simular, espera unos segundos. |
| `billing.webhook.notification_id_unusable`      | El aviso trae un `id` que no se puede leer con exactitud. No se pierde: se usa la clave de respaldo.                                                    |
| `500 billing_correlation_failed`                | El pago no se pudo asociar a una compra de Iroko.                                                                                                       |
| El aviso se perdió del todo                     | Las tareas de recuperación y conciliación. Ver [conciliación de pagos](billing-reconciliation.md).                                                      |

## Lista final

- [ ] URL con `www` y los tres eventos en la aplicación que cobra.
- [ ] Token y clave secreta de esa misma aplicación en Vercel.
- [ ] Simulación local con los casos de la tabla.
- [ ] Una compra de prueba en `www` confirmada en pantalla.
- [ ] Recuperación y conciliación programadas en Supabase Cloud.

**[NO VERIFICADO]:** un aviso real de reclamo, uno de renovación y los plazos de
reintento medidos por Iroko.
