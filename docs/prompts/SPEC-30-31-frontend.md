# Prompt para el frontend — SPEC-30 y SPEC-31: Salas con sus televisores, y el diseño de cada pantalla

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Vas a rehacer la pestaña **Ajustes → Televisores** del panel y la pantalla
del televisor (`/tv`). Es un cambio **grande y que rompe lo anterior**: el
backend ya no tiene grupos de TV ni PIN general. Lee este documento entero
antes de tocar código, y sigue el orden de la sección 12.

## 0. Qué cambia, en una frase

Antes: un PIN general (o el PIN de un "grupo") vinculaba televisores, y
después se acomodaban en grupos. **Ahora:** el negocio crea **salas** (por
ejemplo "Sala de espera Odontología", en el "Piso 1"), dentro de cada sala
**crea sus televisores**, y **cada televisor tiene su propio PIN de 3
dígitos**, decide **qué muestra** (todo o ciertos servicios, programas y
especialidades) y tiene **su propio diseño de pantalla**: dónde va y de qué
tamaño es la sección de **Turnos**, la de **Video** y la de **Imágenes**. El
aparato físico (la app Turnos TV o el navegador en `/tv`) se conecta
escribiendo el código del negocio y **el PIN de ese televisor**.

### Lo que hay que BORRAR del frontend

Todo esto ya **no existe** en la API (responde 404). Quita el código, los
tipos, los hooks y los textos que lo usan:

| Ya no existe | Qué era | Qué se usa ahora |
| --- | --- | --- |
| `GET /screens` | Lista de televisores + PIN general | `GET /rooms` |
| `POST /screens/pin` | Crear el PIN general | Cada televisor nace con su PIN (`POST /rooms/:id/screens`) |
| `PUT /screens/:id/group` | Mover un TV de grupo | `PATCH /screens/:id { roomId }` |
| `PATCH /screens/:id { name }` | Renombrar | `PATCH /screens/:id` (acepta más campos, ver 3.6) |
| `DELETE /screens/:id` = desvincular | **Cambió de significado** | `DELETE /screens/:id` ahora **BORRA el televisor**. Para solo desconectar el aparato: `POST /screens/:id/unlink` |
| `GET/POST/PATCH /screen-groups…`, `/screen-groups/:id/pin`, `/general-pin`, `/presentation`, `/uncovered-doctors` | Grupos de TV | Salas (`/rooms`) y televisores (`/screens/:id`) |
| `groupName` en la respuesta de `POST /screens/link` | | `roomName`, `floor`, `screenId` |

En la pantalla de hoy desaparecen: la tarjeta **"PIN de los televisores"**
(con "Crear PIN"), la tabla **"Televisores vinculados"** con el selector de
**Grupo**, y la sección **"Grupos de televisores"**. Todo eso se reemplaza
por la vista de **Salas** de la sección 4.

## 1. Conexión

**URL base de la API:** `https://9eba-2803-b2a0-82-172f-7171-6437-d434-f634.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia: pídela al dueño). Manda en **todas**
las peticiones la cabecera `ngrok-skip-browser-warning: 1`.

- Rutas del **panel**: `Authorization: Bearer <jwt del personal>` con la
  sección `screens` (sin ella → 403). Un id de otro negocio → 404.
- Rutas del **televisor**: `Authorization: Bearer <token del televisor>`.
- Todo error trae `message` en español (a veces un arreglo de textos, en los
  400 de validación): **muéstralo tal cual** en un aviso (toast) o bajo el
  campo. No inventes mensajes propios para errores del servidor.
- Swagger: `<URL base>/docs` (etiquetas **Rooms** y **Screens**).

## 2. Tipos (cópialos tal cual a `types/screens.ts` o donde tengas los tipos)

```ts
/** Una sala del negocio. */
export interface Room {
  id: string;
  name: string;               // 1–60, único en el negocio (sin distinguir mayúsculas)
  floor: string | null;       // texto libre 1–40 ("Piso 1", "Sótano"); null = sin piso
  position: number;           // orden en el panel (0, 1, 2…)
  createdAt: string;          // ISO
  screens: RoomScreen[];      // ya vienen ordenados por position
}

/** Un televisor, como lo ve el panel. */
export interface RoomScreen {
  id: string;
  roomId: string;
  name: string;               // 1–60, único dentro de su sala
  position: number;           // orden dentro de la sala
  pin: string | null;         // "482": para dictarlo. null solo en televisores viejos migrados → botón "Crear PIN"
  linked: boolean;            // hay un aparato conectado con este televisor
  linkedAt: string | null;    // cuándo se conectó el aparato actual
  connected: boolean;         // el aparato tiene el canal en vivo abierto AHORA (en línea)
  lastConnectionAt: string | null;
  appVersion: string | null;  // versión de la app Turnos TV, si la mandó
  showAll: boolean;           // true = muestra TODO el negocio
  coverage: Coverage[];       // qué muestra si showAll = false ([] si showAll)
  presentation: Presentation | null; // su columna "Servicio"; null = la general de Ajustes → Cartelera
  layout: ScreenLayout;       // su diseño; NUNCA null (si no se tocó, el de fábrica)
  media: ScreenMedia;         // su contenido; NUNCA null
  createdAt: string;
}

/** Qué muestra de UN servicio (igual que la cobertura de los grupos de antes). */
export interface Coverage {
  serviceId: string;
  all: boolean;               // el servicio entero (presente y futuro); con true lo demás se ignora
  generalConsultation: boolean; // médicos del servicio SIN programa ni especialidad
  programIds: string[];       // programas de ESE servicio
  specialtyIds: string[];     // especialidades de ESE servicio
}

/** La columna "Servicio" de ese televisor. */
export interface Presentation {
  show?: 'program' | 'specialty' | 'programOrSpecialty';
  showByOffice?: Record<string /* officeId */, 'service' | 'program' | 'specialty' | 'programOrSpecialty'>;
}

/** Una sección de la pantalla, en cuadros de una cuadrícula de 12 × 12. */
export interface Region {
  visible: boolean;
  x: number;  // columna de la esquina superior izquierda, entero 0–11
  y: number;  // fila de la esquina superior izquierda, entero 0–11
  w: number;  // ancho en cuadros, entero 1–12 (x + w ≤ 12)
  h: number;  // alto en cuadros, entero 1–12 (y + h ≤ 12)
}
export interface ScreenLayout {
  queue: Region;   // "Turnos" — siempre visible
  video: Region;   // "Video"
  images: Region;  // "Imágenes"
}

/** Qué videos e imágenes de la galería (Ajustes → Galería, SPEC-26) muestra. */
export interface ScreenMedia {
  videoIds: string[] | null;  // null = TODOS los videos de la galería; [] = ninguno; lista = esos, en ese orden
  imageIds: string[] | null;  // igual con las imágenes
  slideSeconds: number;       // 3–120: segundos de cada imagen en el slide
  videoMuted: boolean;        // true = video sin sonido (recomendado: así se oye el llamado)
}

/** Lo que el televisor recibe en su foto (sección 8). */
export interface ScreenDisplay {
  id: string;
  name: string;
  roomName: string;
  floor: string | null;
  layout: ScreenLayout;
  media: {
    videos: MediaItem[];      // ya resueltos y en orden; solo los que siguen en la galería
    images: MediaItem[];
    slideSeconds: number;
    videoMuted: boolean;
  };
}
export interface MediaItem {
  id: string;
  url: string;
  posterUrl: string | null;   // video: su primer cuadro (JPG)
  width: number;
  height: number;
  duration: number | null;    // segundos (video)
  name: string;
}
```

Valores **de fábrica** (los que ves si nadie tocó el televisor):

```ts
export const DEFAULT_LAYOUT: ScreenLayout = {
  queue:  { visible: true,  x: 0, y: 0, w: 8, h: 12 }, // Turnos: 2/3 a la izquierda
  video:  { visible: true,  x: 8, y: 0, w: 4, h: 12 }, // Video: 1/3 a la derecha
  images: { visible: false, x: 8, y: 6, w: 4, h: 6 },  // Imágenes: escondida
};
export const DEFAULT_MEDIA: ScreenMedia = {
  videoIds: null, imageIds: null, slideSeconds: 8, videoMuted: true,
};
```

## 3. Rutas del panel (todas con el Bearer del personal y la sección `screens`)

### 3.1 `GET /rooms` → `{ rooms: Room[] }`

**Una sola llamada trae todo**: las salas en su orden, y dentro de cada una
sus televisores en su orden, con PIN, estado, qué muestran, diseño y
contenido. Es la fuente de la pantalla entera. Pide con
`Cache-Control: no-store` (el servidor ya lo pone) y no lo guardes en caché
mucho tiempo: `connected` cambia.

```json
{
  "rooms": [
    {
      "id": "8c1e…", "name": "Sala de espera Odontología", "floor": "Piso 1",
      "position": 0, "createdAt": "2026-12-10T21:00:00.000Z",
      "screens": [
        {
          "id": "3f2b…", "roomId": "8c1e…", "name": "TV entrada", "position": 0,
          "pin": "482", "linked": true, "linkedAt": "2026-12-10T21:05:00.000Z",
          "connected": true, "lastConnectionAt": "2026-12-10T21:05:02.000Z", "appVersion": "1.4.0",
          "showAll": false,
          "coverage": [{ "serviceId": "a1…", "all": true, "generalConsultation": false, "programIds": [], "specialtyIds": [] }],
          "presentation": null,
          "layout": { "queue": { "visible": true, "x": 0, "y": 0, "w": 8, "h": 12 }, "video": { "visible": true, "x": 8, "y": 0, "w": 4, "h": 12 }, "images": { "visible": false, "x": 8, "y": 6, "w": 4, "h": 6 } },
          "media": { "videoIds": null, "imageIds": null, "slideSeconds": 8, "videoMuted": true },
          "createdAt": "2026-12-10T21:01:00.000Z"
        }
      ]
    }
  ]
}
```

### 3.2 Salas

| Acción | Petición | Respuesta |
| --- | --- | --- |
| Crear | `POST /rooms` `{ name, floor? }` | 201 `{ room }` (va al final) |
| Editar | `PATCH /rooms/:id` `{ name?, floor? }` (al menos uno; `floor: null` o `""` = quitar el piso) | `{ room }` |
| Borrar | `DELETE /rooms/:id` | `{ ok: true }` |
| Reordenar | `PUT /rooms/order` `{ roomIds: string[] }` — **todas** las salas del negocio, cada una una vez, en el orden nuevo | `{ rooms: Room[] }` |

Errores 400 que verás (muéstralos tal cual):
- `Ya existe una sala llamada "X".`
- `Indica qué quieres cambiar de la sala.`
- `Esta sala tiene televisores. Bórralos o muévelos a otra sala primero.`
- `La lista de salas no coincide. Recarga la página.` → recarga `GET /rooms`.
- `Llegaste al máximo de 100 salas.`
- 404 `La sala indicada no existe.`

### 3.3 Crear un televisor en una sala

`POST /rooms/:roomId/screens`

```json
{ "name": "TV entrada", "showAll": true }
```
o, para que muestre solo una parte:
```json
{
  "name": "TV Odontología",
  "showAll": false,
  "coverage": [
    { "serviceId": "…", "all": true, "generalConsultation": false, "programIds": [] },
    { "serviceId": "…", "all": false, "generalConsultation": true, "programIds": ["…"], "specialtyIds": ["…"] }
  ],
  "presentation": null
}
```

→ 201 `{ "screen": RoomScreen, "pin": "482" }`. `showAll` por defecto es
`true`. El televisor va al final de la sala. **Al crearlo, abre enseguida un
diálogo grande con el PIN** y los pasos para conectar el aparato (sección
4.6).

Errores 400:
- `Ya hay un televisor llamado "X" en esta sala.`
- `Elige qué muestra este televisor: todo, o al menos un servicio.` (showAll false sin coverage)
- `Un servicio aparece dos veces en lo que muestra el televisor.`
- `Cada servicio del televisor tiene que mostrar algo: todo, algún programa, alguna especialidad o la consulta general.`
- `Uno de los servicios elegidos no existe. Recarga la página.`
- `Uno de los programas elegidos no existe o es de otro servicio. Recarga la página.` (igual con especialidades)
- `Llegaste al máximo de 300 televisores.`
- `No se encontró un PIN libre. Vuelve a intentarlo.`

### 3.4 Reordenar los televisores de una sala

`PUT /rooms/:roomId/screens/order` `{ "screenIds": [ … ] }` — **todos** los
de esa sala, cada uno una vez → `{ room }`. Si no coincide: 400 `La lista de
televisores no coincide. Recarga la página.`

### 3.5 Diseño o contenido para TODA la sala

`PUT /rooms/:roomId/display` con el mismo cuerpo de 3.9 → `{ room }` (todos
sus televisores quedan con ese diseño y/o contenido). Sala sin televisores →
400 `Esta sala no tiene televisores.`

### 3.6 Editar un televisor

`PATCH /screens/:id` con **uno o varios** de estos campos:

| Campo | Para qué |
| --- | --- |
| `name` | Renombrar (único en su sala) |
| `roomId` | **Moverlo a otra sala** (va al final de ella; su nombre tiene que estar libre allí) |
| `showAll` | `true` = muestra todo (la cobertura se borra). `false` exige `coverage` en la misma petición si antes mostraba todo |
| `coverage` | Lo que muestra; **reemplaza entera** la anterior |
| `presentation` | Su columna "Servicio"; `null` = la general de Ajustes |

→ `{ screen }`. Sin ningún campo: 400 `Indica qué quieres cambiar del
televisor.` Los demás errores, como en 3.3.

**"Copiar de otro televisor"** (botón del editor de "Qué muestra"): no hay
ruta especial. Toma `showAll`, `coverage` (y si quieres `presentation`) del
otro televisor que ya tienes en `GET /rooms` y mándalos en este PATCH.

### 3.7 PIN y aparato

| Acción | Petición | Respuesta |
| --- | --- | --- |
| PIN nuevo | `POST /screens/:id/pin` | 201 `{ screen, pin }` |
| Desconectar el aparato | `POST /screens/:id/unlink` | 201 `{ screen }` (`linked: false`) |
| Borrar el televisor | `DELETE /screens/:id` | `{ ok: true }` |

- **PIN nuevo:** el aparato que ya está conectado **sigue conectado**; el
  PIN viejo deja de servir. Úsalo si el PIN se filtró.
- **Desconectar:** el aparato vuelve a la pantalla del PIN al instante. El
  televisor y **su PIN se quedan**: con el mismo PIN se puede conectar otra
  vez (o conectar un aparato nuevo si se dañó el anterior).
- **Conectar otro aparato con el mismo PIN** (sin desconectar antes):
  **reemplaza** al anterior, que vuelve a la pantalla del PIN. Esto es normal
  y está bien: así se cambia un televisor dañado.
- **Borrar:** pide confirmación ("Se borra el televisor «X» y su aparato
  deja de mostrar la cartelera. No se puede deshacer."). El aparato vuelve a
  la pantalla del PIN.

### 3.8 Médicos que no salen en ningún televisor

`GET /screens/uncovered-doctors` → `{ applies: boolean, professionals: { id, name, serviceId }[] }`

- `applies: false` → no hay ningún televisor con aparato conectado: no
  muestres nada.
- `applies: true` y lista vacía → todos salen en algún televisor: no muestres nada.
- `applies: true` con médicos → muestra un aviso amarillo arriba de las
  salas: "Estos médicos no salen en ningún televisor: Ana Pérez
  (Consulta externa), …" con el nombre del servicio (de `GET /services`).

Pídelo al abrir la pestaña y cada vez que recargues `GET /rooms`.

### 3.9 Diseño y contenido de UN televisor (SPEC-31)

`PUT /screens/:id/display`

```json
{
  "layout": {
    "queue":  { "visible": true, "x": 0, "y": 0, "w": 12, "h": 8 },
    "video":  { "visible": true, "x": 0, "y": 8, "w": 6,  "h": 4 },
    "images": { "visible": true, "x": 6, "y": 8, "w": 6,  "h": 4 }
  },
  "media": { "videoIds": ["…"], "imageIds": null, "slideSeconds": 10, "videoMuted": true }
}
```

- Manda `layout`, `media` o los dos (al menos uno: si no, 400 `Indica el
  diseño, el contenido o los dos.`).
- `layout: null` y/o `media: null` = **volver a lo de fábrica**.
- Las **tres** secciones van siempre en `layout`, también las escondidas.
- Responde `{ screen }` con lo guardado.

Reglas (el servidor las comprueba; **compruébalas también en el navegador
antes de guardar**, para deshabilitar el botón y marcar en rojo la sección
con problema):

1. Enteros; `x`,`y` de 0 a 11; `w`,`h` ≥ 1; `x + w ≤ 12`; `y + h ≤ 12` →
   si no: `La sección "Video" se sale de la pantalla.`
2. Tamaño mínimo de una sección **visible**: Turnos **4 × 4**; Video e
   Imágenes **2 × 2** → `La sección "Video" es muy pequeña (mínimo 2 × 2 cuadros).`
3. Turnos **siempre visible** → `La sección "Turnos" no se puede esconder.`
4. Dos secciones **visibles** no se pueden montar → `Las secciones "Turnos"
   y "Video" se montan. Muévelas para que no se toquen.` Las escondidas no
   cuentan. **No** hace falta llenar toda la pantalla (lo que sobra muestra
   el fondo de la cartelera).
5. `videoIds`/`imageIds`: sin repetir (`Un video aparece dos veces.`) y de la
   galería del negocio y del tipo correcto (`Uno de los videos elegidos ya no
   está en la galería. Recarga la página.`).
6. `slideSeconds` entero de 3 a 120 (`El tiempo de cada imagen va de 3 a 120
   segundos.`); `videoMuted` booleano.

Para elegir videos e imágenes usa la galería que ya existe:
`GET /media?kind=video` y `GET /media?kind=image` → `{ items: Media[] }`
(SPEC-26; la más reciente primero). Si se borra algo de la galería, **el
servidor lo quita solo** de los televisores que lo tenían.

## 4. La pantalla "Televisores" (rediseño, bien interactivo)

### 4.1 Estructura general

```
┌ Ajustes ─ [Cartelera] [Sonido y voz] [Televisores] ────────────────────────────┐
│ Texto corto: "Crea tus salas y, dentro, sus televisores. Cada televisor tiene │
│ su PIN: escríbelo en el televisor con el código del negocio."                 │
│ [⚠ aviso de médicos sin televisor, si aplica (3.8)]                           │
│                                                     [+ Nueva sala]  [⟳]       │
│                                                                               │
│ ── Piso 1 ─────────────────────────────────────────────────────────────────── │
│ ┌ Sala de espera Odontología ·  3 televisores · 2 en línea      [✎] [⋯] ┐    │
│ │ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌ ─ ─ ─ ─ ─ ┐                  │    │
│ │ │▓▓▓▓▓▓│░░░│ │▓▓▓▓▓▓│░░░│ │▓▓▓▓▓▓▓▓▓▓│ │  + Nuevo   │                  │    │
│ │ │▓▓▓▓▓▓│░░░│ │▓▓▓▓▓▓│░░░│ │▓▓▓▓▓▓▓▓▓▓│ │ televisor  │                  │    │
│ │ └──────────┘ └──────────┘ └──────────┘ └ ─ ─ ─ ─ ─ ┘                  │    │
│ │  TV entrada   TV pasillo   TV caja                                     │    │
│ │  ● En línea   ○ Sin conexión  ◌ Sin aparato                             │    │
│ │  PIN •••  👁  PIN •••  👁   PIN •••  👁                                 │    │
│ │  Odontología  Todo          Consulta externa: PYM                     │    │
│ └───────────────────────────────────────────────────────────────────────┘    │
│ ┌ Sala PYM ... ┐                                                              │
│ ── Piso 2 ─────────────────────────────────────────────────────────────────── │
│ ...                                                                           │
│ ── Sin piso ──────────────────────────────────────────────────────────────── │
└───────────────────────────────────────────────────────────────────────────────┘
```

- **Agrupa por piso**: un encabezado por cada valor distinto de `floor`, en
  el orden en que aparece la primera sala de ese piso (las salas ya vienen
  ordenadas por `position`). Las de `floor: null` van al final bajo "Sin
  piso". Si **ninguna** sala tiene piso, no muestres encabezados.
- Cada **sala es una tarjeta** con: nombre, piso (chip), "N televisores · M
  en línea", botón editar (nombre y piso) y menú ⋯ con "Aplicar diseño a
  toda la sala" (4.7) y "Borrar sala" (deshabilitado con tooltip si tiene
  televisores: "Primero borra o mueve sus televisores").
- **Estado vacío** (sin salas): ilustración + "Todavía no tienes salas.
  Crea la primera, por ejemplo «Sala de espera» o «Piso 1 — Odontología»."
  y botón **Crear sala**.
- Sala sin televisores: dentro, solo la tarjeta punteada "+ Nuevo televisor".

### 4.2 Cada televisor se dibuja como un televisor

Un componente `TvCard` con forma de **pantalla de TV** (marco oscuro
redondeado, relación **16:9**, una patita/base abajo) de ~220 px de ancho.

- **Dentro de la pantalla**: una **miniatura de su diseño**. Dibuja una
  cuadrícula de 12 × 12 a escala y pinta cada sección **visible** con su
  color y su ícono: Turnos (azul, ícono de lista/megáfono), Video (morado,
  ícono ▶), Imágenes (verde, ícono 🖼). Encima, un encabezado finito gris
  (representa el encabezado fijo con logo y reloj). Usa CSS grid:
  `grid-template-columns: repeat(12, 1fr); grid-template-rows: repeat(12, 1fr);`
  y en cada sección `grid-column: ${x+1} / span ${w}; grid-row: ${y+1} / span ${h};`.
- **El nombre del televisor** en grande, centrado sobre la miniatura
  (con fondo semitransparente para que se lea) — así "se ve un televisor con
  su nombre adentro".
- **Debajo** del televisor:
  - Estado: `● En línea` (verde) si `connected`; `○ Sin conexión` (gris) si
    `linked && !connected`, con "visto hace X min" de `lastConnectionAt`;
    `◌ Sin aparato` (ámbar) si `!linked` → "Conéctalo con el PIN".
  - **PIN**: `•••` con un ojo 👁 para mostrarlo/ocultarlo y un botón de
    copiar. Si `pin === null` (televisor viejo migrado): botón "Crear PIN"
    (`POST /screens/:id/pin`).
  - **Qué muestra, en palabras**: "Todo" si `showAll`; si no, por servicio:
    "Odontología" (si `all`), o "Consulta externa: PYM, HTA y consulta
    general". Usa los nombres de `GET /services`, `GET /programs`,
    `GET /specialties`. Si es largo, recórtalo con "…" y tooltip completo.
- **Clic en el televisor** → abre el **editor del televisor** (4.4).
- **Arrastrar**: los televisores se pueden arrastrar para **reordenarlos
  dentro de la sala** (`PUT /rooms/:id/screens/order` con todos los de la
  sala) y **soltarlos en otra sala** para moverlos (`PATCH /screens/:id
  { roomId }`). Usa `@dnd-kit/core` + `@dnd-kit/sortable` (o lo que ya use
  el proyecto). Actualiza la pantalla de forma optimista y, si el servidor
  responde error, muestra el mensaje y recarga `GET /rooms`. Si al mover a
  otra sala el nombre está ocupado (400 `Ya hay un televisor llamado…`),
  pide un nombre nuevo en un diálogo y reintenta con `{ roomId, name }`.
- Las **salas** también se arrastran (por un asa ⠿ en su encabezado) para
  reordenarlas: `PUT /rooms/order` con **todas** las salas.

### 4.3 Crear sala / editar sala

Diálogo con: **Nombre** (obligatorio, máx. 60) y **Piso** (opcional, máx.
40; un `<input>` con `datalist` de los pisos que ya existen, para que no
escriban "Piso 1" y "piso 1"). Guardar → `POST /rooms` o `PATCH /rooms/:id`.
Al crear, la sala nueva aparece al final y se hace scroll hasta ella.

### 4.4 Editor del televisor (panel lateral o diálogo grande)

Se abre al hacer clic en un televisor. Arriba, el televisor dibujado en
grande (el mismo `TvCard`, ~420 px) con su estado y PIN. Debajo, **pestañas**:

1. **General** — Nombre; Sala (un `<select>` con las salas, agrupadas por
   piso: cambiarla = moverlo, `PATCH { roomId }`).
2. **Qué muestra** — Un interruptor de dos opciones grandes:
   - **"Todo el negocio"** (`showAll: true`).
   - **"Solo lo que elija"** (`showAll: false`) → aparece el **editor de
     cobertura**: lista de servicios del negocio con casilla; al marcar un
     servicio se despliega: "☐ Todo el servicio" (si se marca, apaga y
     deshabilita lo demás de ese servicio), sus **programas** (solo los de
     ese servicio, `GET /programs` filtrando por `serviceId`), sus
     **especialidades** (igual) y "☐ Consulta general (médicos sin programa
     ni especialidad)". Un servicio marcado sin nada elegido se marca en
     rojo: "Elige qué mostrar de este servicio".
   - Botón **"Copiar de otro televisor…"**: abre una lista de los demás
     televisores (agrupados por sala) y copia su `showAll`/`coverage` al
     formulario (sin guardar todavía).
   - Guardar → `PATCH /screens/:id { showAll, coverage }`.
3. **Columna Servicio** — Igual que el editor de "presentación" de los
   grupos de antes (si ya lo tienes, reutilízalo): "Usar la de Ajustes"
   (`presentation: null`) o elegir qué mostrar en la columna Servicio
   (programa / especialidad / programa o especialidad) y excepciones por
   consultorio. Guardar → `PATCH /screens/:id { presentation }`.
4. **Diseño** — El editor visual de la sección 5.
5. **Contenido** — El selector de videos e imágenes de la sección 6.
6. **PIN y aparato** — El PIN grande (con ojo y copiar), los pasos para
   conectar (4.6), y botones: **"Cambiar PIN"** (confirmación: "El aparato
   conectado sigue funcionando; el PIN anterior deja de servir"),
   **"Desconectar aparato"** (solo si `linked`; confirmación: "El televisor
   volverá a la pantalla del PIN. Podrás conectarlo otra vez con el mismo
   PIN"), y **"Borrar televisor"** (rojo, confirmación de 3.7).
   Muestra también "Conectado desde: <linkedAt>", "Última conexión: …",
   "App: <appVersion>".

Cada pestaña guarda por separado y muestra "Guardado" al terminar. Si hay
cambios sin guardar y se cierra el editor, pregunta "¿Descartar cambios?".

### 4.5 Crear televisor

Tarjeta punteada **"+ Nuevo televisor"** al final de cada sala → diálogo con
**Nombre** (sugiere "Televisor N" con el siguiente número libre de la sala)
y "Qué muestra" (las dos opciones de 4.4, por defecto "Todo el negocio").
Guardar → `POST /rooms/:id/screens`. Al responder: abre el **diálogo del
PIN** (4.6).

### 4.6 Diálogo del PIN (al crear y en la pestaña "PIN y aparato")

El PIN en dígitos **enormes** (como para leerlo de lejos), y:

1. Abre la app **Turnos TV** en el televisor (o el navegador en `/tv`).
2. Escribe el código del negocio: **`<código del negocio>`** (lo tienes en
   la sesión del usuario).
3. Escribe este PIN: **`482`**.
4. Listo: el televisor muestra "<nombre del TV> — <sala>" y queda conectado.

Si el televisor ya tiene un aparato conectado, añade: "Si escribes este PIN
en otro aparato, reemplazará al que está conectado ahora."

### 4.7 Aplicar a toda la sala

Desde el menú ⋯ de la sala, o desde la pestaña **Diseño/Contenido** del
editor con el botón **"Aplicar a toda la sala"**: confirmación ("Los N
televisores de «Sala» quedarán con este diseño") → `PUT /rooms/:id/display`
con `{ layout }` (o `{ media }`, o los dos).

## 5. Editor visual del diseño (pestaña "Diseño")

Es la parte más importante de la interactividad. Objetivo: **arrastrar y
cambiar el tamaño** de las tres secciones sobre una pantalla de TV, y verlo
tal como quedará.

**Librería recomendada:** `react-grid-layout` (`npm i react-grid-layout`,
y sus CSS `react-grid-layout/css/styles.css` y `react-resizable/css/styles.css`).

```tsx
// Conversión 1:1 entre el layout del servidor y el de react-grid-layout.
const KEYS = ['queue', 'video', 'images'] as const;
const MIN = { queue: 4, video: 2, images: 2 };
const toRgl = (l: ScreenLayout) =>
  KEYS.filter((k) => l[k].visible).map((k) => ({
    i: k, x: l[k].x, y: l[k].y, w: l[k].w, h: l[k].h,
    minW: MIN[k], minH: MIN[k], maxW: 12, maxH: 12,
  }));
const fromRgl = (items: { i: string; x: number; y: number; w: number; h: number }[], prev: ScreenLayout): ScreenLayout => {
  const next = structuredClone(prev);
  for (const it of items) next[it.i as keyof ScreenLayout] = { visible: true, x: it.x, y: it.y, w: it.w, h: it.h };
  return next;
};

<GridLayout
  className="tv-canvas"
  layout={toRgl(layout)}
  cols={12}
  maxRows={12}
  rowHeight={canvasHeight / 12 - margin}   // calcula para que 12 filas llenen el alto 16:9 de la pantalla
  width={canvasWidth}
  margin={[4, 4]}
  compactType={null}        // ¡importante! sin compactar: cada sección se queda donde la sueltes
  preventCollision={true}   // no deja montar una sobre otra
  isBounded={true}          // no deja sacarla de la pantalla
  resizeHandles={['se', 'e', 's', 'w', 'n']}
  onLayoutChange={(items) => setLayout(fromRgl(items, layout))}
>
  {/* un <div key="queue">, <div key="video">, <div key="images"> por cada sección visible */}
</GridLayout>
```

- **El lienzo** tiene forma de TV 16:9 (marco oscuro), con un **encabezado
  fijo** dibujado arriba (logo, nombre del negocio y reloj de ejemplo, NO
  editable, fuera de la cuadrícula) y la cuadrícula de 12 × 12 debajo
  ocupando el resto. Muestra las líneas de la cuadrícula suaves mientras se
  arrastra.
- **Cada sección** se pinta con su color, su ícono y su nombre grande
  ("Turnos", "Video", "Imágenes") y, en pequeño, su tamaño ("8 × 12"). Para
  que se entienda, dentro pon una **vista previa** de lo que mostrará:
  Turnos → 3 filas de turnos de ejemplo; Video → el `posterUrl` del primer
  video elegido (o un ▶ si no hay); Imágenes → la primera imagen elegida.
- **Barra lateral** del editor, con una fila por sección:
  - Interruptor **Visible** (Turnos sin interruptor: "Siempre visible").
    Al **activar** una sección escondida, colócala en el primer hueco libre
    donde quepa con su tamaño mínimo (recorre y de 0 a 11 y x de 0 a 11,
    probando primero su tamaño guardado y si no el mínimo); si no hay hueco,
    muestra "No hay espacio libre: achica otra sección primero" y no la
    actives. Al **esconderla**, conserva sus `x,y,w,h` en el estado para
    mandarlos igual (el servidor exige las tres secciones).
  - Campos numéricos X, Y, Ancho, Alto (para ajuste fino), sincronizados con
    el lienzo.
- **Plantillas rápidas** (botones con miniatura) que solo cambian el estado,
  sin guardar:
  - "De fábrica": `DEFAULT_LAYOUT`.
  - "Solo turnos": queue `0,0,12,12`; video e images escondidas.
  - "Turnos + video abajo": queue `0,0,12,8`; video `0,8,12,4`; images escondida.
  - "Turnos + video + imágenes": queue `0,0,8,12`; video `8,0,4,6`; images `8,6,4,6`.
  - "Mitad y mitad": queue `0,0,6,12`; video `6,0,6,12`; images escondida.
- **Validación en vivo** con las reglas 1–4 de 3.9 (copia la lógica): si
  algo está mal, marca la sección en rojo, muestra el mensaje y deshabilita
  **Guardar**.
- Botones: **Guardar** (`PUT /screens/:id/display { layout }`),
  **Deshacer cambios** (vuelve a lo que vino del servidor), **Volver a lo de
  fábrica** (`{ layout: null }`, con confirmación) y **Aplicar a toda la
  sala** (4.7).
- En pantallas de celular, el lienzo se ve pero no se arrastra: muestra
  solo los campos numéricos y las plantillas.

## 6. Selector de contenido (pestaña "Contenido")

Dos bloques, **Videos** e **Imágenes**, iguales:

- Opción A: **"Todos los de la galería"** (`videoIds: null`): muestra las
  miniaturas de toda la galería, en gris claro, con la nota "Si subes uno
  nuevo, saldrá aquí también".
- Opción B: **"Elegir cuáles"**: la galería en cuadrícula con casillas; los
  elegidos aparecen en una **lista ordenable** (arrastrar para cambiar el
  orden, con número 1, 2, 3…). Ninguno elegido = `[]` → "Esta sección no
  tendrá nada que mostrar; se verá el logo."
- Si la galería está vacía: "Aún no hay videos en la galería" con enlace a
  **Ajustes → Galería** (la pantalla de SPEC-26).
- Imágenes: control **"Cada imagen dura"** (deslizador o número, 3–120 s,
  por defecto 8).
- Videos: interruptor **"Video sin sonido"** (por defecto activado) con la
  ayuda "Recomendado: así se oye bien el llamado de turnos."
- Si la sección correspondiente está **escondida** en el diseño, muestra un
  aviso: "La sección Video está escondida en el diseño: actívala en la
  pestaña Diseño para que se vea."
- Guardar → `PUT /screens/:id/display { media }`. También "Aplicar a toda
  la sala" y "Volver a lo de fábrica" (`{ media: null }`).

## 7. Tiempo real en el panel

El panel ya escucha `GET /realtime/stream` (SPEC-18). Hay un **aviso nuevo**:

```json
{ "type": "screen.changed", "screenIds": ["3f2b…", "…"] }
```

Llega cuando cambia algo de esos televisores (los cambió otro
administrador, se conectó o desconectó un aparato, cambió la galería). En la
pestaña Televisores: **vuelve a pedir `GET /rooms`** (con un retardo de
~500 ms para juntar varios avisos seguidos). Si el editor del televisor está
abierto con cambios sin guardar, no le pises el formulario: muestra "Este
televisor cambió en otro lugar. [Recargar]".

Además, **refresca `GET /rooms` cada 30 s** mientras la pestaña está a la
vista, para el punto verde de "En línea" (conectarse por el canal no avisa).

## 8. La pantalla del televisor (`/tv` y la app Turnos TV)

### 8.1 Vincular

La pantalla del PIN **no cambia** (código del negocio + PIN de 3 dígitos,
`POST /screens/link`), salvo la respuesta:

```json
{ "token": "3f2b….<secreto>", "screenId": "3f2b…", "name": "TV entrada", "roomName": "Sala de espera Odontología", "floor": "Piso 1" }
```

Guarda el `token` como hasta ahora. Muestra 3 segundos: "Conectado como
**TV entrada** — Sala de espera Odontología (Piso 1)". Quita todo uso de
`groupName`. Si el PIN es incorrecto, el mismo 401 de siempre; el bloqueo
por intentos (429 con `Retry-After`), igual.

### 8.2 La foto: `GET /screens/board`

Igual que antes (`slots`, `settings`, `now`…), ya **filtrada** para este
televisor, y con un campo nuevo **`screen: ScreenDisplay`** (tipo en la
sección 2). Ejemplo:

```json
"screen": {
  "id": "3f2b…", "name": "TV entrada", "roomName": "Sala de espera Odontología", "floor": "Piso 1",
  "layout": { "queue": { "visible": true, "x": 0, "y": 0, "w": 8, "h": 12 }, "video": { "visible": true, "x": 8, "y": 0, "w": 4, "h": 12 }, "images": { "visible": false, "x": 8, "y": 6, "w": 4, "h": 6 } },
  "media": {
    "videos": [{ "id": "…", "url": "https://res.cloudinary.com/…/video.mp4", "posterUrl": "https://…jpg", "width": 1920, "height": 1080, "duration": 42.5, "name": "promo.mp4" }],
    "images": [],
    "slideSeconds": 8,
    "videoMuted": true
  }
}
```

### 8.3 Cómo se pinta la pantalla

```
┌──────────── encabezado fijo (logo · nombre del negocio · Turnetix · reloj) ────────────┐
├────────────────────────────────────────────────────────────────────────────────────────┤
│  área de 12 × 12 (CSS grid) con las secciones VISIBLES de screen.layout                │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

- El **encabezado se queda igual que hoy** (logo, nombre del negocio, marca y
  reloj).
- Debajo, un contenedor que ocupa **todo el alto restante**:
  ```css
  .tv-area { display: grid; grid-template-columns: repeat(12, 1fr); grid-template-rows: repeat(12, 1fr); gap: 16px; height: 100%; }
  ```
  y cada sección visible:
  ```tsx
  style={{ gridColumn: `${r.x + 1} / span ${r.w}`, gridRow: `${r.y + 1} / span ${r.h}` }}
  ```
  Las escondidas **no se pintan**. Los huecos libres dejan ver el fondo de
  la cartelera (`settings.background`, como hoy).
- **Turnos** (`queue`): el panel "Turnos en atención" que ya existe, tal
  cual, pero adaptado a su caja: debe verse bien desde 4 × 4 (letra más
  pequeña, menos filas visibles) hasta 12 × 12. Usa `container queries` o
  mide la caja para escalar el texto.
- **Video** (`video`): reproduce `media.videos` **uno tras otro, en
  bucle** (al terminar uno, el siguiente; al final, vuelve al primero).
  `<video autoplay playsinline muted={media.videoMuted} poster={posterUrl}>`
  con `object-fit: cover` y bordes redondeados como el panel de hoy. Si
  `videoMuted` es `false`, intenta reproducir con sonido; si el navegador lo
  bloquea (la promesa de `play()` falla), sigue **sin sonido**. **Baja el
  volumen del video al 20 % mientras suena un llamado** (voz/timbre) y
  súbelo después. Si un video falla al cargar, pasa al siguiente. Si
  `videos` está vacío: muestra el **logo del negocio** centrado sobre un
  fondo suave (o el panel "Contenido institucional" de hoy, sin video).
- **Imágenes** (`images`): un **slide** que muestra cada imagen
  `slideSeconds` segundos con un fundido suave entre una y otra
  (`object-fit: cover`). Precarga la siguiente. Una sola imagen = fija.
  Vacío: el logo, como en Video.
- **No reinicies** el video ni el slide si la foto nueva trae la misma lista
  (compara los ids): así un llamado no corta el video.

### 8.4 Avisos del canal del televisor (`GET /screens/stream`)

- **`screen.changed`** (nuevo) — solo le llega si cambió **algo suyo**
  (diseño, contenido, qué muestra, nombre, sala, galería). **Vuelve a pedir
  `GET /screens/board`** y repinta el diseño. No hace falta mirar
  `screenIds` (el servidor ya filtra), pero si lo haces, contiene su id.
- **`screen.unlinked`** — como antes: borra el token y vuelve a la pantalla
  del PIN. Ahora llega también si **borraron** el televisor o si **otro
  aparato** se conectó con su PIN.
- 401 con `code: "screen_unlinked"` en cualquier petición → igual: pantalla
  del PIN.
- Los demás (`ticket.called`, `office.freed`, `board.changed`,
  `settings.changed`, `brand.changed`, `voice.test`…) **sin cambios**.

## 9. Datos que ya existían

Los grupos que había se convirtieron en **salas** con el mismo nombre, y sus
televisores quedaron dentro mostrando lo mismo que el grupo. Los televisores
que no tenían grupo quedaron en una sala **"General"** mostrando todo. Esos
televisores viejos **siguen conectados** pero **no tienen PIN** (`pin:
null`): en su tarjeta muestra "Crear PIN" (`POST /screens/:id/pin`).

## 10. Checklist de componentes sugeridos

- `TelevisoresPage` (la pestaña): carga `GET /rooms`, `GET /screens/uncovered-doctors`, `GET /services`, `/programs`, `/specialties`, `/offices`; escucha `screen.changed`; refresco cada 30 s.
- `FloorSection` → `RoomCard` → `TvCard` (+ `TvMiniLayout`) y `AddTvCard`.
- `RoomDialog` (crear/editar), `CreateTvDialog`, `PinDialog`.
- `TvEditor` con pestañas: `GeneralTab`, `CoverageEditor` (+ `CopyFromTvDialog`), `PresentationEditor`, `LayoutEditor` (react-grid-layout), `MediaPicker`, `PinAndDeviceTab`.
- `useRooms()` (datos + mutaciones con actualización optimista y recarga al error).
- Helpers puros con pruebas: `validateLayout(layout)` (reglas 1–4, mismos textos), `findFreeSpot(layout, key)`, `coverageInWords(coverage, catálogos)`, `groupByFloor(rooms)`.
- En `/tv`: `TvScreen` → `TvHeader` + `TvArea` (grid) → `QueueRegion`, `VideoRegion` (playlist), `ImagesRegion` (slide).

## 11. Prueba final (hazla por el túnel, de punta a punta)

1. Entra como `admin.prueba`. En Televisores ves las salas "consulta
   externa" y "entrega resultado" (vienen de los grupos). Crea la sala
   "Sala de espera" con piso "Piso 1" y otra "Laboratorio" con "Piso 2":
   aparecen agrupadas por piso.
2. Crea en "Sala de espera" el televisor "TV entrada" mostrando todo: sale
   el diálogo con el PIN. Crea "TV pasillo" con "Solo lo que elija" →
   un servicio entero.
3. Abre `/tv` en otra ventana, escribe `prueba` y el PIN de "TV entrada":
   dice "Conectado como TV entrada — Sala de espera (Piso 1)". En el panel
   su tarjeta pasa a **En línea** (en ≤ 30 s).
4. En el editor de "TV entrada" → Diseño: elige la plantilla "Turnos +
   video + imágenes", guarda. La ventana `/tv` cambia **sola** en 1–2 s.
5. Arrastra la sección Video para que se monte sobre Turnos: no te deja (o
   sale en rojo y Guardar se deshabilita).
6. Contenido: elige un video y dos imágenes (sube algo en Galería si no hay),
   slide de 5 s, guarda: el TV reproduce ese video y rota las imágenes cada
   5 s.
7. Llama un turno desde un consultorio (o `npm run simular:llamados` del
   backend): sale en la sección Turnos, suena la voz y el video baja el
   volumen mientras habla.
8. Cambia "TV entrada" a "Solo lo que elija" con un servicio que **no** es
   el del turno: el llamado siguiente ya **no** sale en ese TV.
9. Arrastra "TV pasillo" a "Laboratorio": se mueve. Reordena las salas
   arrastrándolas: al recargar, se conserva el orden.
10. "Cambiar PIN" en "TV entrada": el TV sigue funcionando; el PIN viejo ya
    no conecta en otra ventana; el nuevo sí, y la primera ventana vuelve a
    la pantalla del PIN (fue reemplazada).
11. "Desconectar aparato": la ventana `/tv` vuelve al PIN; con el mismo PIN
    se conecta otra vez.
12. "Borrar televisor": confirmación, desaparece y su ventana vuelve al PIN.
    Intenta borrar una sala con televisores: el mensaje del servidor lo
    impide.
13. Ninguna llamada a `/screen-groups`, `GET /screens` ni `POST /screens/pin`
    en la pestaña Network del navegador.

## 12. Orden de trabajo recomendado

1. Tipos y cliente de API (sección 2 y 3) + borrar lo viejo (sección 0).
2. `/tv`: respuesta nueva de link, `screen` en la foto, grid 12 × 12 con
   Turnos/Video/Imágenes, `screen.changed` (sección 8). Pruébalo con el
   diseño de fábrica: debe verse **igual que hoy**.
3. Pestaña Televisores: salas por piso, `TvCard` con miniatura, crear sala y
   televisor, diálogo del PIN, estados (sección 4.1–4.6).
4. Editor del televisor: General, Qué muestra, Columna Servicio, PIN y
   aparato.
5. Editor visual del diseño y selector de contenido (secciones 5 y 6), y
   "Aplicar a toda la sala".
6. Arrastrar y soltar (salas y televisores), tiempo real y refresco (4.2, 7).
7. La prueba final (sección 11) y cuéntale al dueño qué salió.
