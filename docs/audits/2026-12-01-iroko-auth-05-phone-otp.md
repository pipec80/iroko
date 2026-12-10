# AUTH-05 · Inicio de sesión con código SMS

## Contraste con QA local del 9 de diciembre de 2026

El propietario reportó una entrada que percibió como solo SMS después de
retirar MFA. Los eventos recientes de Auth mostraron entradas con contraseña,
desafíos SMS de MFA y retiros de factores. No registraron una solicitud
`/otp` seguida de `/verify` para abrir sesión. `phoneOtp` sigue apagado.
La prueba integrada de AUTH-05 queda pendiente.

El laboratorio Self-hosted usó GoTrue 2.198.0 y PostgreSQL 17.6.1.136. Con el hook Send SMS y salida a internet bloqueada, se obtuvo un código de seis dígitos para un número confirmado. GoTrue autenticó el mismo UUID y conservó el correo confirmado. La sesión quedó en `aal1`. Una solicitud para un número inexistente con `create_user:false` obtuvo `otp_disabled` y la base quedó sin una cuenta para ese número. Se retiraron el receptor temporal, los fixtures y los contenedores.

Iroko consulta el número en `auth.users` con un RPC de servidor antes de solicitar y verificar el código. Requiere correo y teléfono confirmados. El número de contacto del perfil queda fuera del recorrido. Una cuenta cuyo segundo factor SMS usa el mismo número entra por otro método. Iroko vuelve a comprobar el UUID y la elegibilidad antes de escribir las cookies de sesión. Aplica el desafío MFA existente cuando corresponde y conserva los destinos internos, incluidas las invitaciones.

`supabase migration up --local` aplicó `20261201030000` en el proyecto `saas-boilerplate`. El runner local de pgTAP aprobó 38 aserciones de elegibilidad telefónica, recuperación MFA y elegibilidad por correo. La firma RPC se comprobó contra los tipos generados desde ese destino.

Vitest en un worker aprobó 227 pruebas de acciones Auth, formularios, MFA, callback, proxy, invitaciones y validación. `node node_modules/typescript/bin/tsc --noEmit` aprobó.

El flag `phoneOtp` y el alta por SMS quedan apagados. La habilitación requiere un proveedor autorizado, probar el recorrido completo de Next con GoTrue y verificar en el destino los límites, expiración y reintentos. También requiere una regla en el gateway que impida eludir la comprobación de elegibilidad mediante las variantes telefónicas de los endpoints públicos de Auth. El gateway debe preservar confirmación y acceso por correo. Recorrido integrado con SMS habilitado, política efectiva del gateway, entrega real y Cloud **[NO VERIFICADO]**.

Para revertir, apagar el acceso en la aplicación y en el gateway. Se puede retirar el RPC en una migración posterior cuando el código deje de consumirlo.

## Revisión técnica del 7 de diciembre de 2026

La solicitud de un código conserva la misma respuesta pública si falla el
transporte SMS. La regresión simuló una excepción del SDK y falló antes del
cambio. El aviso del servidor usa un identificador de acción y omite el
número, el código y el detalle de la excepción.

Pasaron 144 pruebas en seis archivos con
`node node_modules/vitest/vitest.mjs run --pool threads --maxWorkers=1 --no-file-parallelism auth-form-contracts '(auth)/__tests__/actions.test.ts' recover-mfa mfa-setup mfa-identity lib/supabase/middleware.test.ts`.
Docker no respondió. La evidencia nativa y de pgTAP corresponde al
laboratorio anterior. Se conservan apagados `phoneOtp` y el alta por SMS.

Para la QA final, comprobar que un móvil chileno verificado en Auth abre la
misma cuenta y conserva MFA y el destino de la invitación cuando apliquen.
Comprobar que un número desconocido, un número solo de contacto, un correo
pendiente y el mismo móvil usado como segundo factor quedan sin acceso por
SMS. Con proveedor autorizado, verificar el reenvío, la caducidad, CAPTCHA y
los límites. Antes de habilitar, confirmar la política efectiva del gateway
y la continuidad de los flujos de correo. Estos casos quedaron en la fila
AUTH-05 de la planilla de QA.

[Telefonía Self-hosted](https://supabase.com/docs/guides/self-hosting/self-hosted-phone-mfa) · [Supabase JS signInWithOtp](https://supabase.com/docs/reference/javascript/auth-signinwithotp)
