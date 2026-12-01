# AUTH-04 · MFA por SMS

El laboratorio Self-hosted usó GoTrue 2.198.0 y PostgreSQL 17.6.1.136. Una cuenta de prueba entró con contraseña en `aal1`, enroló un factor telefónico, solicitó el desafío por SMS y recibió seis dígitos en el receptor SQL temporal del hook Send SMS. GoTrue rechazó un código incorrecto y elevó la sesión a `aal2` con el código válido. Se verificó la eliminación del laboratorio y de sus fixtures.

La aplicación mantiene TOTP como primera opción y conserva los códigos de recuperación. El desafío SMS exige un factor verificado de la sesión actual. La verificación usa el identificador de ese desafío. Solicitar otro envío es una acción separada sujeta a los límites de GoTrue. Tanto el flag de aplicación como los flags nativos de alta y verificación quedan apagados.

El 1 de diciembre de 2026 se contrastaron tres proveedores nativos de GoTrue. Los precios publicados excluyen los posibles cargos adicionales del operador.

| Proveedor | Chile y tarifa | Condición de prueba o límite |
| --- | --- | --- |
| Twilio SMS | USD 0,0797 por segmento saliente a móvil | La prueba publicada dura 30 días, incluye 100 SMS y admite hasta cinco destinatarios verificados en el país de registro. [Tarifa](https://www.twilio.com/en-us/sms/pricing/cl) · [Prueba](https://www.twilio.com/docs/usage/tutorials/how-to-use-your-free-trial-account) |
| Bird (MessageBird) | USD 0,070 por segmento saliente | Pago por uso, con límite publicado de 60 solicitudes Send API por minuto en esa modalidad. [Tarifa y límites](https://bird.com/pricing/sms/cl) |
| Vonage | Documenta soporte para móviles chilenos con prefijo `+569`. Tarifa efectiva por red **[NO VERIFICADO]**. | Prueba restringida al número registrado y hasta cuatro números de prueba verificados. [Cobertura](https://api.support.vonage.com/hc/en-us/articles/204017513-Chile-SMS-Features-and-Restrictions) · [Prueba](https://api.support.vonage.com/hc/en-us/articles/212554438-What-are-the-limitations-of-a-trial-account) |

La evaluación documental no identificó un servicio que permita ofrecer SMS a costo cero. Entrega a un móvil chileno, recorrido completo de Iroko con SMS habilitado y límites y expiración bajo carga **[NO VERIFICADO]**.

Antes de habilitar, validar entrega, expiración, reintentos y límites con el proveedor aprobado, incluido el recorrido de recuperación. Para revertir con cuentas enroladas, conservar temporalmente su método de verificación mientras migran a TOTP o recuperan el acceso.

[Telefonía Self-hosted](https://supabase.com/docs/guides/self-hosting/self-hosted-phone-mfa)
