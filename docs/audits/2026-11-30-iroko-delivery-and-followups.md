# Iroko · Estado de entrega y pendientes

**Version 1.0.0** · Iroko · 30 de noviembre de 2026

## Guía de lectura

`[SPEC]` registra resultados y criterios de cierre. `[NOTE]` conserva las
incidencias de ejecución. `[NO VERIFICADO]` identifica una comprobación pendiente.

## Alcance verificado

**[SPEC]**

| Frente                 | Evidencia                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base de datos          | Nueve migraciones de remediación aplicadas. Local y Cloud registraron 195 versiones hasta `20261130173000`. El catálogo Cloud confirmó permisos de perfil, delegación de la entrada de supresión, correlación de facturación y configuración del trigger de precios.                                                                                                                                                       |
| Autorización           | T3 inventarió 59 firmas con evidencia funcional directa o parcial. La suite local aprobó 1.349 aserciones en 63 archivos. El detalle de cobertura está en el [plan de base de datos](../exec-plans/active/2026-11-27-remediacion-postgresql-supabase.md).                                                                                                                                                                  |
| Release y dependencias | [Iroko 1.9.0](https://github.com/pipec80/iroko/releases/tag/iroko-v1.9.0) se publicó desde `685f6e5`. T3 se integró en `8c43bc8`. El [PR #281](https://github.com/pipec80/iroko/pull/281) consolidó #273–#277, aprobó el [CI completo](https://github.com/pipec80/iroko/actions/runs/46549520044) y dejó `27fd917` en GitHub, local y producción Vercel. Se verificó que sólo quedaba `main` y que había cero PR abiertos. |
| Correo                 | Resend `6.41.0`. Pasaron 27 pruebas locales de correo y una comprobación con el SDK instalado que renderizó el mensaje e interceptó la petición.                                                                                                                                                                                                                                                                           |
| Otras dependencias     | Tipos de React `19.3.3`, TypeScript ESLint `8.74.0` alineado y PostCSS `8.5.34` también en el override de pnpm. TypeScript ESLint detectó 22 imports de React usados como tipos, que se ajustaron a `import type`.                                                                                                                                                                                                         |

## Seguimientos

**[SPEC]**

| Pendiente                                            | Responsable y criterio de cierre                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resend · entrega real **[NO VERIFICADO]**            | Integraciones/QA. Acordar entorno, destinatario de prueba y capacidad del plan vigente. Ejecutar un envío controlado, correlacionar su ID con el resultado del proveedor y confirmar recepción. Registrar el flujo probado y su evidencia. Referencia histórica en el [inventario de planes](../exec-plans/README.md), familia 008. |
| Perfil Cloud · guardar **[NO VERIFICADO]**           | Datos/Auth y QA. Se abrió el formulario con una sesión existente. Con un fixture autorizado, guardar un cambio permitido, recargar y confirmar persistencia y limpieza.                                                                                                                                                             |
| T3 · escenarios residuales **[NO VERIFICADO]**       | Datos y dueños de cada RPC. Conservar los casos parciales del plan. Volver al escenario afectado al cambiar permisos, membresía o consumidor.                                                                                                                                                                                       |
| T6 · índices y permisos **Diferido**                 | Datos. Reabrir con ventana de estadísticas y carga representativa, o ante un cambio pertinente de rol creador, migración o consumidor. Registrar la decisión por objeto.                                                                                                                                                            |
| Acceso, organización e invitaciones                  | Auth/QA. Retomar los recorridos y decisiones de correo y sesiones que figuran en el [plan de QA](../exec-plans/active/2026-11-26-cierre-qa-acceso-cuenta.md) y el [seguimiento de correcciones](../quality/iroko-qa-corrections-tracker.md).                                                                                        |
| Mercado Pago · compra y callback **[NO VERIFICADO]** | Billing/propietario. Retomar [011f](../exec-plans/deferred/011-billing/011f-mercadopago-internal-acceptance.md) al completar su prerrequisito de acceso y acordar cuentas, ventana y operaciones. El alcance incluye compra, callback, activación y recuperación.                                                                   |
| Distribución y otros frentes diferidos               | Propietario. 013 requiere una decisión de distribución. Editor avanzado, Robot y nuevos proveedores conservan sus límites documentados. El [Roadmap](../../ROADMAP.md) conserva sus condiciones de retorno.                                                                                                                         |

## Incidencias y límites de la evidencia

**[NOTE]**

- El primer CI de la remediación falló por formato en cinco documentos. Se aplicó Prettier y el candidato corregido pasó CI.
- Las solicitudes HTTP directas durante la comprobación Cloud recibieron 429. Chrome permitió observar Inicio, Facturación y Perfil con una sesión existente. Esa evidencia cubre navegación y lectura.
- Los PR originales de Dependabot omitían E2E y build y quedaron detrás de `main`. El PR consolidado ejecutó ambos navegadores, build y los checks de calidad, seguridad y base de datos.
- La aceptación técnica de 016 mantiene el alcance del [ADR 0005](../adr/0005-replicable-saas-mvp-and-bounded-acceptance.md). Los contratos de [Mercado Pago](../adr/0003-mercadopago-reliability-boundaries.md) y [recuperación e invitaciones](../adr/0006-auth-recovery-and-invitation-entry.md) siguen siendo las referencias de decisión.
