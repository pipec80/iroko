# Iroko Design System — entrada oficial

El sistema de diseño canónico del repositorio está en
[Iroko Design System](<Iroko Design System/>). Hasta el 2026-12-30 la carpeta se
llamó «Axiom Ledger Design System», un nombre de relleno del código original; los
informes históricos y los archivos generados `_ds_*` conservan ese nombre.

## Orden de lectura

1. [Estado y límites](<Iroko Design System/STATUS.md>)
2. [Guía del sistema](<Iroko Design System/README.md>)
3. [Instrucciones para agentes](<Iroko Design System/SKILL.md>)
4. [Tokens canónicos](<Iroko Design System/colors_and_type.css>)
5. [Kits de interfaz](<Iroko Design System/ui_kits/>)
6. [ADR 0002](../adr/0002-canonical-design-system-authority.md)

## Matriz de autoridad

| Pregunta                                     | Autoridad                                    |
| -------------------------------------------- | -------------------------------------------- |
| Intención visual, voz y reglas               | `Iroko Design System/README.md`              |
| Colores, tipografía y tokens                 | `Iroko Design System/colors_and_type.css`    |
| Reglas para Claude Code, Codex u otro agente | `Iroko Design System/SKILL.md`               |
| Implementación que corre hoy                 | `src/app/globals.css` y `src/app/layout.tsx` |
| Estado, evidencia y brechas                  | `Iroko Design System/STATUS.md`              |
| Razón de esta estructura                     | ADR 0002                                     |

La especificación expresa lo que debe existir y el código demuestra lo que
existe. Si divergen, se registra y corrige la brecha; ninguno reemplaza al otro
en silencio.

## Material no canónico

- `Iroko Design System/design_handoff_iroko/` es una exportación
  generada y preservada como referencia de origen.
- `Iroko Design System/brand/` conserva exploraciones históricas.
- Las muestras retiradas están identificadas en
  [preview/README.md](<Iroko Design System/preview/README.md>).
- `dashboard/` y `public/` en este directorio son referencias anteriores a la
  decisión canónica; no deben guiar trabajo nuevo.

No se debe editar una copia generada para cambiar la especificación. Los cambios
comienzan en los archivos canónicos y deben mantener paridad con el runtime y
pasar `pnpm design-system:check`.
