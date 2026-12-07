# AUTH-02 · Vinculación de Google

Implementación local sobre `f4f5472b987f5492953b671686b3e48ba6d4d0f1`
en `feat/auth-02-identity-linking`. AUTH-01 queda en su commit local
`f4f5472`.

La sección de Seguridad lista la identidad Google mediante Supabase. Una
mutación requiere una sesión interactiva de los últimos diez minutos,
comprobada con el AMR firmado de esa misma sesión. Con un factor verificado
se requiere AAL2. Las sesiones SAML e impersonadas quedan fuera. La
desvinculación usa la identidad Google que devuelve GoTrue para el usuario y
exige otra identidad asociada al correo confirmado de acceso.

El mismo callback PKCE distingue explícitamente la vinculación de un login
OAuth ordinario. La intención se firma con el UUID y la sesión de inicio.
Las cookies de la respuesta vinculada se escriben solo cuando GoTrue devuelve
el UUID original con la identidad Google. La cancelación y los errores vuelven
a Seguridad. La aplicación delega la decisión de colisión en GoTrue.

GoTrue guarda la vinculación antes de redirigir a Iroko. Si cambia la sesión
original durante el consentimiento, el callback de Iroko puede rechazar las
cookies y mostrar un error aunque Google ya figure vinculado. La QA debe
comprobar el estado en Seguridad al volver a entrar con la cuenta original.
[Callback OAuth de GoTrue v2.195.0](https://github.com/supabase/auth/blob/v2.195.0/internal/api/external.go#L176-L215)

## Verificación nativa

GoTrue CLI `v2.195.0` con SDK `2.119.2` devolvió un AMR de contraseña fechado y
la identidad de correo de un fixture propio. `getUserIdentities()` y
`linkIdentity({ provider: 'google' })` respondieron en el stack oficial
`saas-boilerplate`. La URL resultante tenía origen Google y estado OAuth.
Se eliminó el fixture del stack oficial.

Vitest con un worker y entorno Node aprobó 12 pruebas en cuatro archivos.
Se comprobó el gate de sesión, el rechazo de desvinculación sin otro acceso,
el transporte privado, la cancelación y el descarte de cookies de otro UUID.
`node node_modules/typescript/bin/tsc --noEmit` salió con código 0.

El contenedor arrancado con la configuración anterior reportó Google y
vinculación manual habilitados. El cambio de `supabase/config.toml` lleva el
valor por defecto a apagado para un arranque nuevo. La configuración de
ese contenedor en ejecución conserva los valores del arranque anterior.

## Revisión técnica del 7 de diciembre de 2026

El control de sesión usa la misma comprobación SAML que el callback para
reconocer tanto `app_metadata.provider` como `app_metadata.providers`.
La prueba nueva falló antes de la corrección. Después aprobaron 16 pruebas en
cinco archivos, incluidas las regresiones del callback de SAML, con
`node node_modules/vitest/vitest.mjs run --environment node --pool threads --maxWorkers=1 --no-file-parallelism identity-linking identity-link.test.ts identity-actions saml-admission`.
`node node_modules/typescript/bin/tsc --noEmit` terminó con código 0.
El motor local de Docker no respondió al consultar la configuración activa
de GoTrue, que queda **[NO VERIFICADO]** para esta revisión.

## Activación y verificación pendiente

La opción de Iroko queda apagada por defecto y solicita un origen Auth
privado distinto del público antes de ofrecer mutaciones. El gateway público
del destino debe denegar la autorización y eliminación de identidad
directas y la vinculación vía ID token. El gateway privado debe admitir las
mutaciones únicamente desde el servidor de Iroko. Los inicios OAuth
ordinarios por navegador siguen usando el gateway público.

El repositorio carece de una política de gateway versionada para ese destino.
Mantener apagadas la opción de Iroko y la vinculación manual nativa hasta
verificar el aislamiento en el entorno de destino, incluyendo el origen nativo
de Auth y la ruta de vinculación vía ID token.

En la QA humana final, completar con cuentas de prueba el consentimiento, la
cancelación, la colisión, la desvinculación con un acceso de respaldo y la
conservación de UUID y membresías. El callback real de Google y la política
efectiva del gateway quedan **[NO VERIFICADO]**.

[Vinculación nativa de Supabase](https://supabase.com/docs/guides/auth/auth-identity-linking) ·
[GoTrue v2.198.0](https://github.com/supabase/auth/blob/v2.198.0/internal/api/identity.go)
