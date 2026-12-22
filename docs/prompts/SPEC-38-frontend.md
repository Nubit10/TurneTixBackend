# Prompt para el frontend — SPEC-38: el televisor muestra consultorios y tiene varios aparatos

> **Estado del backend:** SPEC-38 está **implementada y verificada**. Se prueba
> por el túnel (`docs/NGROK.md`; cabecera `ngrok-skip-browser-warning: 1`).
> Spec: `docs/specs/SPEC-38-televisor-por-consultorios-y-varios-aparatos.md`.

Este prompt **cambia** lo de SPEC-30/31 y SPEC-37 en dos puntos: **qué muestra**
cada televisor y la **vinculación**. Lo demás (diseño, videos e imágenes,
columna Servicio, solo publicidad, puestos de admisión) sigue igual.

## 0. Qué cambia, en dos frases

1. Un televisor ya no se configura por servicio, programa y especialidad:
   muestra **los consultorios de su sala** (de fábrica), **los consultorios
   que se elijan** o **todo el negocio**. Cada consultorio puede estar en
   una sala.
2. Un televisor del sistema es una configuración que se puede ver en **hasta
   3 aparatos físicos a la vez** (p. ej. dos pantallas en la misma sala).
   Vincular **agrega** un aparato; ya no reemplaza al anterior.

## 1. Lo que se quita

- `showAll`, `coverage` (con `serviceId`, `all`, `generalConsultation`,
  `programIds`, `specialtyIds`): mandarlos es **400**.
- `linked`, `linkedAt`, `connected`, `lastConnectionAt`, `appVersion` del
  televisor: ahora son de cada aparato.
- `GET /screens/uncovered-doctors` → ahora `GET /screens/uncovered-offices`.
- La pantalla de casillas "Admisiones / Caja / Consulta externa · Programas ·
  Especialidades" de "Qué muestra".

## 2. Tipos nuevos

```ts
type ScreenShow = 'room' | 'offices' | 'all';

interface ScreenDevice {
  id: string;
  name: string;                 // "Pared norte" o "Aparato 2"
  voice: boolean;               // si dice el llamado en voz alta
  linkedAt: string;
  connected: boolean;           // canal abierto ahora
  lastConnectionAt: string | null;
  appVersion: string | null;
  agent: string | null;         // User-Agent visto al vincular
  ip: string | null;
}

interface RoomScreen {          // en GET /rooms (rooms[].screens) y respuestas del panel
  id: string; roomId: string; name: string; position: number; pin: string | null;
  show: ScreenShow;
  officeIds: string[];          // solo con show = 'offices'
  devices: ScreenDevice[];      // del más viejo al más nuevo, máx. 3
  connectedDevices: number;
  presentation: Presentation | null;   // columna Servicio, igual que antes
  layout: ScreenLayout; media: StoredMedia; adsOnly: boolean; createdAt: string;
}

interface RoomOffice {          // GET /rooms → rooms[].offices (sin los puestos de admisión)
  id: string; name: string; number: number | null;
  serviceId: string | null; serviceName: string | null; isActive: boolean;
}
```

`GET /offices` y `GET /offices/:id` devuelven además `roomId: string | null`.

## 3. Rutas

| Verbo | Ruta | Cuerpo | Respuesta |
| --- | --- | --- | --- |
| PUT | `/api/rooms/:id/offices` | `{ officeIds: string[] }` — **todos** los de la sala | `{ room }`. Los que estaban y no vienen quedan sin sala. Uno de otra sala **se mueve** aquí. Un puesto de admisión → 400 |
| PATCH | `/api/offices/:id` | `{ roomId: string \| null }` (además de lo de siempre) | El consultorio. Para un puesto de admisión → 400 |
| POST | `/api/rooms/:id/screens` | `{ name, show?, officeIds?, presentation? }` | `{ screen, pin }` |
| PATCH | `/api/screens/:id` | `{ name?, roomId?, show?, officeIds?, presentation? }` | `{ screen }` |
| POST | `/api/rooms/:id/screens/pair` | `{ name, code, deviceName?, show?, officeIds?, presentation? }` | `{ screen, device }` |
| POST | `/api/screens/:id/pair` | `{ code, name? }` — **agrega** un aparato | 200 `{ screen, device }` |
| PATCH | `/api/screen-devices/:id` | `{ name?, voice? }` | `{ device, screen }` |
| DELETE | `/api/screen-devices/:id` | — | 204 (solo ese aparato) |
| POST | `/api/screens/:id/unlink` | — | `{ screen }` — desvincula **todos** |
| GET | `/api/screens/uncovered-offices` | — | `{ applies, offices: [{ id, name, number, serviceName, roomId, doctorToday }] }` |

Reglas de `show` / `officeIds`:

- `officeIds` solo con `show: 'offices'` y **al menos uno**; con otra opción → 400.
- Pasar a `'offices'` sin `officeIds` desde otra opción → 400 "Elige al menos
  un consultorio…". Si ya estaba en `'offices'`, no mandarlos conserva los
  elegidos (p. ej. al cambiar solo el nombre).

Errores de aparatos (400, con `message`): "Este televisor ya tiene 3
aparatos…" (el código **no** se gasta: puede usarse después), "Este
televisor ya tiene un aparato llamado …". Aparato que ya no existe → 404.

## 4. Pantallas

### Salas → cada sala: "Consultorios de esta sala"

- Lista de `room.offices` (número, nombre, servicio; inactivos en gris).
- "Agregar consultorios": selector con buscador, agrupado por servicio, de
  `GET /offices?all=true` **sin** los puestos de admisión (los que tienen
  `roomId` y son de Admisiones: excluye los `room.desks` de todas las salas).
  Si uno ya está en otra sala, muéstralo con su sala al lado ("En ADM-B") y
  al elegirlo, avisa "Se moverá a esta sala".
- Guardar = `PUT /rooms/:id/offices` con la lista completa.
- En la ficha del consultorio: campo "Sala" (select con "Sin sala") →
  `PATCH /offices/:id { roomId }`.

### Televisor → "Qué muestra"

Tres tarjetas (reemplazan "Todo el negocio / Solo lo que elija"):

1. **Los consultorios de su sala** (`room`, de fábrica): debajo, en gris, la
   lista de `room.offices` de la sala del TV y un enlace "Cambiar los
   consultorios de la sala". Si la sala no tiene ninguno: aviso ámbar "Esta
   sala aún no tiene consultorios: el televisor no mostrará turnos".
2. **Elegir consultorios** (`offices`): lista con checkbox agrupada por
   servicio, buscador, "marcar todos del servicio"; al lado de cada uno, su
   sala y el médico de hoy si lo tienes (pista).
3. **Todo el negocio** (`all`).

"Copiar de otro televisor" copia `show` y `officeIds`. La columna Servicio
(programa / especialidad en la cartelera) sigue igual, en su sección.

### Televisor → "Vinculación" pasa a "Aparatos (N/3)"

- Una fila por aparato: nombre (editable, `PATCH /screen-devices/:id`),
  punto verde "Conectado" o "Visto hace X" (`lastConnectionAt`), versión,
  equipo (`agent`) e IP, interruptor **Con voz** y botón **Desvincular**
  (`DELETE /screen-devices/:id`, con confirmación).
- **+ Agregar aparato**: campo de 6 dígitos (el código que muestra la
  pantalla) y nombre opcional → `POST /screens/:id/pair`. Deshabilitado con
  3 aparatos ("Máximo 3 aparatos por televisor").
- En "Más": **Desvincular todos** (`POST /screens/:id/unlink`).
- Ayuda junto a "Con voz": "Si hay dos pantallas en la misma sala, deja la
  voz en una sola para que no se oiga doble".
- La tarjeta del televisor en la lista de salas: "2 aparatos · 1 conectado"
  (`devices.length`, `connectedDevices`).

### Aviso del panel

"Consultorios que no salen en ningún televisor" con `uncovered-offices`
(solo si `applies`): número, nombre, servicio, médico de hoy y enlace a la
sala para agregarlo.

## 5. La app del televisor

- `GET /screens/pairing/:id` con `status: 'linked'` trae además
  `device: { id, name }`. `POST /screens/link` (PIN, transición) trae
  `device` también.
- `GET /screens/board` → `screen.device: { id, name, voice }`. Puede mostrar
  el nombre del aparato en la pantalla de ajustes.
- Aparato con `voice: false`: los `ticket.called` le llegan **sin** `voice`,
  no le llega `voice.test` y `GET /screens/voice/:id` le da 404. Si cambian
  la voz desde el panel, su canal se cierra y reconecta solo (ya lo hace).
- Si desvinculan **ese** aparato le llega `screen.unlinked` (como hoy) y
  vuelve a mostrar el código. Los otros aparatos del mismo televisor siguen.

## 6. Prueba final (por el túnel)

1. En Salas, a una sala ponle 2 consultorios. Crea un televisor ahí: queda
   en "Los consultorios de su sala" y lista esos 2.
2. Vincula 2 aparatos (dos navegadores con la app del TV): los dos muestran
   lo mismo; en el panel "2 aparatos · 2 conectados".
3. Agrega un 3.er consultorio a la sala: aparece en los dos aparatos sin
   recargar.
4. Apaga "Con voz" en uno y usa "Probar en los TV": suena solo en el otro.
5. Desvincula uno: ese vuelve al código; el otro sigue.
6. Cambia a "Elegir consultorios" con uno solo y luego a "Todo el negocio".
7. Intenta un 4.º aparato: el panel no deja (o muestra el 400).
