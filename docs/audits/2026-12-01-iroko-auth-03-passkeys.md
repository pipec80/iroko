# AUTH-03 · Prueba de concepto de passkeys

Rama `feat/auth-03-passkeys` sobre `186fd5f`. El laboratorio se retiró después
de comprobar la eliminación de sus contenedores, volúmenes y archivos.

GoTrue `v2.198.0`, Supabase JS `2.119.2`, Chromium con autenticador
virtual y Compose Self-hosted `v0.8.5`. El laboratorio usó el RP ID
`localhost` y el origen exacto `http://localhost:43190`. Auth y PostgreSQL
corrieron en un proyecto desechable, con puertos limitados a loopback.

Con `auth.experimental.passkey: true`, se comprobó el registro autenticado,
listado, cierre de sesión, login nativo por passkey, lectura SSR de la
cookie y recarga con el mismo usuario. El JWT de passkey reportó `aal1`.
La eliminación dejó el listado vacío y la contraseña original permitió
volver a entrar.

Iroko ofrece el inicio por passkey en Login y el alta, listado y eliminación
en Seguridad cuando `appConfig.features.passkeys` está habilitado. El
cliente experimental usa el almacenamiento de cookies SSR del SDK. El
login consulta los factores de la sesión y abre el desafío MFA existente si
hay uno verificado. Si no puede comprobarlo, intenta cerrar la sesión local
y mantiene las opciones de acceso existentes.

La opción de aplicación queda apagada por defecto. Para una prueba aislada
de Self-hosted, activar también `GOTRUE_PASSKEY_ENABLED` y configurar el RP
ID, el nombre y los orígenes exactos de WebAuthn. La reversión apaga la opción
de Iroko y la de GoTrue. Las credenciales quedan en el almacén nativo.

El RP ID estable y Windows Hello físico quedan **[NO VERIFICADO]**.
Validar el origen HTTPS publicado antes de enrolar una credencial para uso
estable. El laboratorio local no depende de ese destino.

Vitest con un worker aprobó 11 pruebas de login, continuidad de MFA y
formularios. `node node_modules/typescript/bin/tsc --noEmit` salió con código 0.
La prueba de navegador del PoC ejercitó el SDK y la lectura SSR de la cookie.
El recorrido completo en la interfaz de Iroko con passkeys habilitadas
queda **[NO VERIFICADO]**.

## Revisión técnica del 7 de diciembre de 2026

Seguridad permite retirar una passkey desde una sesión autenticada en un
contexto seguro aunque el navegador carezca de WebAuthn. El alta sigue
requiriendo WebAuthn. La regresión simula el SDK y comprueba que se solicita
la baja de la credencial elegida y que la lista se actualiza.

Pasaron 17 pruebas de gestión, login, MFA y formularios con
`node node_modules/vitest/vitest.mjs run --pool threads --maxWorkers=1 --no-file-parallelism passkeys-card passkey-login auth-form-contracts`.
Docker no respondió, por lo que se conserva la evidencia de Chromium virtual
del PoC anterior. La prueba con el servidor Auth y la interfaz de Iroko
queda para la QA final.

Para el dominio de Iroko, el RP ID candidato es `www.chelipe.com` y el origen
exacto es `https://www.chelipe.com`, según la configuración de Vercel
registrada en la [bitácora de ejecución](2026-12-01-iroko-auth-execution.md).
El sondeo de esta revisión no pudo resolver el host. Antes de activar la
opción, confirmar que el login HTTPS se sirve desde ese origen y que Auth
tiene el mismo RP ID y origen configurados. Cambiar el RP ID invalida las
credenciales registradas para el anterior.

En la QA final, registrar una passkey con Windows Hello, cerrar sesión,
volver a entrar con el mismo usuario y recargar el dashboard. Si hay MFA
configurado, completar su desafío. Eliminar la passkey desde Seguridad y
comprobar que se puede volver a entrar con la contraseña.

[API experimental de passkeys](https://supabase.com/docs/guides/auth/passkeys) ·
[Configuración Self-hosted](https://supabase.com/docs/guides/self-hosting/self-hosted-passkeys)
