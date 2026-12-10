# AUTH-06 · Laboratorio SAML y admisión por organización

Rama `feat/auth-06-saml-admission` sobre `22754dc`.

## QA local del 9 de diciembre de 2026

El propietario confirmó el recorrido de acceso SSO en Iroko local con
Keycloak. Se corrigió el correo de invitación para abrir la entrada que
ofrece SSO cuando la función está habilitada. Los enlaces anteriores a
registro también permiten continuar por SSO con el token original.
Pasaron 29 pruebas enfocadas de envío y callback. El cierre cubre el
recorrido humano local. Para una habilitación compartida siguen vigentes
las comprobaciones de aceptación final indicadas abajo.

[Instructivo de configuración y repetición](../history/ContinuidadSupabase/06-configuracion-y-qa-acceso.md)

## Contrato nativo comprobado

Compose Self-hosted `v0.8.5` en `0ee83da5e5c5c406747ffc35d293c81c144ba61f`,
GoTrue `v2.198.0`, PostgreSQL `17.6.1.136`, Keycloak `26.8.2` y Chromium.
El proyecto de laboratorio ejecutó Auth, PostgreSQL y Keycloak con puertos
de loopback. La clave RSA fue efímera. Se retiraron los contenedores,
volúmenes y archivos del laboratorio al terminar.

`GET /sso/saml/metadata` entregó el entity ID, ACS y certificado de firma del
SP. Se crearon dos realms de Keycloak y se registraron sus metadatos
separadamente en `POST /admin/sso/providers`. Chromium completó
`signInWithSSO` y el intercambio PKCE en ambos realms con solicitudes y
assertions firmadas.

El mismo correo de prueba produjo tres UUID diferentes al comparar ambos
realms con la cuenta de contraseña. La identidad de cada sesión era
`sso:<UUID de su proveedor>` y GoTrue reportó `aal1`. Iroko puede usar el
UUID nativo de proveedor como vínculo con una organización. El correo se
usa únicamente para verificar la invitación.

## Admisión en Iroko

La aplicación y el Auth Self-hosted se activan por separado. La opción de
Iroko queda apagada por defecto. La página de SSO resuelve en servidor el
identificador de la organización mediante una asignación privada y activa.
El callback verifica el proveedor nativo y consulta la admisión antes de
publicar cookies. Con invitación vigente, continúa en el recorrido que aplica
la misma comprobación de correo, rol y cupo. Con membresía existente, abre
el dashboard. La sesión web se cierra si la admisión ya no está vigente.

La migración `20261201020000_saml_organization_admission.sql` agrega la
asignación privada de proveedor a organización. Impide el alta automática
de equipos para una identidad SAML y restringe nuevas membresías al tenant
del proveedor con una invitación vigente. La migración se aplicó al stack
oficial local. `run-reconciliation-db-test.mjs` aprobó 57 aserciones en los
cuatro archivos de admisión, invitaciones, aislamiento y aprovisionamiento.
Las firmas de las dos RPC se cotejaron con los tipos regenerados localmente.
Vitest focal aprobó 47 pruebas de callback y proxy.

La segunda pasada amplió pgTAP a 18 aserciones para SAML. Confirmó acceso
posterior como miembro, conservación del rol invitado, ausencia de rol en la
otra organización, reutilización de la organización admitida y denegación al
desactivar el proveedor o quitar la membresía. La invitación consumida no se
puede volver a usar para obtener acceso. El lote compartido aprobó 104
aserciones. Las nuevas pruebas del guard verificaron el cierre de sesión y
la propagación de la cookie de salida cuando la admisión falla. El lote
de proxy, callbacks, vinculación y passkeys aprobó 96 pruebas.

El recorrido completo con Next, GoTrue y Keycloak en el mismo entorno,
la rotación de certificados y la revocación de sesiones existentes desde
el IdP quedan **[NO VERIFICADO]**. Mantener apagado el módulo hasta
completar esas pruebas de activación.

[Configuración SAML Self-hosted](https://supabase.com/docs/guides/self-hosting/self-hosted-saml-sso) ·
[Keycloak en Docker](https://www.keycloak.org/getting-started/getting-started-docker)

## Revisión técnica del 7 de diciembre de 2026

Si falla el servicio de admisión, el callback redirige a Login sin publicar
las cookies intercambiadas. Una sesión SAML emitida tampoco abre el
dashboard sin una comprobación satisfactoria. Si falla el cierre de
sesión, Login conserva el aviso y el dashboard sigue protegido.

Las dos regresiones fallaron antes de la corrección. Después aprobaron 135
pruebas en ocho archivos con
`node node_modules/vitest/vitest.mjs run --environment node --pool threads --maxWorkers=1 --no-file-parallelism 'auth/callback' lib/supabase/middleware.test.ts identity-linking passkey-login '(auth)/__tests__/actions.test.ts' recover-mfa`.
El runtime local de Docker no respondió. Las comprobaciones nativas y SQL
registradas arriba corresponden a las pasadas anteriores.

### Aceptación final

- Entrar con invitaciones para dos organizaciones, confirmar el rol y
  comprobar acceso solo a la organización admitida. Comparar el UUID con el
  de una cuenta personal con el mismo correo y verificar el AAL y MFA de Iroko.
- Quitar la membresía con una sesión abierta y comprobar dashboard, refresh,
  Data API y Storage. Las políticas revisadas para proyectos y objetos
  privados usan la membresía vigente. El control de navegación cubre la
  desactivación del proveedor. Probar ambas operaciones por separado.
- Dar de baja al usuario solo en el IdP y probar un login nuevo, el refresh y
  una sesión existente. Confirmar qué proceso aplica la baja a la membresía
  en Iroko. Repetir después de rotar el certificado del IdP.

Mantener SAML apagado hasta aprobar esas comprobaciones. SAML para usuarios
de Iroko sigue fuera de Supabase Cloud Free.
[Planes de Supabase](https://supabase.com/pricing) ·
[Sesiones de Supabase](https://supabase.com/docs/guides/auth/sessions)
