# SPEC-24 — Logo del negocio: subirlo en Ajustes y verlo en todas las pantallas

Estado: verificada (2026-12-09; v3 del 2026-12-25 sin probar con Cloudinary real; aprobada el 2026-12-09: D1 Cloudinary con carpeta por
negocio, D2 pública como el monolito, D3 sin tamaños). Alcance: el logo de
cada negocio (subir, quitar, mostrar) y su aviso en vivo. Deja lista la
carpeta de videos e imágenes de cada negocio en Cloudinary; subir videos o
fondos va en su propia spec. No toca los iconos de la app instalable ni el
PDF de reportes (fuera de la migración).

> v2 (al aprobar): D1 pasó de Postgres a **Cloudinary** (decisión del
> dueño), con una carpeta por negocio y subcarpetas `imagenes` y `videos`. La
> imagen ya no va en la base: la tabla guarda solo de qué recurso de
> Cloudinary se trata. La ruta pública redirige a Cloudinary (como el
> monolito). Más de 5 MB → 413.

> v3 (2026-12-25, pedido del dueño): el logo va en su propia subcarpeta,
> `<Nombre del negocio>/logo`, y no en `imagenes`. Uno subido antes sigue
> sirviendo donde está; al cambiarlo, el nuevo va a `logo` y el viejo se borra.
> Lo que "Resultado" dice de `imagenes/logo-<código>` es de la v2.

## Problema

El frontend ya pide `/api/marca` (la ruta del monolito) y recibe 404: el logo
no se migró. En el monolito había **un** logo (el del hospital) en
Cloudinary con un identificador fijo, y un logo "de siempre" en `public/`.
Aquí hay muchos negocios: cada uno necesita el suyo, y el que no suba ninguno
ve el logo de fábrica de DigiTurno (lo pone el frontend).

## Solución

```
Ajustes ─► PUT /brand/logo (multipart "file") ─► valida firma y peso
        ─► API sube a Cloudinary: "<Nombre del negocio>/logo/logo-<código>"
        ─► business_logos (qué recurso) ─► canal: brand.changed
GET /brand            ─► { configured, logo: BrandLogo | null }
GET /brand/logo/:code ─► 302 a Cloudinary (pública) · 404 sin logo
```

La API sube el archivo (no el navegador): las claves nunca salen del
servidor, y el archivo se valida antes de gastar una subida.

### Carpetas en Cloudinary (decisión del dueño)

```
<Nombre del negocio>/
  logo/       logo-<código>
  imagenes/   la galería (SPEC-26)
  videos/     la galería (SPEC-26)
```

- El nombre es el del negocio (`businesses.name`), sin `/ \ ? & # % < > :`
  ni espacios de sobra; vacío tras limpiarlo → el código del negocio.
- El recurso del logo se llama `logo-<código>`: dos negocios con el mismo
  nombre comparten carpeta pero no se pisan.
- Si el negocio cambia de nombre, el logo viejo sigue sirviendo (la tabla
  guarda su recurso); al subir otro, se borra el anterior de la carpeta
  vieja.

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `business_logos` | `businessId` | uuid, PK y FK a `businesses` (`CASCADE`) | Uno por negocio |
| | `publicId` | text | Recurso en Cloudinary (con su carpeta) |
| | `url` | text | `secure_url`: lleva la versión (`/v123/`), cambia con cada logo |
| | `format` | varchar(10) | `png`, `jpg` o `webp` |
| | `width`, `height`, `bytes` | int | Los que responde Cloudinary |
| | `createdAt`, `updatedAt` | `timestamptz` | |

### Contrato de API

| Verbo | Ruta | Rol | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/brand` | Cualquier usuario del negocio | — | `{ configured, logo }` | 401, 403 super admin |
| PUT | `/brand/logo` | Sección `settings` (ADMIN) | `multipart/form-data`, campo `file` | `{ configured: true, logo }` | 400 sin archivo / no es PNG-JPEG-WEBP / Cloudinary no la lee; 413 > 5 MB; 403; 503 sin Cloudinary o Cloudinary caído |
| DELETE | `/brand/logo` | Sección `settings` | — | `{ configured, logo: null }` | 403; 503 Cloudinary caído |
| GET | `/brand/logo/:businessCode` | **Pública** (D2) | — | 302 a `logo.url`, `Cache-Control: public, max-age=60` | 404 (código inexistente o sin logo: mismo mensaje) |
| GET | `/screens/brand` | Televisor vinculado | — | igual que `GET /brand` | 401 |

```ts
interface BrandLogo {
  url: string;          // https://res.cloudinary.com/…/v123/…/logo-<código>.png
  width: number;
  height: number;
  bytes: number;
  format: 'png' | 'jpg' | 'webp';
  updatedAt: string;    // ISO
  lowResolution: boolean; // lado menor < 300 px: se verá borroso en el TV
}
// configured: hay claves de Cloudinary (se puede subir)
```

Evento nuevo del canal (SPEC-18), al personal, a los consultorios y a los
televisores del negocio: `brand.changed { logo: BrandLogo | null }`.

### Reglas de negocio

1. Un logo por negocio. Subir otro lo **reemplaza** (mismo recurso,
   `overwrite` + `invalidate`); no quedan copias.
2. Solo PNG, JPEG o WEBP, hasta **5 MB**, comprobado por los primeros bytes
   del archivo, no por el nombre ni por el `Content-Type` del navegador. SVG
   y GIF no.
3. El servidor no recorta ni reduce (D3): la imagen tal cual; el frontend la
   escala.
4. Lado menor < 300 px: se acepta, con `lowResolution: true` (el frontend
   avisa "se verá borroso en el televisor", como el monolito).
5. Subir y quitar avisan `brand.changed` por el canal: el televisor, que no
   recarga nunca, cambia el logo en el acto. Van al registro de eventos como
   `CONFIGURACION_ACTUALIZADA` con `{ logo: 'subido' | 'quitado' }` (no se
   guardan en la base: lista blanca de SPEC-03).
6. Sin logo, `logo: null`: el frontend muestra el de fábrica de DigiTurno.
7. Sin claves de Cloudinary: `configured: false`, subir → 503 "La subida de
   imágenes no está configurada en el servidor."; el logo ya guardado sigue
   mostrándose.
8. Si Cloudinary falla o tarda más de 20 s: 503 "No se pudo subir el logo.
   Intenta de nuevo." y nada cambia en la base. Al quitar, si Cloudinary no
   responde, se quita igual de la base (el recurso huérfano se registra en el
   log).
9. La ruta pública por código no dice si el código existe: mismo 404.

## Sin cambios / fuera de alcance

- Subir videos y fondos (galería): su propia spec, en las carpetas de arriba.
- Fondo de la cartelera: sigue siendo la URL de SPEC-19.
- Iconos de la app instalable, `manifest`, logo del PDF de reportes.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/media/cloudinary.service.ts`, `media.module.ts` (global) | Nuevo. Firmar, subir, borrar; carpeta del negocio (`logo`/`imagenes`/`videos`) |
| `src/media/helpers/media.ts` (+ `.spec.ts`) | Nombre de carpeta, firma, tipo de imagen por sus bytes |
| `src/brand/entities/business-logo.entity.ts` | Nuevo |
| `src/brand/brand.service.ts`, `brand.controller.ts`, `brand.module.ts` | Nuevos: rutas, aviso y registro |
| `src/realtime/interfaces/realtime-event.ts` | `brand.changed` |
| `.env.template` | `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` |

## Para el frontend

- Cambiar `/api/marca` por `GET /api/brand` (sesión) y `/screens/brand` (TV).
- Subir con `PUT /api/brand/logo` (`FormData` con `file`), quitar con
  `DELETE`. Escuchar `brand.changed` y volver a pintar con `logo.url`.
- Sin sesión (vincular TV, PIN del médico): `<img src="{API}/brand/logo/{code}">`
  y, si falla, el de fábrica.

## Criterios de aceptación

1. Subir PNG, JPEG y WEBP: queda en `<Nombre>/logo/logo-<código>` en
   Cloudinary; `GET /brand` lo trae con medidas; la URL abre la imagen; la
   ruta pública redirige a ella.
2. Subir otro lo reemplaza (la URL cambia de versión); quitar → `logo: null`,
   la ruta pública → 404 y el recurso ya no está en Cloudinary.
3. 400 sin archivo y con GIF/SVG/texto renombrado a `.png`; 413 > 5 MB; 403
   sin Ajustes; 401 sin token.
4. Otro negocio no ve ni cambia el logo ajeno; código inexistente → 404.
5. `brand.changed` llega por el canal del personal y del TV.
6. Sin claves: `configured: false` y subir → 503.
7. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1 Cloudinary por negocio, D2 a, D3 a)
- [x] Cloudinary y ayudas puras + unitarias
- [x] Entidad, rutas, aviso y registro
- [x] Verificación contra la API y Cloudinary (limpiando lo subido)
- [x] Prompt para el frontend (`docs/prompts/SPEC-24-frontend.md`)

## Resultado

Verificada el 2026-12-09 contra la API local y la cuenta real de Cloudinary
(claves en `.env`, ignorado por git).

- **41/41 en vivo** (negocios `s24a-mxgvusbo`, `s24b-mxgvusbo`, script
  `verify-spec24.mjs`): estado inicial (`configured`, `null`, 401, 403 super
  admin); PNG 400×300 en `<Nombre>/imagenes/logo-<código>` (el nombre con
  `/` queda limpio), la URL abre, la pública redirige con `max-age=60` y
  acepta mayúsculas; `brand.changed` al personal y al TV, no a otro negocio;
  `/screens/brand`; reemplazo por WEBP 1×1 (`lowResolution`) y JPEG; una
  sola fila; 400 sin archivo, GIF, SVG con `.png`, PNG roto (Cloudinary no
  lo lee); 413 > 5 MB; 403 y 401; los errores no tocan el logo; renombrar el
  negocio: el viejo sigue, el nuevo va a la carpeta nueva y el viejo se borra
  de Cloudinary; B no pisa a A; quitar → `null`, aviso, 404 público y el
  recurso borrado en Cloudinary.
- Sin claves (API en 3011): `configured: false`, subir → 503 con el mensaje.
- 6 unitarias (carpeta, firma con el ejemplo de Cloudinary, tipo por bytes).
  `build`, `lint` y las 306 pruebas sin errores.
- Lo subido en las pruebas se borró, con sus carpetas. En la cuenta solo
  queda la carpeta `hospital`, que ya estaba.

Cuenta de Cloudinary en modo de carpetas dinámicas: `folder` pone a la vez
la carpeta y el prefijo del `public_id` (comprobado).
