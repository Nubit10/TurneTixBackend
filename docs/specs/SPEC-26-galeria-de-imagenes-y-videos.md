# SPEC-26 — Galería del negocio: imágenes y videos para el fondo del televisor

Estado: verificada (2026-12-09, v2; aprobada el 2026-12-09: D1 por la API, D2 50 MB y 3
min, D3 **20 imágenes** y 5 videos).

> v2 (al aprobar): el tope de imágenes es 20 (no 30). La duración del video
> la mide Cloudinary al subirlo: si pasa de 3 min, se borra en el acto y se
> responde 400 (el servidor no tiene con qué medirla antes sin otra
> dependencia). Regla 6: `backgroundKind` sale de la URL sin ir a la base
> (`video` si es un video de `res.cloudinary.com`), para no consultar la
> galería en cada foto de la cartelera. La URL de un video en la galería ya
> es la de entrega (MP4, `q_auto`, ≤ 1920) y la del póster se guarda aparte. Alcance: subir, listar y borrar las
imágenes y los videos de cada negocio en Cloudinary (carpetas de SPEC-24), y
poder poner uno de ellos de fondo de la cartelera (`background` de SPEC-19).
No toca el logo (SPEC-24) ni lo que se muestra encima del fondo.

## Problema

El dueño pidió subir **videos** e **imágenes** por negocio, cada cosa en su
carpeta (2026-12-09). El monolito tenía una galería de fotos de fondo para el
televisor (Cloudinary, etiqueta `turnos_fondo`, 8 MB, subida firmada desde el
navegador) y **no tenía videos**. Aquí el fondo (SPEC-19 D1) es una URL
escrita a mano: no hay dónde subir nada.

## Solución

```
Ajustes ─► POST /media (multipart "file") ─► tipo por sus bytes
        ─► imagen: "<Nombre>/imagenes"  ·  video: "<Nombre>/videos"  (Cloudinary)
        ─► business_media ─► respuesta con la URL
Ajustes ─► PUT /settings/board { background: <url de la galería> } (SPEC-19)
TV ─► foto/ajustes con background + backgroundKind ('image' | 'video')
     └► video: <video autoplay muted loop playsinline>
```

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `business_media` | `id` | uuid PK | |
| | `businessId` | uuid FK (`CASCADE`) | índice |
| | `kind` | enum `image` / `video` | |
| | `publicId` | text | Con su carpeta |
| | `url` | text | `secure_url` |
| | `format` | varchar(10) | `jpg`, `png`, `webp`, `mp4`, `webm`, `mov` |
| | `width`, `height`, `bytes` | int | |
| | `duration` | real null | Segundos (solo video) |
| | `name` | varchar(120) | Nombre del archivo, para reconocerlo |
| | `createdBy` | uuid null | |
| | `createdAt` | `timestamptz` | |

### Contrato de API

| Verbo | Ruta | Rol | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/media?kind=image\|video` | Sección `settings` | — | `{ configured, limits, items: Media[] }` (más reciente primero) | 400 `kind`, 403 |
| POST | `/media` | Sección `settings` | `multipart`, campo `file` | `Media` (201) | 400 formato / ilegible / video muy largo; 409 tope de la galería; 413 peso; 503 sin Cloudinary |
| DELETE | `/media/:id` | Sección `settings` | — | 204 | 404 (otro negocio o no existe) |

```ts
interface Media {
  id: string;
  kind: 'image' | 'video';
  url: string;        // Cloudinary
  posterUrl: string | null; // video: un cuadro como imagen (transformación de Cloudinary)
  format: string;
  width: number; height: number; bytes: number;
  duration: number | null;
  name: string;
  createdAt: string;
  inUse: boolean;     // es el fondo de la cartelera ahora
}
// limits: { imageBytes, videoBytes, videoSeconds, images, videos }
```

Cambios en SPEC-19: `background` acepta, además de `''`, `none` y una URL
`https`, la URL de un elemento de la galería; la foto de la cartelera y
`GET/PUT /settings/board` ganan `backgroundKind: 'image' | 'video' | null`
(`null` = de fábrica o liso), y el video se sirve con
`q_auto,w_1920,c_limit` (no se manda el original al televisor).

### Reglas de negocio

1. Imágenes: PNG, JPEG o WEBP hasta **8 MB** (el monolito). Videos: MP4,
   WEBM o MOV, ver D2. El tipo se comprueba por los bytes, no por el nombre.
2. Carpeta: `<Nombre del negocio>/imagenes` o `<Nombre del negocio>/videos`
   (SPEC-24). Nombre del recurso al azar: varias fotos y videos conviven.
3. Cada negocio solo ve, usa y borra lo suyo; un id ajeno → 404.
4. Tope por negocio: ver D3. Lleno → 409 "La galería está llena: borra algo
   antes de subir más.".
5. Borrar lo que está de fondo: el fondo vuelve al de fábrica (`''`), se
   avisa `settings.changed` y el TV cambia solo. Se borra de Cloudinary
   también (un fallo allí solo va al log).
6. Poner de fondo: `PUT /settings/board` como hoy; si la URL es de la
   galería, `backgroundKind` sale de ahí. Una URL de otra galería o un video
   escrito a mano no se aceptan como video (quedan como `image` si son
   `https`, como en SPEC-19).
7. El televisor reproduce el video **sin sonido** y en bucle; si no puede
   (red, formato), muestra `posterUrl` y, sin eso, el fondo liso.
8. Subir, borrar y cambiar el fondo van al registro como
   `CONFIGURACION_ACTUALIZADA` (no se guardan en la base).

> Decisión pendiente D1: **¿por dónde suben los archivos?** (a)
> **Recomendada:** por la API, como el logo (SPEC-24): las claves nunca
> salen, el servidor valida tipo, peso y duración antes de subir, y el
> frontend usa un solo `FormData`. El archivo pasa por el servidor (a disco
> temporal, no a memoria). (b) Del navegador directo a Cloudinary con un
> permiso firmado (como el monolito) y luego "ya lo subí" a la API: no carga
> el servidor, pero Cloudinary no limita peso en la subida firmada y hay que
> revisar y borrar después lo que se pase.

> Decisión pendiente D2: **¿límites del video?** El plan gratis de
> Cloudinary admite hasta 100 MB por video, y un televisor lo baja entero
> cada vez que arranca. (a) **Recomendada:** hasta **50 MB** y **3 minutos**.
> (b) Hasta 100 MB, sin límite de duración.

> Decisión pendiente D3: **¿cuántos por negocio?** Cada archivo gasta
> espacio y tráfico de la cuenta de Cloudinary (una sola para todos los
> negocios). (a) **Recomendada:** 30 imágenes y 5 videos por negocio. **Resuelta: 20 imágenes y 5 videos.** (b)
> Sin tope.

## Sin cambios / fuera de alcance

- Logo: SPEC-24.
- Lista de reproducción (varios videos o fotos rotando), videos con sonido,
  videos en otras pantallas que no sean el fondo del televisor: spec aparte.
- Fondo distinto por grupo de TV (SPEC-21): hoy es uno por negocio.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/media/helpers/media.ts` (+ spec) | Tipos de video por bytes, nombres al azar |
| `src/media/cloudinary.service.ts` | Subir video (`video/upload`), borrar video, póster |
| `src/media/entities/business-media.entity.ts`, `media.service.ts`, `media.controller.ts` | Galería |
| `src/board/*`, `src/settings/*` | `backgroundKind`, borrar lo que está de fondo |

## Para el frontend

- Ajustes → Pantalla → "Fondo": galería con pestañas Imágenes / Videos,
  botón Subir (`POST /media`), Borrar, y "Poner de fondo" (`PUT
  /settings/board` con su `url`). Avisos con `limits` antes de subir.
- Televisor: si `backgroundKind === 'video'`, `<video autoplay muted loop
  playsinline poster>`; si falla, `posterUrl`.
- Se entrega un prompt al verificar.

## Criterios de aceptación

1. Subir una imagen y un video: quedan en `<Nombre>/imagenes` y
   `<Nombre>/videos`; `GET /media` los lista con medidas y duración.
2. Ponerlos de fondo: la foto de la cartelera y el TV reciben la URL y
   `backgroundKind` correcto; `settings.changed` llega.
3. Borrar el que está de fondo: vuelve el de fábrica y desaparece de
   Cloudinary.
4. 400 formato, archivo dañado, video muy largo; 413 peso; 409 tope; 403 sin
   Ajustes; 404 de otro negocio; 503 sin Cloudinary.
5. Lo subido en las pruebas se borra con sus carpetas.
6. `npm run build`, `npm run lint` y `npm test` sin errores; regresión
   SPEC-19.

## Progreso

- [x] Aprobación del dueño (D1 a, D2 a, D3 20 imágenes y 5 videos)
- [x] Entidad, Cloudinary de video, ayudas + unitarias
- [x] Rutas de la galería y `backgroundKind`
- [x] Verificación con Cloudinary (limpiando) y regresión SPEC-19
- [x] Prompt para el frontend (`docs/prompts/SPEC-26-frontend.md`)

## Resultado

Verificada el 2026-12-09 contra la API local y la cuenta real de Cloudinary.

- **38/38 en vivo** (negocios `s26a-mxgwne17`, `s26b-mxgwne17`, script
  `verify-spec26.mjs`; video de prueba: el `dog.mp4` público de la demo de
  Cloudinary): lista vacía con límites, 400 `kind`, 403, 401; imagen en
  `<Nombre>/imagenes/img-…` y video en `<Nombre>/videos/vid-…` con duración
  y póster; la imagen, el MP4 de entrega y el póster JPG abren; filtro y
  orden; fondo video/imagen/liso con `backgroundKind` en los ajustes y en la
  foto (`/tickets/board`), `inUse`; 400 sin archivo, GIF, texto `.mp4`,
  video roto; 413 imagen > 8 MB y archivo > 50 MB; 403; 404 de otro negocio y
  sin verla; 409 con 20 imágenes; borrar el fondo → de fábrica, `version`+1,
  `settings.changed` y fuera de Cloudinary; borrar otra no avisa.
- **6 unitarias nuevas** (12 del módulo): video > 3 min se borra y 400; URL
  de entrega y póster; 409 con 5 videos; tipos de video por bytes; tipo de
  fondo. `build`, `lint` y 312 pruebas sin errores. Regresión SPEC-19 49/49.
- Lo subido (también lo de una primera corrida que se cortó por el script)
  se borró con sus carpetas; en la cuenta solo queda `hospital`.

Sin verificar en vivo: el video de más de 3 minutos (unitaria) y WEBM/MOV
reales (detección por bytes en unitarias).
