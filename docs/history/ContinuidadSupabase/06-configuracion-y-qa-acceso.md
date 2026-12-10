# Configuración y QA de acceso de Iroko

AUTH-06 SAML y decisiones de correo. QA local del 9 de diciembre de 2026.

## Perfiles de inicio de sesión

Contraseña. Deja AUTH_EMAIL_OTP_ENABLED y AUTH_MAGIC_LINK_ENABLED en false. Si la cuenta tiene MFA inscrito, Iroko pide el segundo paso antes del dashboard.

OTP por correo. Activa AUTH_EMAIL_OTP_ENABLED y configura AUTH_EMAIL_OTP_COOKIE_SECRET. En el perfil OTP local, activa el bloque del código y apaga el del enlace en magic_link.html. Para alta nueva activa el bloque de código en confirmation.html. GoTrue usa ocho dígitos y una vigencia de 3.600 segundos en este perfil. Mantén la vigencia del texto alineada con la configuración.

Enlace de acceso. Deja OTP apagado y activa AUTH_MAGIC_LINK_ENABLED. En magic_link.html activa solo el bloque de enlace. Si se habilitan ambos métodos, valida cada opción y la plantilla efectiva, pues GoTrue comparte la plantilla de acceso entre ambos. MFA se comprueba después del método de entrada cuando corresponde.

## Para probar SAML en otra sesión

1. Usa el stack local completo saas-boilerplate y Keycloak local. Verifica que la app, Auth, Studio y Mailpit respondan. Usa LOCAL_VALIDATION=true con orígenes de loopback y NEXT_PUBLIC_AUTH_SAML_ENABLED=true únicamente en el perfil QA. Reinicia la app si el proceso no recarga las variables. Si sirves una build, genera una nueva.

2. En el Auth local habilita GOTRUE_SAML_ENABLED y configura GOTRUE_SAML_PRIVATE_KEY con una clave RSA de laboratorio. Comprueba /auth/v1/sso/saml/metadata. Conserva el contenedor de Auth anterior y los datos. Si recreas el lab, vuelve a registrar los metadatos en ambos sentidos. El procedimiento oficial está enlazado al final.

3. Importa los metadatos de Supabase en un cliente SAML de Keycloak. Configura las firmas y la entrega del correo, registra los metadatos del IdP vía Admin API de Supabase y asocia el UUID del proveedor al equipo en private.saml_organization_providers. Confirma la asociación por identificador del equipo. En este QA fue mi-organizacin.

4. Crea dos identidades nuevas de prueba en Keycloak. Desde Iroko invita al primer correo y abre el enlace nuevo en una ventana privada desde Mailpit. Elige Entrar con SSO de empresa, escribe el identificador y accede en Keycloak. Debes volver al dashboard del equipo invitado. Supabase crea la identidad SAML en el primer acceso.

5. En una sesión privada separada usa la segunda identidad sin invitar. Iroko debe denegar el acceso. Si la invitas después, deja de ser un control negativo. Las invitaciones viejas que abren registro conservan un botón SSO cuando la función está habilitada.

## Cierre y seguimiento

El propietario confirmó el recorrido de SSO local. Antes de habilitarlo para un entorno compartido, repite con dos organizaciones, comprueba aislamiento, baja de membresía, sesiones tras baja en el IdP y rotación del certificado.

MFA por SMS quedó aprobado en QA local con Twilio Verify Trial. El propietario agregó el factor, confirmó el código de seis dígitos y volvió a iniciar sesión con SMS hasta el dashboard. El texto «sample test» queda como observación de marca en Twilio Verify. El inicio de sesión solo con SMS se prueba aparte y sigue apagado. OIDC y OAuth 2.1 siguen condicionados al proveedor o cliente concreto.

## Referencias

[Configuración oficial SAML autohospedada](https://supabase.com/docs/guides/self-hosting/self-hosted-saml-sso)

[Planilla QA de Iroko](https://docs.google.com/spreadsheets/d/16_eHqYwc3Ugp9SNLop35Id1Rt_LC4KXXiEK0cW8St-Q/edit)
