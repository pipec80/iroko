# Del diagnóstico PostgreSQL/Supabase a la remediación

**Estado al 27 de noviembre de 2026.** Diagnóstico terminado en `9ec3f92`. Primera tarea lista para autorizar: **T1, corregir DB-01 en local**. Las etiquetas T1–T7 ordenan el trabajo de este documento. Los hallazgos siguen usando sus IDs en el [registro central](freeze-remediation-register.csv). La prioridad P2 de DB-01 describe su impacto; su primer lugar en esta secuencia responde a que el defecto, los consumidores y la corrección ya están delimitados.

[Diagnóstico y evidencia](../../audits/2026-11-27-db-audit.md) · [Columnas y escritores de perfiles](../../audits/2026-11-27-db-profiles.md) · [Exposición](../../audits/2026-11-27-db-exposure.md) · [Integridad](../../audits/2026-11-27-db-integrity.md).

## Orden, responsables y cierre

| Tarea y estado inicial | Inicio y responsable | Entregable y fin comprobable |
| --- | --- | --- |
| **T1 · DB-01, corrección local. Verificada el 30 de noviembre.** | Datos/Auth. Base `9ec3f92` y diff local con la migración `20261130120000`. | Migración manual y espejo SQL, revocación de las antiguas concesiones por columna, actualización de SQL44 y regresión funcional. El catálogo confirma once columnas escribibles y ausencia de UPDATE de tabla. Las nueve suites de T1 aprobaron 187 aserciones. Cloud queda **[NO VERIFICADO]** para este cambio. |
| **T2 · Supresión de cuenta, decisión y T2-R verificadas en local.** | Auth/Datos. Las dos firmas aplican el contrato de `delete_my_account()`. | Migración `20261130140000`, 109 aserciones PASS entre SQL24/44/61 y lectura de permisos conforme. |
| **T3 · RPC privilegiadas, inventario completo.** | Seguridad y dueños de cada capacidad. Empezar por mutaciones de cuentas, roles y administración; incorporar el resultado de T2 para la supresión. Seguir con billing/integraciones y después consultas y demás firmas. | Partir de las 59 firmas autenticadas del [CSV de Advisors](../../audits/evidence/2026-11-27-db-advisors.csv). Por firma, registrar consumidor, actor, cuenta o recurso, justificación del privilegio y aserciones aplicables. Aplicar el criterio de autorización vigente de T3 descrito abajo. Reutilizar sólo evidencia equivalente. Cada lote entrega firmas terminadas, pendientes y siguiente firma. El inventario cierra cuando las 59 tengan disposición y cada carencia real tenga dueño y condición de retorno. Mostrar por separado cuántas tienen autorización funcional demostrada. |
| **T4 · Billing, identidad entre eventos. Contrato decidido.** | Billing/Datos. Partir del anexo de integridad, las claves de proveedor y cuenta, el reductor y los recorridos SQL11/36/37. | Documentar qué debe ocurrir con una identidad repetida en la misma cuenta o asociada a otra, cómo se preservan reintentos válidos y quién puede resolver discrepancias. Cerrar con el contrato aceptado y casos de regresión identificados. Si el comportamiento actual difiere, abrir una corrección trazable. La aceptación de una compra o callback del proveedor conserva su lugar en 011/011f. |
| **T5 · Trigger de precios, endurecimiento. Verificado en local.** | Billing/Datos. Confirmar que el aviso sobre la ruta de búsqueda de `billing.assert_provider_price_matches_plan` sigue vigente. Puede agruparse con una modificación compatible de Billing. | Migración y espejo con ruta fija. Precio válido aceptado y precio incompatible rechazado según el contrato vigente. Cotejar en el catálogo local los atributos del trigger. El estado del Advisor Cloud se comprueba tras una eventual entrega autorizada. |
| **T6 · Rendimiento y permisos prospectivos. Diferido con condición de retorno.** | Datos. Para índices, iniciar cuando haya ventana de estadísticas y una consulta o carga representativa. Para defaults/ACL de secuencia, iniciar al cambiar un rol creador, una migración pertinente o un consumidor. | Para los 36 índices y la FK avisada, registrar ventana, coste y decisión de conservar o proponer cambio. Para `private.rate_limits`, conservar DB-14 y su condición de retorno. Para defaults por creador y secuencia de historial, documentar qué rol crea/consume el objeto y el mínimo privilegio requerido. Si falta el disparador, la salida válida es «diferida», con motivo y dueño. |
| **T7 · Entrega y aceptación por entorno. Candidato local preparado.** | Responsable de entrega y propietario. Puede seguir a **cada cambio local** aceptado; T2–T6 no bloquean la entrega de T1. Identificar SHA, diff, migración concreta, proyecto, ventana y comprobaciones. | Registrar por separado revisión/CI, publicación, migración autorizada, lectura posterior del catálogo y recorrido realmente observado. Actualizar el ID de origen con el entorno demostrado. Si sólo se autoriza lectura, entregar el contraste disponible y dejar la aplicación o validación funcional pendiente. |

**Cobertura del resto del diagnóstico.** Las dos RPC anónimas y las seis tablas aisladas sin política tienen justificación en la matriz. Retornan a T3 si cambia su consumidor, exposición o permiso. DB-11 conserva la decisión Free y vuelve a Auth si cambia el requisito o plan. Las fronteras Storage, Realtime, correo, auditoría y organizaciones conservan sus dueños, pruebas y disparadores en el informe. Un cambio que las afecte incorpora su regresión al lote correspondiente. Los hallazgos nuevos se deduplican contra el registro. El [roadmap del MVP](../../../ROADMAP.md) y el [ADR 0005](../../adr/0005-replicable-saas-mvp-and-bounded-acceptance.md) mantienen el QA de cuenta y el alcance independiente de pagos.

### Criterio de autorización vigente para T3

Por cada firma, identificar de dónde viene la autorización. Cuando dependa de la membresía o del rol actual, registrar el resultado permitido con ese derecho vigente y el resultado tras retirarlo mientras la sesión sigue autenticada. En operaciones por organización, incluir el aislamiento entre cuentas. Precisar el efecto esperado según el contrato: perder el rol de administrador puede impedir una escritura y conservar la lectura de miembro. Vincular la aserción, revisión y entorno. Si falta esa comprobación, dejarla pendiente con dueño. Para una función pública de catálogo o una operación exclusivamente personal, explicar brevemente por qué el criterio de membresía no aplica.

## Prompts para ejecutar

### Cómo empezar en otro chat

1. Abrir el proyecto en la carpeta de trabajo que contiene este plan. Al preparar el traspaso, el plan y la auditoría están pendientes de commit y las ocho reglas en `.codex/rules/` son archivos locales fuera del índice de Git. Un clon nuevo o un worktree distinto puede carecer de esos materiales.
2. Seguir el orden de lectura de [AGENTS.md](../../../AGENTS.md): [índice](../../index.md), [estado vigente](../../current-state.md), arquitectura o ADR pertinente y la fila de la tarea. Aplicar las reglas vigentes en `.codex/rules/` correspondientes a la superficie que se toque. Antes de escribir o modificar pruebas, leer [TESTING-PLAN.md](../../../TESTING-PLAN.md). La sección final de este plan resume la aplicación de las ocho reglas; los detalles de implementación se consultan en sus archivos originales.
3. Leer la última entrada de avance y únicamente la evidencia que pide la tarea elegida. Al cerrar, registrar el resultado observado y el punto de reanudación. Con estos archivos se puede continuar sin importar la conversación anterior.

T1–T7 pertenecen al plan de ejecución. El [ADR 0005](../../adr/0005-replicable-saas-mvp-and-bounded-acceptance.md) fija el alcance del MVP. Si T2 o T4 produce una decisión arquitectónica duradera, documentar decisión, alternativas y justificación según la [convención de ADR](../../adr/README.md), con el estado que corresponda.

**T1 — primera ejecución**

> Ejecuta T1 del plan docs/exec-plans/active/2026-11-27-remediacion-postgresql-supabase.md en Iroko. Autorizo implementar y verificar DB-01 en el stack local oficial. Conserva los cambios existentes. Aplica el contrato de once columnas, preserva los escritores legítimos y demuestra los criterios de la fila T1. Actualiza el registro DB-01 y este plan con resultados, revisión, comandos, limpieza y siguiente paso. Termina al entregar la corrección local verificada o al documentar un bloqueo concreto. El permiso de esta tarea cubre el trabajo local.

**T2 — decisión de Auth**

> Ejecuta T2 del plan docs/exec-plans/active/2026-11-27-remediacion-postgresql-supabase.md. Revisa las dos entradas de supresión y sus consumidores. Entrega el contrato por entrada, la cobertura para propietario único y sesiones y, si hace falta decidir, las opciones con su efecto. Registra la decisión documental o la pregunta pendiente en T2. Deja la implementación para su tarea.

**T3 — un lote de firmas**

> Ejecuta el siguiente lote pendiente de T3 del plan docs/exec-plans/active/2026-11-27-remediacion-postgresql-supabase.md. Selecciona una familia funcional de RPC según la prioridad de T3, indica las firmas incluidas antes de revisarlas y usa la evidencia existente. Documenta si cada contrato depende de membresía o rol vigentes. Donde aplique, contrasta el acceso legítimo y el resultado tras perder el derecho con la sesión aún autenticada. Vincula la evidencia al escenario. Completa su disposición, registra pendientes con dueño y deja el recuento acumulado sobre 59 y el punto exacto de reanudación. Trabaja en el repositorio y en el stack local si hace falta comprobar contratos.

**T4 — decisión de Billing**

> Ejecuta T4 del plan docs/exec-plans/active/2026-11-27-remediacion-postgresql-supabase.md. Traza la identidad de proveedor entre eventos para suscripciones y facturas. Entrega la regla propuesta o ya aceptada para repeticiones, reasignaciones y discrepancias, con su evidencia y sus casos de regresión. Registra quién debe decidir lo pendiente. El alcance es diagnóstico de contrato, sin pagos.

**T5 — trigger de precios**

> Autorizo el cambio local T5 del plan docs/exec-plans/active/2026-11-27-remediacion-postgresql-supabase.md. Verifica el aviso en la revisión de trabajo, fija la ruta del trigger si sigue siendo necesario y prueba los casos válido e incompatible. Entrega diff, evidencia local y estado de T5.

**T6 — medición o revisión de defaults**

> Ejecuta T6 del plan docs/exec-plans/active/2026-11-27-remediacion-postgresql-supabase.md para el disparador que se haya cumplido. Identifica la ventana y consulta representativa o el cambio de rol/consumidor. Registra una decisión por objeto observado con evidencia y dueño. Si falta el insumo, deja el seguimiento diferido con su condición de retorno.

**T7 — preparación de entrega**

> Prepara T7 del plan docs/exec-plans/active/2026-11-27-remediacion-postgresql-supabase.md para el lote local ya verificado. Identifica revisión, migración, proyecto, operaciones necesarias, recuperación y lectura posterior. Devuelve el alcance exacto para autorización. Una decisión de push, merge, despliegue o escritura Cloud corresponde a la operación indicada por el propietario.

## Evidencia, reanudación y reglas del repositorio

Al iniciar, leer `AGENTS.md`, la fila elegida y sus fuentes. Registrar rama, SHA y cambios pendientes. Para T1, usar [SQL44](../../../supabase/tests/database/44_minimum_grants.test.sql), el [ensayo de perfil](../../audits/evidence/2026-11-27-db-profile-positive.sql) y el [harness local atestado](../../../scripts/run-reconciliation-db-test.mjs). El [log de la auditoría](../../audits/evidence/2026-11-27-db-pgtap.txt) contiene los comandos y selecciones anteriores. Sus 427 aserciones describen la línea base en aquel SHA. Elegir las pruebas que cubran el cambio actual.

Al terminar cada tarea o lote, añadir aquí una entrada con **tarea, estado, fecha, responsable, SHA o diff local, entorno, esperado/observado, comandos y resultados, enlace a evidencia, pendiente y siguiente tarea**. Actualizar el hallazgo en el registro cuando cambie su estado. Si baja el límite de uso, terminar la comprobación en curso, verificar limpieza y anotar la siguiente unidad antes de abrir más trabajo. Usar `[NO VERIFICADO]` para cada propiedad sin evidencia. Para decisiones abiertas, indicar quién decide y qué respuesta habilita implementación.

| Fecha | Tarea | Estado y evidencia | Siguiente paso |
| --- | --- | --- | --- |
| 2026-11-27 | Diagnóstico | Terminado en su alcance. Informe, catálogo y pruebas enlazados arriba. DB-01 registrado como P2. | T1 lista para autorización local. |
| 2026-11-30 | T1 / DB-01 | Datos/Auth. Corrección verificada en el stack oficial `saas-boilerplate` (`127.0.0.1:54322`), base `9ec3f92` más diff local. | T2 puede continuar con el contrato de supresión. T7 queda disponible para preparar una entrega autorizada de T1. |
| 2026-11-30 | T2 | Auth/Datos. Contrato decidido tras revisión de fuentes y lectura del catálogo local sobre la migración `20261130120000`. | Incorporar ambas firmas a T3. Reparación local T2-R pendiente. |
| 2026-11-30 | T3 · lote 1 | Seguridad/Auth/Datos. 6 de 59 firmas con disposición, 5 con autorización funcional demostrada en el alcance indicado. SQL24/25/30/59, 80 aserciones PASS. | Retomar con `change_member_role`. Quedan 53 firmas por revisar y T2-R pendiente. |
| 2026-11-30 | T3 · lote 2 | Seguridad/Auth/Datos. 10 de 59 firmas con disposición. SQL30, 32 aserciones PASS, incluidas pérdida de rol y transferencia con los mismos claims. | Retomar con `invite_members`, `accept_invitation` y la cobertura pendiente de `revoke_invitation`. |
| 2026-11-30 | T3 · lote 3 | Seguridad/Auth/Datos. 12 de 59 firmas con disposición. SQL28/30/59, 72 aserciones PASS y limpieza verificada. | Retomar con `rename_account`, `update_account_info` y `set_account_logo`. |
| 2026-11-30 | T3 · lotes 4 y 5 | Seguridad/Auth/Datos. 22 de 59 firmas con disposición. SQL17/21/26/30: 62 PASS. SQL14/19/20/22/56: 78 PASS. | Retomar con las RPC de seguridad de cuenta: MFA, sesiones y exportación. |
| 2026-11-30 | T3 · lote 6 | Auth/Datos. 30 de 59 firmas con disposición. SQL21/24/60: 45 PASS. | Retomar con API keys y webhooks de cuenta. |
| 2026-11-30 | T3 · lote 7 | Datos/Integraciones. 40 de 59 firmas con disposición. SQL09/10/45/46: 91 PASS. | Retomar con RPC de facturación y consultas de cuenta. |
| 2026-11-30 | T3 · lote 8 | Inventario de 59 firmas completo. SQL08/11/12/31/35/39/43/47/59: 389 PASS. | Conservar pendientes funcionales por dueño. Continuar T4. |
| 2026-11-30 | T4 | Billing/Datos. Contrato decidido. SQL11/36/37: 95 PASS sobre el comportamiento existente. | T4-R pendiente antes de añadir escritores. |
| 2026-11-30 | T5 | Billing/Datos. Migración `20261130130000` aplicada en local. SQL11: 37 PASS y catálogo conforme. | Incluir en candidato local de T7. |
| 2026-11-30 | T6 | Datos. Diferida por falta de carga representativa y de cambio de creador o consumidor. | Reabrir con los insumos indicados abajo. |
| 2026-11-30 | T7 | Candidato local T1 y T5 identificado como base `9ec3f92` más diff de trabajo. | Falta una revisión candidata inmutable, CI y autorización específica de entrega. |
| 2026-11-30 | T2-R | Migración `20261130140000` aplicada al stack local oficial. SQL24/44/61: 109 PASS. | Incorporar el cambio al candidato T7. Revisar T4-R. |
| 2026-11-30 | T4-R · reductor y recuperación | Migraciones `20261130150000` y `20261130153000` aplicadas en local. SQL11/36/37/39/54: 198 PASS. Vitest del reductor y webhook: 39 PASS. | Completar las fronteras de correlación y checkout antes de cerrar T4-R. |
| 2026-11-30 | T4-R · checkout y correlación de entrada | Migraciones `20261130160000` y `20261130163000` aplicadas en local. SQL11/13/35/36/40/54: 177 PASS. Vitest del reductor y webhook: 40 PASS. | Completar la correlación del worker y la coherencia de facturas todavía no registradas. |
| 2026-11-30 | T4-R · cierre local | Migraciones `20261130170000` y `20261130173000` aplicadas al stack local. Ocho suites SQL: 264 PASS, limpieza confirmada. | Incluir la aplicación y las migraciones coordinadas en el candidato T7. |
| 2026-11-30 | T7 · comprobaciones locales | Cuatro suites Vitest de billing: 58 PASS. TypeScript sin emisión: PASS. | Fijar SHA candidato, ejecutar CI y registrar la autorización de entrega. |

### Evidencia de T1 · 2026-11-30

- Línea base. `node scripts/run-reconciliation-db-test.mjs` con SQL44 y el ensayo de perfil (numerado inicialmente 60) devolvió FAIL esperado en SQL44, aserción 32. El catálogo efectivo permitía 20 columnas de 21. Las otras 83 aserciones pasaron.
- Aplicación incremental. `supabase migration up --local` aplicó [20261130120000](../../../supabase/migrations/20261130120000_limit_profile_update_privileges.sql) al puerto local 54322. El historial pasó de 186 a 187 migraciones. El reemplazo conserva la firma invocadora y deja la fecha a cargo del trigger.
- Regresión. `node scripts/run-reconciliation-db-test.mjs` con SQL07/21/24/25/28/30/44/59/[61](../../../supabase/tests/database/61_profile_minimum_write_privileges.test.sql) devolvió PASS, nueve suites y 187 aserciones. Se comprobaron edición parcial, vaciado de un campo opcional, idioma, avatar, fecha automática, ambos valores de consentimiento, aislamiento y escritores autorizados.
- Lectura posterior. `docker exec -i supabase_db_saas-boilerplate psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 -At` confirmó la última migración, exactamente once columnas escribibles, ausencia de UPDATE de tabla, RPC invocadora con `search_path` vacío y trigger `BEFORE UPDATE` habilitado. El ensayo usa ROLLBACK. La lectura confirmó la ausencia del esquema de guardia y del usuario fijo del harness. `git diff --check` pasó. Cloud **[NO VERIFICADO]** para la corrección.

### Decisión T2 · Supresión de cuenta

El [contrato de GDPR](../../modules/gdpr.md) exige bloquear la salida del último propietario de un equipo y revocar todas las sesiones persistidas cuando se acepta la supresión. La acción de Seguridad usa `delete_my_account()`, valida la confirmación del formulario y después cierra la sesión del navegador. La confirmación de la UI pertenece a esa acción. Las RPC autorizan sobre el usuario de `auth.uid()` y tienen la misma obligación de proteger al equipo y revocar sesiones.

| Entrada | Actor y consumidor | Garantía y evidencia |
| --- | --- | --- |
| `public.delete_my_account()` | Usuario autenticado con identidad propia. Consumidor de aplicación: [acción de cuenta](../../../src/app/%5Blocale%5D/dashboard/account/actions.ts#L283). | Bloquea al propietario único, permite al copropietario y elimina las sesiones persistidas del solicitante al aceptar. [SQL24](../../../supabase/tests/database/24_gdpr.test.sql) aprobó en T1. El refresco mediante GoTrue y el comportamiento de JWT previamente emitidos quedan **[NO VERIFICADO]** en T2. |
| `public.request_account_deletion()` | La función canónica la invoca hoy. La documentación histórica menciona otros consumidores y la revisión actual sólo encontró esa llamada ejecutable propia. El catálogo local concede EXECUTE a `authenticated` y `service_role`. El rol de servicio por sí solo no aporta un `auth.uid()`. | Hoy marca perfil y cuenta personal. El cuerpo carece de la comprobación de propietario único y de la revocación de sesiones. Conservar la firma como alias de compatibilidad y exigir las garantías de la entrada canónica. La evidencia de SQL24 corresponde a la entrada canónica. |

**T2-R · Criterios de reparación local, responsable Auth/Datos.** En una migración y su espejo, incorporar en `delete_my_account()` el marcado que hoy realiza el helper y convertir `request_account_deletion()` en un delegado a la entrada canónica, evitando delegación circular. Conservar firmas y ACL efectivas por compatibilidad. La lógica canónica debe mantener la identidad propia, el error y detalle de propietario único, el marcado de perfil y cuenta personal y la revocación de sesiones en la misma transacción. Ampliar SQL24 con casos equivalentes por ambas firmas: ausencia de identidad, propietario único con perfil, cuenta y sesiones intactos, supresión permitida con sesiones propias eliminadas y sesión ajena preservada. Si la aceptación requiere demostrar el comportamiento de tokens ya emitidos, comprobar GoTrue con un fixture local y registrar por separado refresco y acceso con el JWT vigente.

**Evidencia de T2.** `rg -n 'delete_my_account|request_account_deletion' src supabase/tests/database supabase/migrations` y revisión del módulo GDPR. `docker ps -a --filter name=supabase_db_saas-boilerplate` confirmó el contenedor saludable. La consulta de catálogo mediante `docker exec … psql` confirmó propietario `postgres` y modo definidor en ambas RPC. EXECUTE efectivo para `anon/authenticated/service_role`: no/sí/no en la canónica, no/sí/sí en la legada. La consulta fue de sólo lectura y no creó fixtures. Cloud **[NO VERIFICADO]** para este contraste.

**Ejecución T2-R.** Base `9ec3f92` más diff local. SQL24 antes de aplicar: 22 de 25 PASS, con tres fallos esperados relativos al último propietario, preservación del perfil/cuenta/sesión y revocación. `supabase migration up --local` aplicó [20261130140000](../../../supabase/migrations/20261130140000_unify_account_deletion_entry_points.sql). `node scripts/run-reconciliation-db-test.mjs` con SQL24/44/61: 109 PASS. La lectura posterior con `docker exec … psql` confirmó los mismos permisos efectivos, ambas firmas definidoras con ruta vacía y limpieza del fixture y del esquema de guardia. La revisión independiente comprobó la separación de los dos espejos SQL e identificó seguimiento de reintentos, concurrencia entre propietarios y JWT emitidos. Esos escenarios y Cloud quedan **[NO VERIFICADO]**.

### T3 · Lote 1 · Cuenta, pertenencia y supresión

| Firma | Consumidor, actor y privilegio | Disposición |
| --- | --- | --- |
| `create_team(text)` | Acción del dashboard. El usuario autenticado crea una cuenta nueva, su membresía de propietario y su selección activa en una operación controlada. | SQL25/59 prueban creación propia y límites de cuota, incluido rechazo tras degradación. No requiere membresía preexistente en una cuenta destino. |
| `ensure_initial_organization()` | Entrada del dashboard. La identidad confirmada resuelve su perfil y pertenencia y sólo provisiona para sí. | SQL59 prueba rechazo sin confirmación, reutilización de organización propia o invitada e idempotencia. El escenario con pérdida de membresía de una organización preexistente queda pendiente, responsable Datos/Auth. |
| `switch_account(uuid)` | Selector del dashboard. El miembro vigente cambia su preferencia protegida de cuenta activa. | SQL25/30 prueban acceso de miembro, rechazo a quien nunca perteneció y rechazo al mismo actor, con los mismos claims, tras salir del equipo. |
| `leave_team(uuid)` | Acción del equipo. El miembro elimina su propia membresía y la función conserva la continuidad del último propietario y actualiza la selección activa. | SQL30 prueba rechazo a cuenta personal, usuario ajeno y último propietario, salida válida y rechazo de un segundo intento con los mismos claims. |
| `delete_my_account()` | Acción de Seguridad. El usuario autenticado solicita su propia supresión. La operación cruza perfil, cuenta y sesiones de Auth. | SQL24 prueba bloqueo del propietario único, aceptación con otro propietario, revocación de sesiones persistidas y rechazo sin identidad. GoTrue y JWT emitidos quedan **[NO VERIFICADO]**. |
| `request_account_deletion()` | Entrada legada de T2. La definición exige identidad propia y marca perfil y cuenta personal. | T2-R verifica la equivalencia local en SQL24. JWT emitidos, concurrencia y reintentos quedan en seguimiento de Auth/Datos. |

Base `9ec3f92` más diff local, migración aplicada `20261130120000`. Se ejecutó `node scripts/run-reconciliation-db-test.mjs` con SQL24/25/30/59 contra `saas-boilerplate`. PASS, 80 aserciones en cuatro suites. SQL30 añade tres aserciones en el fixture existente. Las pruebas revierten los fixtures y el catálogo confirmó que el esquema de guardia quedó ausente. El caso de claims conservados prueba el contrato SQL bajo el mismo contexto autenticado. Cloud **[NO VERIFICADO]**. Siguiente familia: gestión de miembros, empezando por `change_member_role`.

### T3 · Lote 2 · Administración de miembros

| Firma | Consumidor, actor y motivo del privilegio | Evidencia y disposición |
| --- | --- | --- |
| `change_member_role(uuid, uuid, membership_role)` | Acción de Equipo. Propietario o administrador vigentes modifican la membresía de la cuenta bajo límites de rol. | SQL30 comprueba cambio válido, rechazo al pasar de administrador a miembro con los mismos claims y restricciones para gestionar a otros administradores. |
| `remove_member(uuid, uuid)` | Acción de Equipo. Propietario o administrador vigentes eliminan una membresía de la cuenta. | SQL30 comprueba expulsión válida y rechazo tras perder el rol. Falta un caso explícito con destino de otro equipo, responsable Datos/Auth. |
| `transfer_ownership(uuid, uuid)` | Acción de Equipo. El propietario vigente intercambia roles con un miembro y conserva un único propietario. | SQL30 comprueba transferencia, destinatario ajeno rechazado y rechazo al propietario anterior con los mismos claims tras transferir. |
| `revoke_invitation(uuid)` | Acción de Equipo. Propietario o administrador vigentes revocan la invitación de su cuenta. | SQL30 comprueba al propietario y a un usuario que ya salió del equipo. Falta contrastar administración vigente y degradada con el mismo actor, responsable Datos/Auth. |

Base `9ec3f92` más diff local. `node scripts/run-reconciliation-db-test.mjs supabase/tests/database/30_membership_lifecycle.test.sql`: PASS, 32 aserciones contra el stack oficial. El ensayo revierte los fixtures y se comprobó la ausencia del esquema de guardia. Avance acumulado: 10/59 con disposición, 9 con evidencia funcional local en los escenarios indicados y 49 firmas aún sin revisar. Las comprobaciones pendientes por firma se mantienen abiertas. Cloud **[NO VERIFICADO]**.

### T3 · Lote 3 · Invitaciones

| Firma | Consumidor, actor y motivo del privilegio | Evidencia y disposición |
| --- | --- | --- |
| `invite_members(uuid, text[], membership_role)` | Acción de Equipo. El propietario o administrador vigente crea invitaciones para la cuenta según su rol y el cupo. | SQL59 prueba invitación del propietario. SQL30 comprueba que el administrador puede invitar a un viewer y pierde esa facultad después de bajar a miembro con los mismos claims. La prueba explícita sobre otra cuenta queda con Datos/Auth. |
| `accept_invitation(text)` | Entrada de invitación. La identidad destinataria canjea una invitación válida y la función escribe membresía y selección activa. El derecho proviene de la invitación vigente, sin membresía previa. | SQL28/59 comprueban aceptación válida, selección e invitación inexistente, vencida o revocada. Correo y navegador Cloud **[NO VERIFICADO]**. |
| `revoke_invitation(uuid)` | Acción de Equipo. Propietario o administrador vigente revoca la invitación pendiente de su cuenta. | SQL30 añade confirmación del administrador y rechazo tras degradación con los mismos claims. Conserva casos de propietario y usuario ajeno. |

Base `9ec3f92` más diff local. `node scripts/run-reconciliation-db-test.mjs` con SQL28/30/59: PASS, 72 aserciones. Las primeras corridas chocaron con el cupo del fixture. Se reutilizó el patrón de suscripción transaccional de SQL59 para medir autorización con cupo suficiente. La lectura posterior confirmó la ausencia de esa suscripción y del esquema de guardia. Avance acumulado: 12/59 con disposición, 11 con evidencia funcional local en los escenarios indicados. Quedan 47 firmas por revisar y las comprobaciones pendientes ya identificadas.

### T3 · Lote 4 · Configuración de organización

Las tres funciones ejecutan la escritura por ID de cuenta y verifican el rol vigente mediante `private.assert_account_admin`. SQL30 comprueba cada escritura como administrador y su rechazo cuando la misma identidad pasa a miembro con los mismos claims.

| Firma | Consumidor, recurso y evidencia |
| --- | --- |
| `rename_account(uuid, text)` | Nombre de la cuenta. RPC legada del onboarding, sin llamada vigente localizada en las rutas de aplicación. SQL21 prueba propietario y cuenta ajena; SQL30 añade cambio de rol. |
| `update_account_info(uuid, text, text, text, text)` | Ajustes de organización. SQL26 prueba persistencia y validaciones; SQL30 añade cambio de rol. Contraste explícito sobre otra cuenta pendiente, Datos/Auth. |
| `set_account_logo(uuid, text)` | Ajustes de logo. SQL17 prueba persistencia y rechazo de miembro; SQL30 añade cambio de rol. Contraste explícito sobre otra cuenta pendiente, Datos/Auth. Las operaciones del objeto Storage tienen evidencia separada. |

### T3 · Lote 5 · Administración de plataforma

| Firma | Consumidor, actor y recurso | Evidencia |
| --- | --- | --- |
| `admin_list_accounts(text, integer, timestamptz, uuid)` | Panel de cuentas. Administrador de plataforma AAL2, listado transversal. | SQL19 prueba acceso permitido y revocación con los mismos claims. |
| `get_admin_account(uuid)` | Panel de cuentas. Administrador de plataforma AAL2, búsqueda exacta. | SQL56 prueba búsqueda, AAL1 y no administrador; SQL19 añade revocación con los mismos claims. |
| `get_platform_audit_logs(integer, timestamptz, bigint, uuid, uuid, audit.action_type, text)` | Panel de auditoría. Administrador de plataforma AAL2, registros del sistema y filtro por cuenta. | SQL19 prueba acceso filtrado y revocación con los mismos claims. |
| `begin_impersonation_session(uuid, text)` | Acciones de soporte. Administrador de plataforma AAL2, sesión acotada a un usuario no administrador y auditada. | SQL20 prueba inicio y restricciones por destinatario; SQL19 añade revocación con los mismos claims. |
| `end_impersonation_session(uuid, text)` | Acciones de soporte y ruta de expiración. Cierre vinculado a la identidad que inició la sesión. | SQL20 prueba cierre propio y rechazo a un administrador ajeno. La comprobación del cierre tras revocar el rol queda pendiente de contrastar con el contrato de expiración; responsable Auth/Plataforma. |
| `broadcast_alert_email(text, text)` | Panel de alertas. Administrador de plataforma AAL2, encola correo de alcance global. | SQL14 prueba el encolado y restricciones; SQL19 prueba revocación con los mismos claims. Entrega real **[NO VERIFICADO]** en este lote. |
| `publish_announcement(text, text, text, text)` | Panel de anuncios. Administrador de plataforma AAL2, publicación global controlada. | SQL22 comprueba publicación y restricciones; SQL19 añade revocación con los mismos claims. |

Base `9ec3f92` más diff local. `node scripts/run-reconciliation-db-test.mjs` con SQL17/21/26/30: 62 PASS, y con SQL14/19/20/22/56: 78 PASS. Los fixtures de las suites se revierten. Acumulado 22/59 con disposición y 21 con evidencia funcional local para los escenarios indicados. Quedan 37 firmas por revisar y las comprobaciones pendientes por firma. Cloud **[NO VERIFICADO]**.

### T3 · Lote 6 · Seguridad y datos propios

Estas operaciones se acotan a la identidad personal o su sesión. El criterio de pérdida de membresía de una organización se aplica si se amplía ese contrato.

| Firma | Consumidor, recurso y evidencia |
| --- | --- |
| `list_my_sessions()` | Panel de Seguridad. Lee sesiones propias en Auth. SQL24 comprueba que otra sesión queda fuera de la lista. |
| `revoke_my_session(uuid)` | Acción de Seguridad. Elimina sólo una sesión propia de Auth. SQL24 comprueba rechazo sobre sesión ajena y conservación de la otra sesión propia. |
| `export_my_data()` | Acción de Seguridad. Exporta los datos del usuario autenticado, incluidas las proyecciones propias de claves y auditoría. SQL24 cubre datos propios y ausencia de identidad. |
| `begin_mfa_recovery(text)` | Servicio de recuperación Auth. Vincula código e intento con el usuario y factores propios. SQL60 prueba código válido, ajeno, usado y expirado. |
| `generate_recovery_codes()` | Acción de Seguridad. El usuario AAL2 con factor verificado genera credenciales propias. SQL60 prueba emisión y rechazo en AAL1, sin identidad o durante una recuperación pendiente. |
| `count_unused_recovery_codes()` | Componente de MFA. Cuenta códigos propios vigentes por identidad. Evidencia estática. Auth debe contrastar recuento propio, identidad ajena y cambio tras consumo. |
| `consume_recovery_code(text)` | RPC histórica de códigos. La aplicación actual usa el flujo de recuperación con `begin_mfa_recovery`; no se localizó un consumidor vigente de esta firma. Evidencia estática. Auth debe determinar si se conserva y demostrar su contrato de uso único por identidad. |
| `complete_onboarding()` | RPC legada del indicador personal. Se conserva en fixtures E2E. SQL21 prueba actualización propia y rechazo sin identidad. |

Base `9ec3f92` más diff local. `node scripts/run-reconciliation-db-test.mjs` con SQL21/24/60: 45 PASS en tres suites transaccionales, incluidas cuatro aserciones nuevas de sesiones. Acumulado 30/59 con disposición, 27 con evidencia funcional local en escenarios concretos y 29 firmas por revisar. Las comprobaciones de JWT y GoTrue y la evidencia Cloud quedan según el alcance de T2 y QA de acceso.

### T3 · Lote 7 · Llaves API y webhooks salientes

| Firma | Consumidor, recurso y disposición |
| --- | --- |
| `create_api_key(uuid, text, timestamptz)` | Ajustes de organización. Administrador vigente crea una llave para su cuenta. SQL09 demuestra creación y rechazo a un miembro. |
| `list_api_keys(uuid)` | Mismos ajustes. Administrador vigente consulta metadatos de llaves de la cuenta. SQL09 demuestra listado permitido. |
| `revoke_api_key(uuid)` | Mismos ajustes. Administrador vigente revoca una llave de la cuenta identificada por el registro. SQL09 demuestra revocación y su efecto sobre verificación posterior. |
| `create_webhook_endpoint(uuid, text, text[], text)` | Entrada legada. No se localizó llamada de producto. SQL10/45 comprueban controles de actor y el requisito de validación; el alta ofrecida usa la firma validada. |
| `create_webhook_endpoint_validated(uuid, text, text[], text, uuid)` | Ajustes de webhooks. Administrador vigente crea endpoint para su cuenta con comprobante acotado. SQL10/45 prueban alta, vínculo al destino y uso único. SQL45 prueba pérdida de rol en el consumidor común del comprobante. |
| `update_webhook_endpoint(uuid, text, text[], boolean, text)` | Entrada legada; el producto usa la firma validada. Pendiente prueba directa de las operaciones que conserva y su rechazo sin autorización. |
| `update_webhook_endpoint_validated(uuid, text, text[], boolean, text, bigint, uuid)` | Ajustes de webhooks. Administrador vigente actualiza endpoint de su cuenta. SQL10/45 prueban actualización y SQL45 comprueba pérdida de rol en el consumidor común del comprobante. |
| `delete_webhook_endpoint(uuid)` | Ajustes de webhooks. Administrador vigente elimina el endpoint de su cuenta. Pendiente evidencia directa de efecto y alcance por identidad. |
| `list_webhook_endpoints(uuid)` | Ajustes de webhooks. Administrador vigente consulta endpoints de la cuenta. Pendiente prueba directa de cuenta ajena y pérdida de rol. |
| `list_webhook_deliveries(uuid, uuid, integer, timestamptz, uuid)` | Historial de webhooks. Administrador vigente consulta entregas por cuenta y endpoint. Pendiente prueba directa de cuenta ajena y pérdida de rol. |

Datos/Integraciones debe demostrar el resultado de cada entrada aplicable bajo la misma identidad antes y después de perder el derecho y el aislamiento entre cuentas. Las pruebas de helpers sólo se atribuyen al helper. La autorización de recepción de pagos y la entrega a un destino real son contratos separados. Base `9ec3f92` más diff local. `node scripts/run-reconciliation-db-test.mjs` con SQL09/10/45/46: 91 PASS. Acumulado 40/59 con disposición, 33 con evidencia funcional local en escenarios concretos y 19 firmas por revisar. Cloud **[NO VERIFICADO]**.

### T3 · Lote 8 · Facturación, consultas y otros recursos

La columna de evidencia identifica los escenarios disponibles. Para las consultas que dependen del rol o la membresía, su dueño debe añadir la transición de derecho vigente a retirado con la misma identidad y el aislamiento entre cuentas donde falte esa aserción. Las consultas puramente públicas o personales no requieren una membresía.

| Firma | Consumidor, ámbito y justificación | Disposición y dueño |
| --- | --- | --- |
| `get_account_subscription(uuid)` | Proyección de suscripción privada para miembros de la cuenta. No se localizó un consumidor directo en la aplicación actual. | SQL39 cubre el acceso y la proyección temporal. Billing debe demostrar la pérdida de membresía si conserva la entrada. |
| `get_account_entitlements(uuid)` | Entitlements de uso. Lee límites del plan privado para miembros de la cuenta. | SQL11/59 cubren plan efectivo y autorización básica. Billing debe contrastar retiro de membresía. |
| `get_billing_overview(uuid)` | Página y servicios de billing. Administrador vigente consulta plan y suscripción de su cuenta. | SQL11/39 prueban resultado y rechazo a miembro. Billing debe contrastar degradación del mismo actor. |
| `get_billing_payment_health(uuid)` | Página de billing. Administrador vigente consulta estado resumido de intentos de su cuenta. | SQL39 cubre proyección y rechazo a miembro. Billing debe contrastar degradación del mismo actor. |
| `list_account_invoices(uuid, integer, timestamptz, uuid)` | Historial de billing. Administrador vigente consulta facturas de su cuenta con paginación. | SQL11 cubre proyección y controles de acceso. Billing debe contrastar degradación del mismo actor. |
| `get_billing_checkout_confirmation(uuid, text)` | Retorno de checkout. Administrador vigente consulta la confirmación asociada a la cuenta. | SQL35 prueba alcance de la confirmación y datos propios. Billing debe contrastar degradación del mismo actor. |
| `get_account_id_by_external_subscription(text)` | Resolución legada de cuenta a partir de una identidad de proveedor. El código exige administrador de la cuenta resultante. No se localizó consumidor directo en aplicación. | SQL11/12 aportan evidencia de resolución y permisos. Billing debe decidir si conserva la entrada y resolver su alcance por proveedor antes de añadir consumidores. |
| `get_plan_provider_id(text, billing.plan_interval, text)` | Catálogo de IDs por plan, intervalo y proveedor para cliente autenticado. No tiene ámbito de membresía. | SQL12 cubre mapeo y permisos. Billing debe cotejar la necesidad de la firma ante un nuevo consumidor. |
| `get_active_plans()` | Página pública de precios. Proyecta planes activos desde el esquema privado para visitantes y autenticados. | Exposición de catálogo justificada. Billing debe añadir una prueba de la proyección si se modifica el contrato. |
| `get_account_audit_logs(uuid, integer, timestamptz, bigint, audit.action_type, text)` | Actividad de cuenta. Administrador vigente consulta registros protegidos de su organización. | SQL08 cubre dueño, miembro y cuenta ajena. Datos debe probar degradación con los mismos claims. |
| `get_my_accounts()` | Selector, navegación y ajustes. Proyección de cuentas a partir de las membresías propias vigentes. | Evidencia estática del filtro. Datos debe probar desaparición de la cuenta al retirar membresía con la misma identidad. |
| `get_my_account_role(uuid)` | Resolución de cuenta activa y gates de dashboard. Lee el rol vigente del solicitante en la cuenta. | Evidencia estática. Datos debe comprobar cambio de rol y ausencia de membresía con los mismos claims. |
| `get_my_account_id()` | Resolución histórica de la cuenta propia. No se localizó llamada directa en la aplicación vigente. | Evidencia estática. Datos debe comprobar consumidores antes de conservar o retirar la entrada y verificar resultado personal si se conserva. |
| `get_my_organization_quota()` | Acción de creación de equipos. Lee la cuota y pertenencias propias de propietario. | SQL59 cubre rol anónimo y cambios de límite. Datos debe contrastar cómputo tras variación del conjunto de cuentas propias. |
| `list_team_members(uuid)` | Panel de Equipo. Expone integrantes e invitaciones dentro de la cuenta autorizada. | SQL31 cubre proyección e invitaciones. Datos debe comprobar retiro de membresía y la proyección que corresponde a cada rol. |
| `is_flag_enabled(text, uuid)` | Servicio de flags. Evalúa estado global y overrides para la cuenta. | Evidencia estática. Datos debe demostrar el alcance entre cuentas del contrato efectivo antes de añadir consumidores. |
| `mark_notifications_read(uuid[])` | Notificaciones. Actualiza las filas del destinatario autenticado. | Evidencia estática del filtro. Datos debe comprobar mezcla de IDs propios y ajenos y que sólo cambien los propios. |
| `check_request()` | Hook de PostgREST. Coordina el contador privado por método y contexto de solicitud. No requiere membresía de organización. | SQL47 cubre el contrato del hook. Datos debe comprobar activación efectiva por entorno cuando se cambie su configuración. |
| `replace_robot_config(uuid, jsonb, jsonb, jsonb)` | Servicio Robot. Cambia configuración de la cuenta de forma atómica con rol habilitado. La oferta del vertical conserva su alcance acordado. | SQL43 cubre RBAC de referencias. Robot/Datos debe contrastar pérdida de rol con los mismos claims antes de ampliar la oferta. |

Base `9ec3f92` más diff local. `node scripts/run-reconciliation-db-test.mjs` con SQL08/11/12/31/35/39/43/47/59: 389 PASS. Acumulado 59/59 con disposición, 46 con evidencia funcional local en los escenarios descritos y 13 con evidencia estática o indirecta. El recuento funcional incluye cobertura parcial y las comprobaciones pendientes permanecen abiertas. Cloud **[NO VERIFICADO]**.

### T4 · Contrato de identidad de facturación

La decisión aplica los límites del [ADR 0003](../../adr/0003-mercadopago-reliability-boundaries.md) y el [anexo de integridad](../../audits/2026-11-27-db-integrity.md). Una identidad externa se interpreta dentro de su proveedor y tipo de recurso. Una vez asociada a una cuenta, los reintentos del mismo evento conservan la idempotencia. Otro evento válido de la misma cuenta puede actualizar el estado con las reglas del reductor. Una discrepancia entre cuentas conserva la asociación y los efectos financieros y de acceso existentes. Se registra para resolución de Billing/operación con evidencia del proveedor. La conciliación automática sólo repara coincidencias inequívocas y autorizadas.

**T4-R · Corrección local pendiente, Billing/Datos.** El reductor puede actualizar la asociación de cliente de una suscripción por conflicto de clave, y las FKs individuales de factura no establecen por sí solas la identidad de cuenta entre eventos. El cambio futuro debe asegurar esa correspondencia antes del efecto financiero, incluido el camino usado por recuperación. Probar el mismo evento repetido, otro evento válido de la misma cuenta, la misma identidad en otro proveedor, conflicto de cuenta en suscripción y factura, y reintento tras fallo con un único efecto. Para el conflicto, afirmar que enlaces, importe y acceso siguen intactos y que la discrepancia se registra por el camino operativo. Las suites SQL11/36/37 pasaron 95 aserciones sobre el comportamiento existente. Las nuevas aserciones quedan en T4-R y el pago y callback reales en 011/011f.

La revisión técnica de T4-R identificó también los escritores de intentos de pago y el camino de recuperación con lease. La corrección debe comprobar el vínculo dentro de la escritura atómica, conservar el enlace previo ante conflicto y registrar la anomalía en una transacción que sobreviva al rechazo del cambio financiero. En recuperación, la comprobación del lease debe preceder cualquier efecto y el registro de discrepancia debe conservar ese control. Verificar los escritores de checkout que crean o vinculan una suscripción provisional como frontera independiente. Cubrir conflictos en suscripción, factura e intento, reintento válido, IDs iguales en proveedores distintos y un lease vencido que no produzca efectos.

**Ejecución parcial de T4-R.** SQL11 reprodujo seis fallos antes de la primera migración. Luego `supabase migration up --local` aplicó los controles en cuatro escritores normalizados y el registro durable durante recuperación. SQL11/36/37/39/54, mediante el harness oficial, aprobaron 198 aserciones. Se verificaron vínculos e importes originales, reversión de la reserva del evento, reintento corregido, aislamiento por proveedor y rechazo de un lease ajeno. En el webhook, la discrepancia reconocida se acusa recibida sólo tras guardar la anomalía. Si falla la escritura, se devuelve un error reintentable. Vitest local del reductor y webhook aprobó 39 pruebas con un worker. La lectura posterior confirmó la última migración y la ausencia del esquema de guardia y del fixture de recuperación.

**Checkout y correlación de entrada.** SQL36 reprodujo que, al aparecer una suscripción competidora entre lectura e inserción, un intento podía quedar confirmado y enlazado a la identidad ajena. La migración `20261130160000` verifica cuenta y plan en la fila que ganó la inserción antes de confirmar. La firma provisional acepta el reintento coincidente sin cambiar la cuenta ni borrar el estado o período ya activo. La migración `20261130163000` distingue la correlación ausente de una identidad conocida incompatible mediante `P4B01`. El webhook registra ese conflicto antes de llamar al reductor y conserva el reintento para una referencia ausente o un fallo de persistencia. Se aplicaron ambas migraciones con `supabase migration up --local`. El harness ejecutó SQL11/13/35/36/40/54 con 177 PASS, e indicó ausencia del esquema de guardia y el fixture competidor tras la corrida. Vitest del reductor y webhook con un worker: 40 PASS.

**Cierre local de los pendientes de la revisión independiente.** La migración `20261130170000` mueve la correlación de Mercado Pago dentro de la transacción que comprueba el lease. Una identidad conocida incompatible deja una anomalía durable y el worker la cuenta. Una referencia ausente conserva el reintento. La migración `20261130173000` distingue una suscripción ajena de una ausente en los escritores normalizados y serializa el procesamiento de la misma factura por proveedor. La primera referencia válida puede venir de un intento previo a la factura. Si otra suscripción reclama ese ID, se revierte su evento y se conserva el vínculo original. Se añadió un índice parcial para que la comprobación consulte por proveedor e ID. SQL11 reprodujo el conflicto antes del cambio. Luego `supabase migration up --local` y el harness con SQL11/13/35/36/37/39/40/54 aprobaron 264 aserciones. Se confirmó la ausencia del esquema de guardia, los trabajos de recuperación de prueba y el intento de factura temprana. Checkout con proveedor real y Cloud **[NO VERIFICADO]**.

### T5 · Trigger de precios

El catálogo local mostraba `proconfig` vacío de configuración antes de la corrección. [20261130130000](../../../supabase/migrations/20261130130000_pin_provider_price_trigger_search_path.sql) fija `search_path` a vacío, coherente con la referencia calificada a `billing.plans`. `supabase migration up --local` aplicó al stack oficial en `127.0.0.1:54322`. SQL11, mediante el harness, aprobó 37 aserciones, incluidas aceptación de precio USD válido y rechazo del importe incompatible. `docker exec … psql` confirmó la migración, configuración fija, trigger habilitado para INSERT/UPDATE y ausencia del esquema de guardia. Advisor Cloud **[NO VERIFICADO]**.

### T6 · Disposición condicionada

- **36 índices y la FK del diagnóstico.** Datos conserva los objetos y reabre la evaluación al tener una ventana con fecha de inicio y consultas representativas, incluyendo lecturas, coste de escritura y plan de ejecución. El aviso histórico por sí solo no permite decidir sobre la carga real.
- **`private.rate_limits`.** Datos conserva DB-14 y reabre ante carga o retención que justifique medir el coste del patrón de inserción.
- **Defaults y `memberships_history_id_seq`.** Datos reabre si cambia el rol creador, una migración de permisos o el consumidor de historial. Contrastar el creador efectivo, ACL final y necesidad real del permiso de secuencia. T1 ajusta una tabla existente y T5 un atributo de función, por lo que este candidato no activa ese cambio.

### T7 · Candidato local y secuencia de entrega

- **Contenido.** Base `9ec3f92` más diff local. Migraciones T1 `20261130120000`, T5 `20261130130000`, T2-R `20261130140000` y T4-R `20261130150000` a `20261130173000`, con espejos y regresiones. Identificar los cambios de pruebas de T3 al delimitar el diff. Para T4-R aplicar primero las migraciones y después publicar la aplicación, ya que el worker actualizado envía la referencia de proveedor a la transacción SQL.
- **Revisión y CI.** Identificar el SHA candidato y revisar sus archivos exactos. Ejecutar CI y confirmar las comprobaciones pertinentes antes de proponer una ventana de entrega. El diff local tiene evidencia SQL acotada. SHA de entrega y CI **[NO VERIFICADO]**.
- **Destino y aplicación.** Supabase Cloud Iroko `rgrxlygtmvavqzkjyywg`, identificado en el contraste histórico. Revalidar identidad, historial, cuota aplicable y ventana antes de pedir autorización por operación. Vercel sólo entra si la entrega requiere publicar aplicación. Publicación y migración Cloud **[NO VERIFICADO]**.
- **Lectura posterior y recuperación.** Confirmar historial, once columnas de T1, ausencia de UPDATE de tabla, firma invocadora y triggers esperados. Si falla el contraste, parar la entrega, guardar lectura y preparar una corrección incremental revisada para el mismo destino. Verificar el recorrido de perfil con un fixture autorizado y comprobar el Advisor de T5. Lectura y recorrido Cloud **[NO VERIFICADO]**.

Aplicación de las ocho reglas de `.codex/rules` revisadas para este plan:

- **supabase-setup y testing-standards.** En Windows aplica la excepción documentada de migración manual y espejo SQL. Regenerar tipos cuando cambie el esquema expuesto. Leer [TESTING-PLAN](../../../TESTING-PLAN.md) antes de tocar pruebas. pgTAP comprueba permisos y persistencia; Vitest cubre contratos de acciones y Playwright el recorrido cuando el cambio lo requiera.
- **typescript-nextjs y code-quality.** Si cambia un consumidor, preservar tipos estrictos, límites cliente/servidor, errores tipados y consultas al esquema explícito. Leer la documentación de Next instalada antes de escribir código. Para variables de entorno prevalece `src/env.ts` conforme a AGENTS. El plan no requiere variables nuevas ni trabajo visual.
- **software-principles y jsdoc-documentation.** Reutilizar el harness JavaScript existente. Mantener cambios mínimos y documentar contratos, efectos y fallos relevantes de las APIs que cambien.
- **supabase-realtime y git-workflow.** Si se modifica un consumidor Realtime, verificar privacidad de canal, membresía y cleanup; la señal de índice requiere datos de uso para justificar un cambio. Para una entrega autorizada aplicar checks, convención de commits y procedimiento de integración del repo. La autorización de publicación y operaciones Cloud queda acotada a cada acción.
