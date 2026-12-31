# Servicios externos

Todo servicio externo es voluntario, salvo Supabase. Sin clave está apagado y la
app funciona igual. Con la clave a medias, la app no arranca y dice qué falta.

- [`src/lib/config/services.ts`](../../src/lib/config/services.ts) decide si cada
  servicio está activo, apagado o incompleto. Es la única lista.
- [`src/env.ts`](../../src/env.ts) valida el formato de cada variable. Una línea
  vacía cuenta como ausente.
- `pnpm setup:check` muestra el estado de todos sin mostrar valores. Termina con
  error si algo está incompleto.

## Qué detiene el arranque

`next.config.ts` revisa los servicios en `pnpm dev`, `pnpm build` y `pnpm start`.
[`src/instrumentation.ts`](../../src/instrumentation.ts) revisa además lo básico
antes de atender la primera petición, y registra los servicios apagados.

El captcha, el SMTP de Supabase Auth y el acceso con Google se configuran en
Supabase, así que la app no puede comprobarlos: salen como «revisar a mano».

## Qué pasa con cada servicio apagado

| Servicio | Sin configurar                                                                                                                                                   |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Correo   | Contacto muestra sus datos sin el formulario. No se crean invitaciones, porque su enlace solo viaja en el correo. Los avisos quedan dentro de la app             |
| Pagos    | Desaparecen Precios, los planes de la portada, el módulo Facturación y los enlaces a planes. Los webhooks de cobros anteriores siguen funcionando con sus claves |
| Sentry   | No se envían errores                                                                                                                                             |
| PostHog  | No se carga ni se envía nada                                                                                                                                     |

Los pagos se encienden al compilar: después de cambiar `BILLING_DEFAULT_PROVIDER`,
vuelve a ejecutar `pnpm build`.

La pasarela simulada no cobra. En modo producción exige `ALLOW_MOCK_BILLING=true`,
y aun así su pago solo funciona en un equipo local. Stripe está en desarrollo.

`MAILPIT_URL` solo sirve en local. Una app publicada no arranca con ella.

## Regla para sumar un servicio

1. **Sin clave, apagado.** No carga scripts, no hace peticiones, no cambia las
   cabeceras de seguridad y no muestra botones que no funcionan.
2. **A medias, avisa.** El arranque se detiene y dice qué variable falta, para qué
   sirve y dónde conseguirla.
3. **Si falla, no arrastra a la app.** El error queda en el registro y la persona
   puede seguir.
4. **Un solo punto de entrada.** La app llama a una función propia, nunca
   directamente al proveedor.
5. **Nada fijo.** Cuenta, región, dominio y remitente salen de la configuración.
6. **Consentimiento** para lo que mida o siga a las personas.
7. **Se entrega completo:** línea comentada en `.env.example`, forma en
   `src/env.ts`, fila en `src/lib/config/services.ts`, sección en esta página y una
   prueba con el servicio apagado y otra por cada configuración a medias.
