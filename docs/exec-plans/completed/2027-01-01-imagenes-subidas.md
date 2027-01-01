# Imágenes subidas: formato, tamaño y datos ocultos (IRO-40)

**Partida:** `90cd5a7`. **Alcance:** solo local; PR en borrador.

## Objetivo

Publicar cada avatar y logo bien orientado, achicado, en WebP y sin metadatos.

## Decisiones

- **Un solo lugar:** `publishBrandImage` en `src/lib/brand-image-upload.ts` convierte y publica. Avatares y logos ya pasan por ahí, y así no se puede publicar el original por error.
- **Tamaño:** 512 px por lado como máximo, sin recortar ni agrandar. Lo más grande que se muestra hoy son 80 px; 512 cubre pantallas de alta densidad y una vista futura más grande.
- **Formato:** WebP con la calidad por defecto de `sharp` (80). Los SVG pasan de PNG a WebP. Una imagen animada se publica fija, con su primer cuadro: `sharp` no puede girar varios cuadros y, al convertirla, una animación podía crecer y pasar el límite de 2 MB.
- **Metadatos:** `sharp` los quita y convierte a sRGB por defecto ([salida](https://sharp.pixelplumbing.com/api-output/#keepmetadata)); `autoOrient()` aplica la orientación antes de quitarla ([operación](https://sharp.pixelplumbing.com/api-operation/#autoorient)).
- **Archivos dañados:** convertir decodifica la imagen completa, así que reemplaza a la revisión con `stats()`.

## Pasos

1. Prueba E2E y pruebas unitarias con una foto que tiene ubicación y orientación; deben fallar.
2. Convertir en `publishBrandImage` y ajustar las pruebas que esperaban el archivo original.
3. Medir AVIF y revisar cada `unoptimized`.
4. Escribir la regla de formatos en el sistema de diseño.
5. Revisar, suite completa y PR en borrador.

## Mediciones

Con `sharp` 0.35.5 y una foto sintética de 3000 × 2000, porque el repositorio no tiene fotos reales.

| Caso                      | Peso     | Tiempo |
| ------------------------- | -------- | ------ |
| Original JPG              | 366,7 KB | —      |
| 512 px, WebP 80 (elegido) | 12,1 KB  | 23 ms  |
| 512 px, WebP sin pérdida  | 175,7 KB | 63 ms  |
| 1200 px, WebP 75          | 29,6 KB  | 81 ms  |
| 1200 px, AVIF 55          | 32,6 KB  | 113 ms |

**AVIF: no se activa.** Las únicas imágenes que usan `next/image` sin `unoptimized` son los logos SVG de Google en el acceso, que no cambian de formato. Activarlo no reduciría nada hoy. Next.js también recomienda WebP para la mayoría de los casos ([formats](https://nextjs.org/docs/app/api-reference/components/image#formats)).

**`unoptimized`: se mantiene en los seis usos.** En el perfil y los ajustes de la organización hace falta para la vista previa `blob:`. En la barra superior, el menú lateral, el selector de organización y los miembros, Next.js responde 400 con Supabase local (comprobado), porque bloquea las IP locales ([dangerouslyAllowLocalIP](https://nextjs.org/docs/app/api-reference/components/image#dangerouslyallowlocalip)). Activar esa opción abriría un riesgo a cambio de pocos KB.

## Resultado

| Foto de prueba de 1600 × 1200, de costado y con ubicación | Antes        | Después   |
| --------------------------------------------------------- | ------------ | --------- |
| Archivo publicado                                         | JPG          | WebP      |
| Tamaño                                                    | 1600 × 1200  | 384 × 512 |
| Datos ocultos                                             | Se conservan | Ninguno   |

Comprobado en local: 8 pruebas de navegador (`uploads-016`, `storage-limits` y `qa-storage-realtime`), suite completa, tipos, lint y `knip`.

## Fuera de alcance

- Los archivos publicados antes no cambian. Al reemplazar una imagen, la anterior sigue disponible en su dirección; borrarla necesita una decisión aparte.
- El límite de 2 MB del avatar y de 4 MB del logo se mantiene.
