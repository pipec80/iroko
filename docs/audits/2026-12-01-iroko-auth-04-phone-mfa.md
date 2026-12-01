# AUTH-04 · MFA por SMS

El laboratorio Self-hosted usó GoTrue 2.198.0 y PostgreSQL 17.6.1.136. Una cuenta de prueba entró con contraseña en `aal1`, enroló un factor telefónico, solicitó el desafío por SMS y recibió seis dígitos en el receptor SQL temporal del hook Send SMS. GoTrue rechazó un código incorrecto y elevó la sesión a `aal2` con el código válido. Se verificó la eliminación del laboratorio y de sus fixtures.

La aplicación mantiene TOTP como primera opción y conserva los códigos de recuperación. El desafío SMS exige un factor verificado de la sesión actual. La verificación usa el identificador de ese desafío. Solicitar otro envío es una acción separada sujeta a los límites de GoTrue. Tanto el flag de aplicación como los flags nativos de alta y verificación quedan apagados.

Twilio publica precios por uso para Chile y una prueba de 30 días con destinatarios verificados. La prueba es insuficiente para ofrecer el servicio bajo la restricción de costo cero. Entrega a un móvil chileno, recorrido completo de Iroko con SMS habilitado y límites y expiración bajo carga **[NO VERIFICADO]**. No hubo envíos a teléfonos reales.

Antes de habilitar, validar entrega, expiración, reintentos y límites con el proveedor aprobado, incluido el recorrido de recuperación. Para revertir con cuentas enroladas, conservar temporalmente su método de verificación mientras migran a TOTP o recuperan el acceso.

[Telefonía Self-hosted](https://supabase.com/docs/guides/self-hosting/self-hosted-phone-mfa) · [Prueba de Twilio](https://www.twilio.com/docs/usage/tutorials/how-to-use-your-free-trial-account) · [Tarifas de Twilio para Chile](https://www.twilio.com/en-us/sms/pricing/cl)
