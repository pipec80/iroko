# Prompt maestro de la sesión AUTH-01 — Email OTP

Trabaja en Iroko, repositorio `pipec80/iroko`, con el checkout de esta sesión. Esta es la sesión independiente de **AUTH-01 · Email OTP**. El chat maestro guarda el orden del programa y recibe el resultado. Trabaja un punto a la vez dentro de esta sesión y deja evidencia de cada decisión antes de avanzar.

## 1. Ubica la rama y el estado de partida

- Empieza con `git status --short --branch` y `git rev-parse HEAD`. Usa la rama o worktree que indique el propietario. Si todavía estás en el checkout maestro con cambios pendientes, prepara el diagnóstico de sólo lectura y confirma el destino de la rama antes de editar. Conserva el trabajo existente. Comunica rama y SHA al inicio.
- Lee `AGENTS.md`, `docs/index.md`, `docs/current-state.md`, el [ADR de recuperación e invitaciones](../adr/0006-auth-recovery-and-invitation-entry.md), el [plan maestro de Auth](../exec-plans/active/2026-11-30-iroko-auth-evolution.md), `TESTING-PLAN.md` y las reglas pertinentes en `.codex/rules`. Antes de escribir código, consulta la guía correspondiente en `node_modules/next/dist/docs` y la referencia de Supabase para la versión que vas a probar.
- Si el plan maestro o el paquete rector aún son locales y el worktree no los trae, léelos en el checkout maestro `C:/_PROYECTOS_DOCKERS/saasboilerplate`. Usa este prompt como contrato inicial. La referencia de partida del preflight fue `27fd917`. Confirma las versiones y el destino actuales antes de reutilizar esa evidencia.
- **AUTH-00 está parcial.** La pasada anterior obtuvo 197 unitarias y 71 aserciones pgTAP aprobadas. En navegador, onboarding falló en el selector de organización dentro del lote y aprobó en la repetición aislada. Self-hosted seguía pendiente. Revisa primero los pendientes que afectan a AUTH-01, incluida la confirmación por correo y el baseline Self-hosted. Aprovecha la evidencia vigente. Si un pendiente bloquea el contrato, deja el comando, el resultado y el impacto exacto y continúa con el trabajo local que se pueda comprobar.

## 2. Aplica el contrato de producto

| Situación                                     | Resultado esperado                                                                                                                                                                                                                  |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registro con contraseña                       | Confirmar el correo una sola vez, mediante código **o** enlace. Conservar la contraseña elegida, la continuación de invitación y un solo correo de bienvenida por confirmación exitosa.                                             |
| Login con contraseña o sesión vigente         | Conservar el comportamiento actual de las sesiones y el MFA existente.                                                                                                                                                              |
| Login voluntario con código                   | Para cuentas existentes. Reutilizar `magicLinkAction` o compartir su envío nativo con `signInWithOtp` y `shouldCreateUser: false`. La respuesta externa debe ser equivalente para cuentas elegibles e inexistentes.                 |
| Cuenta registrada que aún espera confirmación | Reproducir qué plantilla emite GoTrue, qué verificación acepta y cómo finaliza el alta. Validar que la contraseña, la bienvenida y la invitación sobrevivan al usar código o enlace. Una cuenta pendiente merece una prueba propia. |

En la sesión anterior, la lectura del código fuente de GoTrue mostró que `shouldCreateUser: false` comprueba existencia y que una cuenta pendiente puede entrar por el circuito de confirmación. Verifica ese comportamiento con Auth real en las versiones usadas. Evita atribuir al tipo de verificación genérico de email un propósito que GoTrue no garantice. Mantén el propósito de la operación y su continuación bajo control de servidor.

GoTrue genera, expira y consume el código. Reutiliza `verifyOtp`, el cliente SSR, el circuito actual de Magic Link, el reenvío de alta y la validación de `next`. Propón un cambio mínimo en las acciones de Auth, Login, confirmación de registro, mensajes es/en/pt/fr y plantillas de Magic Link y alta. Conserva recuperación, cambio de correo, OAuth existente, MFA, cookies y admisión por invitación. La interfaz debe aceptar teclado, pegado y autocompletado de códigos de un solo uso. Alinea la longitud con Auth, que en el preflight local era de ocho dígitos. Sin tablas ni migraciones previstas para este módulo.

Deja la opción apagada por defecto. El flag debe cubrir UI y acciones de servidor. Coordina la publicación y reversión del bloque de código en las plantillas con el flag. Comprueba qué ocurre con códigos ya emitidos al apagar la opción. Conserva el enlace como vía de acceso.

## 3. Ejecuta y verifica punto por punto

1. **Prueba nativa antes de la UI.** Usa fixtures propios y Mailpit en el stack oficial local. Ejecuta la prueba también en Docker Self-hosted con Compose fijado y evidencia separada. No levantes dos stacks completos a la vez. Durante el preflight se observó GoTrue v2.195.0 en el stack CLI y v2.198.0 en el Compose candidato. Confirma ambos destinos. Usa un worker y conserva los guards de fixtures.
2. **Implementación mínima.** Empieza por el flujo que confirma el alta, luego habilita el login voluntario con código. Antes de agregar una capa nueva, comprueba que el flujo actual de confirmación, cookies y bienvenida ya cubra la responsabilidad. Mantén los códigos, tokens y credenciales fuera de los logs y de la evidencia del chat.
3. **Pruebas funcionales.** Cubre código válido, incorrecto, vencido, reusado y reenvío. Prueba que usar código y luego enlace, o enlace y luego código, sólo permite una confirmación. Prueba cuenta inexistente sin creación, cuenta pendiente, contraseña original, bienvenida, invitaciones nuevas y existentes, MFA, redirects seguros, cookies y flag apagado mediante llamada directa. Reutiliza las suites pertinentes de acciones, confirmación, formularios y Playwright. Ejecuta las pruebas enfocadas, typecheck, lint, formato y `git diff --check`. Registra resultados y limpieza.
4. **Límites de la sesión.** Self-hosted es el mínimo de aceptación. Usa Cloud sólo para lectura si hace falta. Mantén fuera de esta sesión cambios en Cloudflare, Google OAuth, la transición de `chelipe.com`, otros módulos, servicios pagos, push, PR remoto y deploy, salvo autorización posterior y específica. Si falta evidencia de un entorno, indícalo con `[NO VERIFICADO]`. Una prueba local aprobada acredita el entorno usado.

Referencias de implementación. [Email OTP nativo](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [Plantillas de Auth](https://supabase.com/docs/guides/auth/auth-email-templates) · [Configuración Auth Self-hosted](https://supabase.com/docs/guides/self-hosting/auth/config).

## 4. Devuelve un bloque breve al chat maestro

```text
AUTH-01 | estado:
Rama / worktree / SHA base y actual:
Decisión sobre alta pendiente, login y rollback:
Archivos y evidencia de pruebas (comando, resultado, versión, entorno):
Entornos [NO VERIFICADO] y bloqueos:
Siguiente punto y PR, si ya existe:
```

Entrega este bloque al primer hito útil y al cierre de la sesión. Un enlace al chat de ejecución o al PR permite ampliar el contexto cuando haga falta.
