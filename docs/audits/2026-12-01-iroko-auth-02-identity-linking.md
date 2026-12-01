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

## Activación y verificación pendiente

La opción de Iroko queda apagada por defecto y solicita un origen Auth
privado distinto del público antes de ofrecer mutaciones. El gateway público
del destino debe denegar la autorización y eliminación de identidad
directas y la vinculación vía ID token. El gateway privado debe admitir las
mutaciones únicamente desde el servidor de Iroko. Los inicios OAuth
ordinarios por navegador siguen usando el gateway público.

Antes de activar la beta, comprobar esa política en el destino y completar
con una cuenta de QA el consentimiento, la cancelación, la colisión, la
desvinculación y la conservación de UUID y membresías. El callback real de
Google y la política final de gateway quedan **[NO VERIFICADO]**.

[Vinculación nativa de Supabase](https://supabase.com/docs/guides/auth/auth-identity-linking) ·
[GoTrue v2.198.0](https://github.com/supabase/auth/blob/v2.198.0/internal/api/identity.go)
