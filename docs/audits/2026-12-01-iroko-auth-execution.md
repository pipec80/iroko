# Evolución de Auth de Iroko

El trabajo parte de `main` en `27fd917` y avanza en ramas locales apiladas en el checkout principal. La rama final `feat/auth-05-phone-otp` incluye los seis commits de los módulos y la corrección del baseline de onboarding.

| ID      | Rama y commit local                         | Evidencia                                                                                                                                                                           | Aceptación pendiente                                             |
| ------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| AUTH-00 | Baseline de `main` en `27fd917`             | Preflight, GoTrue CLI 2.195 y baseline corregido de Chrome, 8 de 8                                                                                                                  | Aceptación Cloud de los cambios de esta rama                     |
| AUTH-01 | `feat/auth-01-email-otp` · `f4f5472`        | [Email OTP](2026-12-01-iroko-auth-01-email-otp.md). El reenvío nativo de alta permitió confirmar y conservar la contraseña.                                                         | Cloud                                                            |
| AUTH-02 | `feat/auth-02-identity-linking` · `186fd5f` | [Google](2026-12-01-iroko-auth-02-identity-linking.md). Inicio OAuth, AMR y pruebas de la aplicación aprobados.                                                                     | Consentimiento, colisión y política efectiva del gateway         |
| AUTH-03 | `feat/auth-03-passkeys` · `22754dc`         | [Passkeys](2026-12-01-iroko-auth-03-passkeys.md). Chromium virtual y sesión SSR aprobados.                                                                                          | RP ID estable, recorrido completo en Iroko y Windows Hello       |
| AUTH-06 | `feat/auth-06-saml-admission` · `8b67af0`   | [SAML](2026-12-01-iroko-auth-06-saml.md). Dos realms de Keycloak y reglas SQL de admisión aprobados.                                                                                | Recorrido completo en Iroko, certificado y revocación del IdP    |
| AUTH-04 | `feat/auth-04-phone-mfa` · `9628520`        | [MFA por SMS](2026-12-01-iroko-auth-04-phone-mfa.md). Desafío nativo y elevación a `aal2` en laboratorio, 80 pruebas focalizadas.                                                   | Proveedor SMS autorizado, entrega real, expiración y límites     |
| AUTH-05 | `feat/auth-05-phone-otp` · `e0e2277`        | [Inicio por SMS](2026-12-01-iroko-auth-05-phone-otp.md). Mismo UUID y correo confirmado, sesión `aal1`, número desconocido rechazado. 227 pruebas acumuladas y 38 aserciones pgTAP. | Proveedor SMS autorizado, recorrido integrado, gateway y entrega |
| AUTH-07 | Condicional                                 | Admisión SAML disponible como base                                                                                                                                                  | Una organización y su IdP OIDC concreto                          |
| AUTH-08 | Condicional                                 | Caso delegado pendiente de definición                                                                                                                                               | Un cliente externo y un recurso de Iroko que deba acceder        |

Cloud y los pendientes de aceptación de la tabla quedan **[NO VERIFICADO]**. Las capacidades opcionales quedan apagadas en el código y no se publicaron los commits. Las migraciones se aplicaron en el proyecto local `saas-boilerplate`. Las horas no se cronometraron formalmente.

## Estado consolidado de QA local — 9 de diciembre de 2026

AUTH-00 es el preflight. AUTH-01 a AUTH-08 son los ocho módulos del plan.

| ID      | Módulo                        | Estado                                      | Evidencia y seguimiento                                                                                                                                                                                               |
| ------- | ----------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUTH-00 | Preflight y baseline          | Cerrado en local                            | Baseline de acceso y onboarding aprobado. La publicación se verifica por separado.                                                                                                                                    |
| AUTH-01 | OTP por correo                | Recorrido local aprobado                    | El propietario validó inicio por código y código seguido de MFA. Alta y reenvío con contraseña conservada tienen evidencia técnica. Queda verificar en Mailpit los textos finales y, si se publica, repetir en Cloud. |
| AUTH-02 | Vinculación de Google         | Login aprobado, vinculación pendiente de QA | Google y Google con MFA aprobados por el propietario. Falta evidencia humana de vincular y desvincular desde Seguridad conservando la cuenta y de manejar colisiones.                                                 |
| AUTH-03 | Claves de acceso              | Cerrado en QA local                         | Windows Hello, entrada con MFA, eliminación y retorno al acceso habitual confirmados. RP ID y origen del despliegue quedan para la aceptación del destino.                                                            |
| AUTH-04 | MFA por SMS                   | Cerrado en QA local                         | Entrega real con Twilio Verify Trial, alta, reingreso y retiro del factor confirmados por el propietario. El nombre de marca del SMS queda como observación.                                                          |
| AUTH-05 | Inicio de sesión solo con SMS | Pendiente de QA integrado                   | Implementado y probado con simulación. Falta validar entrega real y acceso a la misma cuenta, y comprobar la política del gateway. Sigue apagado.                                                                     |
| AUTH-06 | SSO SAML                      | Cerrado en QA local                         | Acceso por invitación a través de Keycloak confirmado. Para habilitación compartida quedan los controles de aislamiento, baja y rotación de certificado.                                                              |
| AUTH-07 | OIDC personalizado            | Diferido                                    | Se retoma cuando una organización identifique un proveedor concreto.                                                                                                                                                  |
| AUTH-08 | OAuth 2.1 delegado            | Diferido                                    | Se retoma cuando exista un cliente externo y un recurso de Iroko que deba consumir.                                                                                                                                   |

Fuera de la numeración, el propietario también validó contraseña, MFA con autenticador, recuperación con código de respaldo, Magic Link con y sin MFA y la vuelta al acceso básico tras retirar el factor. La recuperación pública de contraseña quedó aprobada en Master QA. El botón de mostrar contraseña y el nombre del SMS quedan como observaciones de interfaz y marca.

La aceptación en Cloud y la publicación del candidato quedan [NO VERIFICADO].

## Regresión de onboarding

En el lote original, los siete casos de acceso pasaron. Tras la recarga de onboarding, el clic dejó el selector cerrado a pesar de que «Mi organización» estaba presente. Una sonda comprobó que el botón visible todavía no tenía los eventos de React y que, al hidratarse, el mismo recorrido abría el menú. El selector se deshabilita en el HTML inicial y se habilita al hidratarse.

Con la corrección, Playwright en Chrome instalado, Next dev y el stack oficial local ejecutó los ocho casos del baseline con un worker y sin reintentos. Pasaron las mismas aserciones de onboarding y el control posterior encontró cero fixtures recientes. El lote Vitest de navegación aprobó 28 pruebas en tres archivos. Un arranque separado del servidor para repetir dos veces el caso aislado agotó el timeout de preparación antes de ejecutar casos.

[Hidratación y acciones en Playwright](https://playwright.dev/docs/navigations#hydration)

## Coordinación con el dominio

La rama `feat/custom-domain-seo-origin` en `5969539` tiene su checkout independiente. La lectura de nombres modificados detectó cruces en `.env.example`, `src/env.ts`, `supabase/config.toml` y los cuatro catálogos de mensajes.

Vercel confirmó los tres dominios del proyecto. El host raíz tiene un 308 configurado a `www.chelipe.com`. En la consulta de solo lectura, `www` apuntaba al despliegue Production en `main` `27fd917`. El sondeo HTTP de raíz, www, robots y sitemap respondió 429 desde este entorno. El redirect HTTP y el SEO del artefacto publicado quedan **[NO VERIFICADO]** en esta pasada.

El plan de la rama del dominio ya registra el cambio de Site URL y redirects de Supabase, SMTP de Resend y una recuperación de contraseña recibida y abierta en www. Quedan por validar otros flujos de correo y Google OAuth en el dominio, y la revisión efectiva de las plantillas antes de activar Email OTP. El sitio propio puede seguir usando el endpoint actual de Supabase.

## Segunda pasada de aceptación

- Supabase local tiene `20261201010000`, `20261201020000` y `20261201030000`. El runner de reconciliación aprobó 104 aserciones en siete archivos de invitación, aislamiento, onboarding, recuperación MFA, admisión SAML y elegibilidad de OTP. La suite de servidor con Vitest y un worker aprobó 96 pruebas de proxy, sesiones, callbacks, vinculación y passkeys.
- Supabase Cloud respondió `ACTIVE_HEALTHY`. El conector enumeró 195 migraciones hasta `20261130173000`. Las tres migraciones de Auth siguen pendientes en ese destino. Vercel resolvió www al despliegue Production `READY` en `main` `27fd917`.
- El checkout de dominio estaba limpio en `83f5bdf` y ya incluye la corrección de locale en el enlace de recuperación. Para una integración futura hay que conservar esa corrección, los redirects acotados y los defaults de los flags de Auth. La consulta de historial y diferencias se hizo en lectura.

El primer candidato a aceptación publicada es AUTH-01. El paso operativo es acordar la revisión que se publicará, aplicar únicamente la migración de elegibilidad de correo y comprobar el despliegue con el flag apagado. Con el flag encendido, el alta y el reenvío deben enviar solo el código de ocho dígitos. El enlace de alta vuelve a estar disponible en el modo de reversión. La aceptación en www debe comprobar el alta pendiente, la contraseña conservada, la sesión SSR y los enlaces de recuperación en el idioma correcto con una cuenta autorizada.

La admisión SAML se probó en SQL y en el dashboard. Quedan por demostrar la revocación originada en el IdP y el efecto de una baja sobre datos y almacenamiento para una sesión emitida. Google y passkeys conservan sus comprobaciones de proveedor y navegador en la tabla. SMS conserva sus condiciones de activación.

## Cierre del alcance activo del 7 de diciembre de 2026

AUTH-06 termina el trabajo técnico de esta etapa. El callback y el control
de sesión SAML se reforzaron frente a fallas de admisión. La
[revisión de AUTH-06](2026-12-01-iroko-auth-06-saml.md) registra las
pruebas automatizadas y los criterios de QA de la sesión, la baja y el
aislamiento entre organizaciones. La aprobación funcional y las
habilitaciones siguen sujetas a la QA final y al entorno de destino.

Por decisión del propietario, AUTH-07 queda diferido hasta que una
organización requiera un IdP OIDC concreto. AUTH-08 queda diferido hasta que
exista un cliente externo con un caso definido de acceso delegado. Ambos
quedan fuera de la pasada final de este plan.
