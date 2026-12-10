# Prompt para el frontend — SPEC-26: galería de imágenes y videos (fondo del TV)

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Añade la **galería del negocio**: el administrador sube imágenes y videos
(se guardan en Cloudinary, cada negocio en su carpeta) y elige uno como
**fondo de la cartelera del televisor**. Un video de fondo se reproduce sin
sonido y en bucle.

**URL base de la API:** `https://e9e3-2803-b2a0-82-8c76-7dc1-9051-c28a-223d.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1` y el `Authorization: Bearer`.
Los errores traen `message` en español: muéstralo tal cual.

## 1. Tipos

```ts
interface Media {
  id: string;
  kind: 'image' | 'video';
  url: string;              // Cloudinary. Video: ya en MP4 y a lo sumo 1920 px de ancho
  posterUrl: string | null; // video: su primer cuadro (JPG); imagen: null
  format: string;           // png, jpg, webp, mp4, webm, mov
  width: number; height: number; bytes: number;
  duration: number | null;  // segundos (solo video)
  name: string;             // nombre del archivo subido
  createdAt: string;
  inUse: boolean;           // es el fondo de la cartelera ahora
}
interface MediaList {
  configured: boolean;      // false: no se puede subir (sin Cloudinary)
  limits: { imageBytes: number; videoBytes: number; videoSeconds: number; images: number; videos: number };
  items: Media[];           // la más reciente primero
}
```

Topes: imágenes PNG/JPG/WEBP hasta **8 MB**, máximo **20**; videos
MP4/WEBM/MOV hasta **50 MB** y **3 minutos**, máximo **5**. Valida en el
navegador con `limits` antes de subir (el servidor vuelve a comprobarlo).

## 2. Rutas (sección Ajustes)

| Acción | Petición | Respuesta |
| --- | --- | --- |
| Listar | `GET /media` (o `?kind=image` / `?kind=video`) | `MediaList` |
| Subir | `POST /media` con `FormData`, campo `file` (no pongas `Content-Type`) | `Media` (201). Imagen o video se detecta solo |
| Borrar | `DELETE /media/:id` | 204 |

Errores al subir: 400 (sin archivo, formato no permitido, archivo dañado, "El
video dura más de 3 minutos."), 409 ("La galería está llena (20 imágenes):
borra algo antes de subir más."), 413 ("La imagen pesa más de 8 MB." / "El
archivo pesa más de 50 MB."), 403, 503 (sin Cloudinary o caído: "No se pudo
subir el archivo. Intenta de nuevo."). Un video tarda en subir: muestra
progreso (con `XMLHttpRequest` y `upload.onprogress`) y no dejes cerrar el
diálogo a la mitad.

## 3. Poner de fondo

Igual que hoy, con `PUT /settings/board` (`{ columns, abbreviations,
background, version }`), poniendo en `background` la `url` del elemento.
`GET` y `PUT /settings/board` traen ahora **`backgroundKind`**: `'image'`,
`'video'` o `null` (de fábrica o liso). **No lo mandes de vuelta** en el PUT
(como `fields`): el servidor responde 400 "property backgroundKind should not
exist".

Si borras el elemento que está de fondo (`inUse: true`), el fondo vuelve
solo al de fábrica y llega `settings.changed`: avisa antes de borrarlo
("Es el fondo de la sala; volverá el de fábrica").

## 4. Televisor y cartelera

La foto (`GET /screens/board`, `GET /tickets/board`) trae en `settings`
`background` y **`backgroundKind`**:

- `null` con `background === ''` → fondo de fábrica; `'none'` → liso.
- `'image'` → la imagen como hasta ahora.
- `'video'` → `<video src={background} autoplay muted loop playsinline
  poster={…}>` cubriendo la pantalla (`object-fit: cover`). Si el video no
  carga o se detiene por error, muestra el póster y, sin él, el fondo liso.
  Para el póster en el TV: es la misma URL cambiando `/q_auto,w_1920,c_limit/`
  por `/so_0,q_auto,w_1920,c_limit/` y `.mp4` por `.jpg` (o tómalo de la
  galería).
- Al recibir `settings.changed`, vuelve a pedir la foto: si cambió el fondo,
  cámbialo sin recargar.

## 5. Pantalla de Ajustes → Fondo de la sala

Pestañas **Imágenes** y **Videos** con miniaturas (video: `posterUrl` y su
duración), botón **Subir**, en cada una **Poner de fondo** y **Borrar**, y una
marca en la que está en uso. Además las opciones de siempre: "Fondo de
fábrica" y "Liso". Si `configured` es `false`, deshabilita Subir con "La
subida de imágenes no está configurada en el servidor.".

## 6. Prueba final (por el túnel)

1. Sube una imagen y un video corto: aparecen en sus pestañas con miniatura.
2. Pon el video de fondo: el televisor lo reproduce en bucle, sin sonido y
   sin recargar.
3. Pon la imagen; luego "Liso"; luego "Fondo de fábrica": el TV cambia cada vez.
4. Vuelve a poner el video y bórralo: el TV vuelve al fondo de fábrica solo.
5. Sube un GIF, un video de más de 3 minutos y un archivo de más de 50 MB:
   salen los mensajes del servidor.
