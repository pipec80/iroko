# AUTH-01 · Email OTP

Rama local `feat/auth-01-email-otp` sobre
`27fd9173c3e3ef0321160b10b063308c2e5bc299`, en el checkout habitual de Iroko.

## Resultado nativo

| Destino                                                                         | Prueba con fixtures propios y Mailpit                                                                                                                                    | Resultado                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase CLI 3.2.0, proyecto `saas-boilerplate`, GoTrue `v2.195.0`              | `POST /signup`, espera de 61 s, `POST /otp` con `create_user: false`, verificación de ambos enlaces con `POST /verify`, login por contraseña.                            | La cuenta pendiente recibió otro correo `signup`. El envío invalidó el primer enlace. El enlace nuevo confirmó y creó sesión una vez. La contraseña original funcionó. La plantilla anterior al cambio mostraba el enlace. |
| Self-hosted `v0.8.5`, Compose 5.7.1, GoTrue `v2.198.0`, PostgreSQL `17.6.1.136` | `docker compose … up -d --pull never --wait auth`, con Auth, DB, Mailpit y un servidor interno de plantillas. Mismas operaciones nativas y variantes con `POST /resend`. | La solicitud OTP para una cuenta pendiente envió `signup`. El código confirmó, pero la contraseña original devolvió `invalid_credentials`. El reenvío nativo de alta sí preservó la contraseña.                            |

El Compose oficial se resolvió al commit
`0ee83da5e5c5c406747ffc35d293c81c144ba61f`. Auth usó el digest
`sha256:ba8c0c82c574756c835c696df2a2c698020cc408a42034013d3712e34de7964d` y
PostgreSQL `sha256:f371b5f3f2ac0a05703f33d6e6134515fb2498cab708fb948a0aeb7481467c00`.
El override enlazó únicamente Auth y Mailpit a loopback, añadió `.Token` junto
al enlace y redujo el intervalo SMTP a 1 s para las pasadas nativas. La segunda
pasada redujo el TTL a 12 s para probar expiración.

En Self-hosted pasaron código incorrecto, código vencido, reutilización,
consumo recíproco código/enlace de alta en ambos órdenes y login numérico de
cuenta confirmada. Los tipos numéricos nativos `signup` y `magiclink` se
verificaron con `POST /verify`. Una cuenta inexistente obtuvo `otp_disabled` en
GoTrue y cero correos. GoTrue usa el mismo espacio de tokens para Magic Link y
recuperación. La acción de Iroko determina el recorrido y la continuación
usando el contexto firmado de la solicitud.

Se eliminó el usuario CLI y se comprobó que no quedaran mensajes de su
fixture. `docker compose … down --volumes` retiró los recursos temporales de
ambas pasadas nativas Self-hosted. El stack oficial CLI siguió disponible.

## Iroko sobre Self-hosted

Sobre el mismo Compose fijado se añadieron Envoy 1.39.6, PostgREST 14.18,
Storage 1.98.6 y Realtime 2.174.6 al laboratorio. El primer intento de cargar
el esquema se detuvo en `20260618000002_notifications.sql` porque Realtime
todavía no había inicializado `realtime.messages`. Con Storage y Realtime
saludables, la repetición con `psql -X -q -v ON_ERROR_STOP=1 -f -` aplicó las 196
migraciones en una base nueva. Envoy publicó Auth y PostgREST en loopback.

Con Next 16.4.6 y un Chromium, una cuenta registrada con contraseña inició el
recorrido desde el botón «Enviar enlace y código» antes de confirmar. Mailpit
entregó un segundo correo de alta, la verificación por código conservó la
contraseña original y se mantuvo la sesión SSR después de recargar. El enlace
del mismo correo quedó consumido. En una sesión de navegador independiente,
la cuenta ya confirmada recibió Magic Link, inició sesión con código y
mantuvo una sola bienvenida. El RPC respondió mediante el gateway con la
credencial de servicio. Se verificó la eliminación de los contenedores,
volúmenes y red del laboratorio.

## Configuración y reversión

La consulta `email_auth_recipient_state(text)`, autorizada para esta fase,
requiere `service_role`. La migración debe preceder a la puesta en servicio de
la aplicación que la usa. Las cuentas pendientes reciben el reenvío nativo de
alta. Las confirmadas reciben `signInWithOtp` con `shouldCreateUser: false`.
La solicitud de enlace y código presenta la misma confirmación a cuentas
pendientes, confirmadas e inexistentes.

El valor por defecto de `AUTH_EMAIL_OTP_ENABLED` es `false`. Para habilitarlo
en un destino, provisionar la clave de cookie descrita en `.env.example`,
habilitar los bloques `{{ if true }}` de las dos plantillas en ese destino y
activar la opción de la aplicación. Verificar que la configuración efectiva de
GoTrue emita ocho dígitos. En `confirmation.html` el bloque activo ofrece
solo el código. En `magic_link.html` el código se agrega al enlace de
acceso de cuentas ya confirmadas.

En una reversión, apagar la opción de la aplicación y restaurar `{{ if false }}`
en ambas plantillas del destino. Las acciones de Iroko rechazan la verificación
numérica cuando la opción está apagada. GoTrue controla el consumo y la
caducidad de los códigos emitidos. El cambio de plantilla afecta los envíos
posteriores. Si el usuario recibió un código antes de la reversión, puede
solicitar un nuevo correo para recibir un enlace. En la primera pasada de GoTrue
local se verificó un código emitido antes de apagar el bloque. La verificación nativa dio HTTP 200
y consumió su enlace alternativo. Las acciones de Iroko rechazaron llamadas
directas con el flag deshabilitado.

## Alta solo por código

Con el flag activo, Iroko indica que la cuenta nueva se confirma con el
código de ocho dígitos. Un enlace antiguo de alta recibido en la ruta de
confirmación de Iroko vuelve a login para solicitar un código y conserva
una invitación válida. Los enlaces de acceso para cuentas confirmadas,
recuperación, cambio de correo e invitación conservan su tratamiento.
El cambio se aplica al correo de alta y a las rutas de Iroko. GoTrue
mantiene su mecanismo nativo para los enlaces emitidos anteriormente.

GoTrue v2.198.0 y Mailpit renderizaron los dos modos en un laboratorio
aislado. En cada modo se comprobó el correo de alta y el de reenvío,
la confirmación efectiva y el acceso posterior con la contraseña original.
El modo código entregó ocho dígitos y ningún enlace de verificación.
El modo enlace entregó el enlace sin código. Se retiró el laboratorio.

## Pasada conjunta de QA

La recuperación toma el idioma de la solicitud y termina en el formulario
de nueva contraseña. Con OTP habilitado, Iroko solicita un correo de
recuperación únicamente para una cuenta que ya confirmó su dirección. La
pantalla devuelve el mismo aviso para una cuenta pendiente o inexistente.
En esas cuentas, el recorrido de alta y reenvío sigue siendo el de
confirmación. Las comprobaciones de esta pasada quedan pendientes.

| Paso                                                           | Resultado esperado                                                                       |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Crear una cuenta con OTP encendido                             | La pantalla pide ocho dígitos y el correo de alta contiene el código.                    |
| Reenviar mientras el alta está pendiente                       | El nuevo correo usa el mismo modo de confirmación.                                       |
| Ingresar un código incorrecto y luego uno válido               | El primero muestra un error. El segundo confirma la cuenta y crea sesión.                |
| Recargar y volver a entrar con la contraseña de alta           | La sesión persiste tras la recarga. Se puede volver a entrar con la contraseña original. |
| Solicitar recuperación para una cuenta pendiente o inexistente | Aparece el aviso genérico. Iroko no solicita un correo de recuperación.                  |
| Recuperar una cuenta confirmada desde otro idioma              | El enlace abre el formulario de nueva contraseña en el idioma de la solicitud.           |
| Registrarse desde una invitación                               | Tras confirmar, se conserva el destino de la invitación y se comprueban sus permisos.    |
| Repetir un alta con el flag apagado y la plantilla por enlace  | El correo ofrece el enlace y ese enlace permite confirmar la cuenta.                     |

## Verificación inicial de la aplicación

- `supabase migration up --local` aplicó únicamente `20261201010000` después de
  cotejar el historial de PostgreSQL local y la etiqueta del contenedor oficial.
- `node scripts/run-reconciliation-db-test.mjs supabase/tests/database/63_email_auth_recipient_state.test.sql`
  aprobó las cinco aserciones sobre permisos y estados.
- `supabase gen types --local --lang typescript --schema public,billing,audit`
  confirmó la firma incorporada en `src/types/database.ts`.
- Vitest focal con `--maxWorkers=1 --no-file-parallelism` aprobó 205 pruebas en
  12 archivos. El lote pgTAP local de invitaciones, aislamiento, onboarding,
  MFA y estado del destinatario aprobó 76 aserciones en 5 archivos.
- Chromium local con la opción habilitada aprobó registro por código,
  contraseña original, bienvenida única, sesión SSR y rechazo del enlace
  consumido. Pasaron ambas invitaciones por código, MFA seguido de recuperación,
  recuperación de contraseña y sesión revocada.
- Chromium local con `CI=true`, Next dev y un worker aprobó 14 casos. Se
  omitió el recorrido que requiere la opción habilitada. Pasaron UI del flag
  apagado, confirmación por enlace, cambio de correo, invitaciones y onboarding.
  En el primer lote de regresión, el control de cambio de correo se llenó
  antes de hidratar y el botón quedó deshabilitado. La prueba ahora espera a
  que el control esté listo antes de enviar.
- `node node_modules/typescript/bin/tsc --noEmit`, Prettier focal y
  `git diff --check` salieron con código 0. El ESLint completo salió con
  0 errores y las 36 advertencias registradas en AUTH-00. Cloud, OAuth externo
  y el build del perfil CI **[NO VERIFICADO]**.

Fuentes primarias.
[GoTrue v2.195.0](https://github.com/supabase/auth/blob/v2.195.0/internal/api/magic_link.go),
[GoTrue v2.198.0](https://github.com/supabase/auth/blob/v2.198.0/internal/api/magic_link.go)
y [Compose oficial fijado](https://github.com/supabase/supabase/blob/0ee83da5e5c5c406747ffc35d293c81c144ba61f/docker/docker-compose.yml).
