# SPEC-31 — Diseño de la pantalla del televisor: turnos, video e imágenes donde el negocio quiera

Estado: verificada (2026-12-10, v1; aprobada el 2026-12-10 con D4–D5 recomendadas). Alcance: módulo 9.
Cada televisor de SPEC-30 guarda **su diseño** (dónde va y qué tamaño tiene
cada sección) y **su contenido** (qué videos e imágenes de la galería,
SPEC-26). Toca `src/screens` (rutas del diseño, foto del televisor) y
`src/rooms` (aplicar a toda la sala). No toca la cartelera del personal.

## Problema

Hoy la pantalla del televisor tiene una forma fija: encabezado, turnos a la
izquierda y un panel de contenido a la derecha. Cada sala de espera es
distinta (televisores verticales, salas donde importa más la publicidad,
otras donde solo se quieren los turnos). El dueño quiere que cada televisor
se pueda **personalizar de forma muy visual**: arrastrar y cambiar el tamaño
de cada sección.

## Solución

La pantalla del televisor tiene un **encabezado fijo** (logo, nombre del
negocio, reloj; D4) y debajo un **área de 12 × 12 cuadros** donde van tres
secciones:

| Sección | Clave | Qué muestra |
| --- | --- | --- |
| Turnos | `queue` | La lista de llamados (la cartelera de SPEC-19, filtrada por SPEC-30) |
| Video | `video` | Los videos elegidos de la galería, uno tras otro, en bucle |
| Imágenes | `images` | Las imágenes elegidas, en slide, cada N segundos |

Cada sección es un rectángulo en cuadros enteros (`x`, `y`, `w`, `h`), y se
puede esconder. El frontend lo dibuja con una cuadrícula de arrastrar y
redimensionar (por ejemplo `react-grid-layout` con `cols = 12`,
`maxRows = 12`), y el televisor lo pinta con CSS grid de 12 × 12.

```
Por defecto (D5), como la pantalla de hoy:
┌──────────────────────── encabezado fijo ─────────────────────────┐
├───────────────────────────────────────────┬──────────────────────┤
│ Turnos  x0 y0 w8 h12                       │ Video  x8 y0 w4 h12  │
│                                           │                      │
└───────────────────────────────────────────┴──────────────────────┘
Imágenes: escondida (x8 y6 w4 h6, por si la activan).
```

### Modelo de datos

En `screens` (SPEC-30):

| Campo | Tipo | Notas |
| --- | --- | --- |
| `layout` | jsonb null | `ScreenLayout`. null = el de fábrica |
| `media` | jsonb null | `ScreenMedia`. null = el de fábrica |

```ts
interface Region {
  visible: boolean;
  x: number; y: number;  // enteros 0–11: esquina de arriba a la izquierda
  w: number; h: number;  // enteros 1–12: ancho y alto en cuadros
}
interface ScreenLayout {
  queue: Region;          // siempre visible
  video: Region;
  images: Region;
}
interface ScreenMedia {
  videoIds: string[] | null;   // null = todos los videos de la galería (más nuevo primero)
  imageIds: string[] | null;   // null = todas las imágenes de la galería
  slideSeconds: number;        // 3–120 segundos por imagen
  videoMuted: boolean;         // el video sin sonido, para que se oiga el llamado
}
// De fábrica:
// layout = { queue: {visible:true,x:0,y:0,w:8,h:12},
//            video: {visible:true,x:8,y:0,w:4,h:12},
//            images:{visible:false,x:8,y:6,w:4,h:6} }
// media  = { videoIds: null, imageIds: null, slideSeconds: 8, videoMuted: true }
```

### Contrato de API

Del administrador (sección `screens`; otro negocio → 404):

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| PUT | `/screens/:id/display` | `{ layout?: ScreenLayout \| null, media?: ScreenMedia \| null }` (al menos uno; null = de fábrica) | `{ screen: RoomScreen }` | 400, 404 |
| PUT | `/rooms/:id/display` | igual | `{ room: Room }` (todos sus televisores con ese diseño) | 400, 404, 400 sala sin televisores |

`GET /rooms` (SPEC-30) ya trae `layout` y `media` de cada televisor, nunca
null (si no se tocó, el de fábrica), para dibujar las miniaturas.

Del televisor: `GET /screens/board` suma

```ts
screen: {
  id: string;
  name: string;
  roomName: string;
  floor: string | null;
  layout: ScreenLayout;          // nunca null
  media: {
    videos: MediaItem[];         // en el orden elegido; solo los que siguen en la galería
    images: MediaItem[];
    slideSeconds: number;
    videoMuted: boolean;
  };
}
interface MediaItem {
  id: string; url: string; posterUrl: string | null;
  width: number; height: number; duration: number | null; name: string;
}
```

Y el aviso `screen.changed` (SPEC-30, regla 16) le dice que la vuelva a pedir.
Borrar o subir algo a la galería publica `screen.changed` con **todos** los
televisores del negocio (los que usan "todos" o esa pieza cambian).

### Reglas de negocio

1. Cada región: enteros, `0 ≤ x ≤ 11`, `0 ≤ y ≤ 11`, `w ≥ 1`, `h ≥ 1`,
   `x + w ≤ 12`, `y + h ≤ 12`: si no, 400 `La sección "Turnos" se sale de la
   pantalla.` (o "Video", "Imágenes").
2. Tamaño mínimo de una región **visible**: Turnos 4 × 4, Video e Imágenes
   2 × 2: 400 `La sección "Video" es muy pequeña (mínimo 2 × 2 cuadros).`
3. **Turnos siempre visible**: 400 `La sección "Turnos" no se puede
   esconder.`
4. Dos regiones **visibles** no se montan: 400 `Las secciones "Turnos" y
   "Video" se montan. Muévelas para que no se toquen.` Las escondidas no
   cuentan. No hace falta llenar toda el área (lo que sobra queda con el
   fondo de la cartelera).
5. `videoIds` / `imageIds`: null = todos; una lista = esos, en ese orden, sin
   repetir (400 `Un video aparece dos veces.`), cada uno de la galería del
   negocio y del tipo correcto (400 `Uno de los videos elegidos ya no está en
   la galería. Recarga la página.`; igual con imágenes). Lista vacía = la
   sección no tiene nada que mostrar (el televisor pinta el logo).
6. `slideSeconds` entero 3–120 (400 `El tiempo de cada imagen va de 3 a 120
   segundos.`); `videoMuted` booleano.
7. Una pieza borrada de la galería **desaparece sola** de los televisores que
   la elegían (al leer); no hace falta tocar el diseño.
8. `PUT /rooms/:id/display` copia el mismo `layout` y/o `media` a **todos**
   los televisores de la sala (D4) en una transacción; sala sin televisores →
   400 `Esta sala no tiene televisores.` Publica `screen.changed` con todos.
9. Registro: `PANTALLA_ACTUALIZADA` con `cambio: 'diseño'` y/o `'contenido'`
   (y `sala: true` al aplicar a la sala).

## Decisiones (aprobadas el 2026-12-10, las recomendadas)

- **D4:** el diseño es por televisor, con "aplicar a toda la sala". El
  encabezado (logo, nombre, reloj) queda fijo arriba, fuera de la cuadrícula.
- **D5:** por defecto como la pantalla de hoy: Turnos 8/12 a la izquierda,
  Video 4/12 a la derecha, Imágenes escondida.

## Sin cambios / fuera de alcance

- El fondo, las columnas y las abreviaturas de la cartelera (SPEC-19 y 26).
- Subir o borrar videos e imágenes: la galería de SPEC-26.
- Programar contenido por horario: no.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/screens/helpers/screen-display.ts` (+ `.spec.ts`) | Puros: diseño de fábrica, validar regiones, contenido |
| `src/screens/screens.service.ts`, `.controller.ts`, `dto/*` | `PUT /screens/:id/display` |
| `src/rooms/*` | `PUT /rooms/:id/display` |
| `src/screens/screen-board.controller.ts` | `screen` en la foto |
| `src/media/media.service.ts` | `screen.changed` al subir o borrar |

## Para el frontend

En el mismo prompt de SPEC-30 (`docs/prompts/SPEC-30-31-frontend.md`): el
editor de diseño (cuadrícula 12 × 12 de arrastrar y redimensionar, con vista
previa), el selector de videos e imágenes, y la pantalla del televisor
(`/tv`) pintando las tres secciones con CSS grid.

## Criterios de aceptación

1. Un televisor sin tocar trae el diseño y contenido de fábrica en
   `GET /rooms` y en la foto.
2. Guardar un diseño válido → se ve en `GET /rooms` y en la foto; el
   televisor recibe `screen.changed`.
3. Cada regla 1–6 → 400 con su mensaje.
4. Elegir videos e imágenes: la foto trae solo esos, en ese orden; borrar uno
   de la galería → ya no sale.
5. Aplicar a toda la sala → todos sus televisores con el mismo diseño; sala
   vacía → 400.
6. Otro negocio → 404.
7. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D4–D5)
- [x] Puros del diseño + unitarias
- [x] Rutas del diseño (televisor y sala)
- [x] `screen` en la foto y `screen.changed` desde la galería
- [x] Verificación contra la API
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-10 con SPEC-30 (mismo script, 118/118) + 8 unitarias
(`src/screens/helpers/screen-display.spec.ts`: de fábrica, reglas 1–7,
guardado dañado → de fábrica).

Criterios: 1 (de fábrica en `GET /rooms` y en la foto), 2 (diseño válido
guardado, `screen.changed` al TV, foto con el diseño nuevo), 3 (se sale, no
entero, muy pequeña, Turnos escondido, se montan, falta una sección,
video repetido, de otro negocio, video como imagen, segundos y
`videoMuted` inválidos → 400), 4 ("todos" = la galería del negocio, la más
nueva primero; elegidos en su orden con sus datos; borrado de la galería →
desaparece), 5 (aplicar a la sala; sala vacía → 400; valida igual), 6
(otro negocio → 404), 7.

Desviaciones: la galería se probó con filas insertadas en la base (sin
subir a Cloudinary); `screen.changed` al subir o borrar de la galería quedó
cubierto por código y unitarias de `media.service`, no en vivo.
