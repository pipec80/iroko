# AUTH-04 · MFA por SMS

## QA local con Twilio Verify — 9 de diciembre de 2026

El propietario confirmó el alta del factor con un SMS real y el reingreso
con correo, contraseña y desafío SMS hasta el dashboard. Se usó Twilio
Verify Trial y un móvil verificado. Se corrigió la colisión con factores
sin nombre asignando `SMS` al factor nuevo. El prefijo «sample test» del
mensaje quedó como observación para revisar en el servicio Verify.
El perfil local conserva MFA por SMS activo. El ingreso solo con SMS y
la validación en Cloud siguen pendientes.

El laboratorio Self-hosted usó GoTrue 2.198.0 y PostgreSQL 17.6.1.136. Una cuenta de prueba entró con contraseña en `aal1`, enroló un factor telefónico, solicitó el desafío por SMS y recibió seis dígitos en el receptor SQL temporal del hook Send SMS. GoTrue rechazó un código incorrecto y elevó la sesión a `aal2` con el código válido. Se verificó la eliminación del laboratorio y de sus fixtures.

La aplicación mantiene TOTP como primera opción y conserva los códigos de recuperación. El desafío SMS exige un factor verificado de la sesión actual. La verificación usa el identificador de ese desafío. Solicitar otro envío es una acción separada sujeta a los límites de GoTrue. Tanto el flag de aplicación como los flags nativos de alta y verificación quedan apagados.

El 1 de diciembre de 2026 se contrastaron tres proveedores nativos de GoTrue. Los precios publicados excluyen los posibles cargos adicionales del operador.

| Proveedor          | Chile y tarifa                                                                                           | Condición de prueba o límite                                                                                                                                                                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Twilio SMS         | USD 0,0797 por segmento saliente a móvil                                                                 | La prueba publicada dura 30 días, incluye 100 SMS y admite hasta cinco destinatarios verificados en el país de registro. [Tarifa](https://www.twilio.com/en-us/sms/pricing/cl) · [Prueba](https://www.twilio.com/docs/usage/tutorials/how-to-use-your-free-trial-account)                                            |
| Bird (MessageBird) | USD 0,070 por segmento saliente                                                                          | Pago por uso, con límite publicado de 60 solicitudes Send API por minuto en esa modalidad. [Tarifa y límites](https://bird.com/pricing/sms/cl)                                                                                                                                                                       |
| Vonage             | Documenta soporte para móviles chilenos con prefijo `+569`. Tarifa efectiva por red **[NO VERIFICADO]**. | Prueba restringida al número registrado y hasta cuatro números de prueba verificados. [Cobertura](https://api.support.vonage.com/hc/en-us/articles/204017513-Chile-SMS-Features-and-Restrictions) · [Prueba](https://api.support.vonage.com/hc/en-us/articles/212554438-What-are-the-limitations-of-a-trial-account) |

La evaluación documental no identificó un servicio que permita ofrecer SMS a costo cero. Entrega a un móvil chileno, recorrido completo de Iroko con SMS habilitado y límites y expiración bajo carga **[NO VERIFICADO]**.

Antes de habilitar, validar entrega, expiración, reintentos y límites con el proveedor aprobado, incluido el recorrido de recuperación. Para revertir con cuentas enroladas, conservar temporalmente su método de verificación mientras migran a TOTP o recuperan el acceso.

## Revisión técnica del 7 de diciembre de 2026

Al recibir un desafío SMS nuevo, el formulario limpia el código anterior y
usa el identificador del nuevo desafío. El enlace a recuperación sigue
disponible. La prueba de regresión falló antes de la corrección. También se
ajustaron las pruebas compartidas de recuperación por correo para fijar el
modo OTP y el estado de confirmación de la cuenta en cada caso.

Pasaron 143 pruebas en seis archivos con
`node node_modules/vitest/vitest.mjs run --pool threads --maxWorkers=1 --no-file-parallelism auth-form-contracts '(auth)/__tests__/actions.test.ts' recover-mfa mfa-setup mfa-identity lib/supabase/middleware.test.ts`.
Las llamadas de MFA en estas pruebas usan el SDK simulado. El laboratorio
anterior aporta la evidencia de elevación nativa a `aal2`.

Mantener MFA por SMS desactivado para la oferta actual. Supabase alojado
cobra por habilitar MFA telefónico y el proveedor cobra la entrega de SMS.
No se enviaron mensajes reales en esta revisión.
[Facturación de MFA telefónico de Supabase](https://supabase.com/docs/guides/platform/manage-your-usage/advanced-mfa-phone)

En la QA final y con proveedor autorizado, enrolar un móvil chileno, cerrar
sesión y volver a entrar con contraseña. Confirmar que TOTP se ofrece primero
si está enrolado. Probar código incorrecto, vencimiento, reenvío, limpieza del
código anterior, límites de envío y elevación a `aal2` con el último código.
En otra pasada con la cuenta de prueba, comprobar la recuperación estricta y
volver a entrar en una sesión nueva.

[Telefonía Self-hosted](https://supabase.com/docs/guides/self-hosting/self-hosted-phone-mfa)
