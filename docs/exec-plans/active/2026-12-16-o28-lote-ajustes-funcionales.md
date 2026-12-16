# O2.8 — Lote único de ajustes funcionales previos a la pasada limpia en la nube

**Estado:** activo · **Fecha:** 2026-12-16 · **Rama:** `feat/o28-functional-batch`
**Origen:** solicitudes del propietario durante el QA O2.8 y la planilla
«Iroko · QA local» (hojas Campos de organización, Dashboard por pantalla,
Recorrido y Plan de correcciones). Aprobación del alcance: «Incluir todo»
(2026-12-16) y editor con CodeMirror (2026-12-16).

El diseño gráfico fino queda para el agente de diseño al final; aquí sólo
ajustes funcionales y retoques visuales mínimos. Ningún cambio de Cloud,
proveedor, push, PR, merge o despliegue sin autorización explícita.

## Alcance

| ID  | Cambio                                                                                                                                                                                                                                                                                                                                        | Superficie principal                                                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| F1  | Identificador de organización = UUID asignado al crear; inmutable; la UI sólo lo muestra con botón copiar                                                                                                                                                                                                                                     | migración + espejo `public.sql`/`private.sql`, `update_account_info`, Ajustes → General, tipos, pgTAP |
| F2  | Sitio web sin `https://` (organización y perfil): prefijo fijo, se limpia un esquema pegado, se guarda normalizado a HTTPS                                                                                                                                                                                                                    | `org.ts`, esquema de perfil, formularios                                                              |
| F3  | País con selector y búsqueda (organización)                                                                                                                                                                                                                                                                                                   | Ajustes → General                                                                                     |
| F4  | Mostrar/ocultar contraseña en Login                                                                                                                                                                                                                                                                                                           | `(auth)/login`                                                                                        |
| F5  | Arrastrar y soltar para logo y avatar                                                                                                                                                                                                                                                                                                         | general-tab, avatar de perfil                                                                         |
| F6  | Textos de `email_change` que distingan correo anterior y nuevo (FIX-11)                                                                                                                                                                                                                                                                       | `supabase/templates/email_change.html`                                                                |
| F7  | «Miembros» → «Equipo» (4 idiomas)                                                                                                                                                                                                                                                                                                             | `messages/*.json`                                                                                     |
| F8  | Menú «Proyectos» → «Documentos»                                                                                                                                                                                                                                                                                                               | `messages/*.json`                                                                                     |
| F10 | Contraste del ícono de la tarjeta Iroko Robot en tema oscuro                                                                                                                                                                                                                                                                                  | Inicio                                                                                                |
| F11 | Legibilidad de «Información actualizada»                                                                                                                                                                                                                                                                                                      | `general_info_success`                                                                                |
| F12 | Espaciado del mensaje de error de avatar/logo                                                                                                                                                                                                                                                                                                 | general-tab, avatar                                                                                   |
| F13 | TEST-06 smoke nocturno (OTP + URL canónica), FIX-14 passkey off para iroko en `config.toml`, FIX-13 declarado (sólo repo; aplicar en Cloud requiere autorización junto al reset)                                                                                                                                                              | CI nightly, `supabase/config.toml`                                                                    |
| F14 | Sesiones: nombre editable del dispositivo, plataforma, última actividad y ciudad aproximada (cabeceras geo de Vercel, con aviso de privacidad)                                                                                                                                                                                                | Mi cuenta → Sesiones                                                                                  |
| F15 | Importaciones de Robot registradas como eventos en Actividad                                                                                                                                                                                                                                                                                  | acción de importación + auditoría                                                                     |
| F16 | Jerarquía del menú «Ajustes de organización»                                                                                                                                                                                                                                                                                                  | sidebar                                                                                               |
| F17 | Editor Markdown estilo StackEdit con CodeMirror 6: barra (deshacer/rehacer, negrita, cursiva, encabezado, tachado, listas, tareas, cita, código, tabla, enlace, imagen por URL), modos editor/dividido/vista previa persistidos, desplazamiento sincronizado, resaltado de sintaxis, textos i18n; conserva autoguardado, conflicto y permisos | `markdown-editor.tsx`                                                                                 |

F9 (texto «Estado actual e historial» en Robot) queda fuera: el propietario
declaró la página Robot sin cambios. Se reincorpora sólo si lo pide.

## Restricciones

- TDD por cambio; migración manual + espejo declarativo; `pnpm supa:gen:types`.
- Un solo stack Supabase local; revisar `docker ps -a` y RAM antes de levantarlo;
  procesos pesados de a uno.
- Dependencias nuevas autorizadas sólo para F17: paquetes oficiales
  `@codemirror/{state,view,commands,language,lang-markdown}` (MIT), sin envoltorio
  de terceros. Revisar notas de versión y `pnpm audit --prod` tras instalar.
- CSP: la imagen por URL no amplía `img-src`; si el origen no está permitido,
  la vista previa lo indica.
- Rebasar sobre `main` cuando se mergee el PR #303 (toca `general-tab.tsx`).

## Aceptación

1. Cada F tiene prueba que falló antes y pasa después (unitaria, pgTAP o e2e según capa).
2. `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` completos en verde;
   pgTAP local en verde para F1.
3. Revisión independiente sin hallazgos importantes abiertos.
4. Planilla: filas del lote en Plan de correcciones; estado Aprobado sólo con
   confirmación del propietario en la pasada limpia en la nube.
