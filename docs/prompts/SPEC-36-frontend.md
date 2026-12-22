# Prompt para el frontend — SPEC-36: Admisiones (admisionista y portero)

> Copia todo lo que sigue y entrégaselo al Claude del frontend.

---

Vas a implementar **Admisiones** en el frontend de DigiTurno. La API ya está
lista y probada. **La prioridad del dueño es la facilidad de uso y la mejor
experiencia posible**: estas pantallas las usan porteros y admisionistas con
gente esperando delante, muchas veces en una tablet. Cada decisión de diseño
debe hacerles el trabajo más rápido y con menos errores.

## Qué es

En la institución llega gente **sin cita** (a reclamar resultados, a hacer un
trámite o un procedimiento). Esa gente no está en el sistema de la
institución, así que:

1. El **portero** (o la admisionista, si el negocio lo permite) la registra
   con **solo nombre y apellido** y elige la **sala** a la que va.
2. La **admisionista**, sentada en un **puesto** de esa sala, la llama.
3. El **televisor de la sala** muestra el **nombre** en grande y la voz dice
   "Juan Pérez, admisiones, puesto 3".

## Cambios que rompen

- **El rol `OPERATOR` ya no existe.** Ahora los roles de un negocio son
  `ADMIN`, `ADMISSIONS` (Admisionista) y `PORTER` (Portero). Todas las cuentas
  que eran Operador ya son Admisionista, con las mismas secciones. Busca
  `OPERATOR` / "Operador" en el frontend y cámbialo. Mandar `role: 'OPERATOR'`
  da 400.
- `GET /auth/sections` trae tres entradas nuevas: `admission-register`
  ("Registrar persona"), `admissions` ("Admisiones") y la llave
  `action:admissions-free-order` ("Llamar en cualquier orden").
- El servicio **Admisiones** (prefijo `ADM`) lo crea el sistema solo. **No
  aparece en Ventanilla** (`/walk-in-tickets/services`, `/counter/options`) y
  sus puestos no son ventanillas.

Todas las rutas van con `Authorization: Bearer <token>` y prefijo `/api`.
Los errores son `{ statusCode, message }` (a veces con `code`); muestra
`message` tal cual: ya está en español y pensado para la persona.

---

## Principios para TODAS las pantallas

- **Una pantalla, una tarea.** El botón principal es grande, de color fuerte y
  siempre en el mismo sitio.
- **Teclado y dedo.** Todo se puede hacer con el teclado (Enter para
  registrar, barra espaciadora para llamar) y con el dedo (zonas de toque de
  al menos 48 px).
- **Nada se recarga a mano.** Escucha el canal en vivo
  `GET /api/realtime/stream` (el mismo del personal, SPEC-18; el portero ya
  puede conectarse). Con `admissions.changed` (`{ type, roomIds }`) vuelve a
  pedir lo de esas salas. No hagas polling.
- **Errores junto al campo**, en el idioma de la persona, y **nunca se pierde
  lo escrito**.
- **Deshacer** en vez de "¿Seguro?": tras registrar, un aviso con Deshacer
  unos segundos (llama a anular).
- **Optimista con cuidado**: muestra el cambio al instante, pero si la API
  responde 409, vuelve al estado que diga la respuesta.

---

## 1. Usuarios (administrador) — crear y editar cuentas

### API

- `GET /api/users/roles` → para pintar las tarjetas de rol:

```json
[
  { "role": "ADMIN", "label": "Administrador", "description": "…", "usesRoom": false, "defaultSections": [] },
  { "role": "ADMISSIONS", "label": "Admisionista", "description": "…", "usesRoom": true, "defaultSections": ["…"] },
  { "role": "PORTER", "label": "Portero", "description": "…", "usesRoom": true, "defaultSections": ["admission-register"] }
]
```

- `POST /api/users` y `PATCH /api/users/:id` aceptan `role` y
  **`roomId`** (uuid de una sala, o `null` = sin sala fija).
  - Sala de otro negocio o que no existe → 400 `La sala elegida no existe.`
  - Pasar a `ADMIN` borra la sala.
  - Portero con alguna sección que no sea `admission-register` → 400
    `El portero por ahora solo puede registrar personas.` (manda `sections`
    vacío o sin el campo).
- `GET /api/users` y `/users/:id` traen `roomId` y
  `room: { id, name, floor } | null`.
- Las salas salen de `GET /api/rooms`.

### Pantalla

- **Tres tarjetas de rol grandes** (Administrador / Admisionista / Portero),
  con ícono, `label` y `description`. Nada de un select.
- Si es Admisionista o Portero (`usesRoom`), aparece **"¿Dónde opera?"**: las
  salas como tarjetas (nombre + piso) y la tarjeta "No tiene sala fija".
- Para la **Admisionista**, dos interruptores claros con su explicación
  debajo (son secciones de la cuenta):
  - **"También registra personas"** (`admission-register`). Por defecto
    **encendido si el negocio no tiene porteros activos** y apagado si los
    tiene. Muestra por qué: "Hay 2 porteros registrando: ella solo llamará".
    Cuenta los porteros con `GET /users`.
  - **"Puede llamar en cualquier orden"**
    (`action:admissions-free-order`). Apagado por defecto. Texto: "Si está
    apagado, siempre llama por orden de llegada".
  - El resto de sus secciones, en un "Opciones avanzadas" plegado.
- El **Portero no muestra secciones**: solo nombre, usuario, contraseña y
  sala.
- Un aviso informativo, una sola vez: "Los Operadores ahora son
  Admisionistas. Conservan lo que podían hacer".
- En la lista de usuarios, una columna o chip con la sala.

---

## 2. Salas (administrador) — los puestos de admisión

Va en la pantalla de **Salas y televisores** que ya existe (sección
`screens`).

### API

- `GET /api/rooms`: cada sala trae además
  - `desks: [{ id, name, number, isActive, busyBy: { userId, name } | null }]`
  - `admissionsWaiting`: cuántas personas esperan hoy en esa sala.
- `POST /api/rooms/:id/desks` `{ number, name? }` → 201 `{ room }`.
  - `name` vacío = `Puesto <number>`.
  - Número ya usado por otro puesto activo → 400
    `Ya hay un puesto con el número 3. Elige otro.`
  - El primer puesto del negocio crea el servicio Admisiones y su frase de voz
    `admisiones, puesto {number}` (editable en Ajustes → Voz).
- `PATCH /api/desks/:id` `{ name?, number?, isActive?, roomId? }` → `{ room }`
  (con `roomId` mueve el puesto a otra sala).
- `DELETE /api/desks/:id` → `{ room }`. Con historial **se desactiva**; sin
  historial se borra. Con una persona llamada ahora → 409
  `Ese puesto está atendiendo a alguien.`
- Borrar una sala con puestos activos → 400
  `Esta sala tiene puestos de admisión. Bórralos o desactívalos primero.`

### Pantalla

- En cada sala, un bloque **"Puestos de admisión"** con chips
  `Puesto 1 · Ana`, `Puesto 2 · libre` y un botón **"+ Puesto"** que abre un
  mini formulario con el **siguiente número libre ya puesto**.
- Junto al título de la sala: "5 esperando" (`admissionsWaiting`).
- Los puestos desactivados, en gris, con "Activar".

---

## 3. Registrar persona (portero y admisionista con `admission-register`)

**Objetivo: registrar a alguien en menos de 5 segundos.**

### API

- `GET /api/admissions/rooms` →
  `[{ id, name, floor, waiting, desksActive, mine }]`: solo las salas con al
  menos un puesto activo. `mine` = la sala de la cuenta.
- `POST /api/admissions/tickets`
  `{ firstName, lastName, roomId, confirmDuplicate? }` →
  201 `{ ticket: AdmissionTicket, ahead }` (`ahead` = cuántos van antes).
  - Nombre y apellido: 2 a 40 letras (tildes, ñ, espacio, apóstrofo y guion).
    La API los guarda con mayúscula inicial (`juan  pérez` → `Juan Pérez`).
    Errores: `Escribe el nombre.`, `El apellido solo puede tener letras.`…
  - Sala sin puestos activos → 400. Sala de otro negocio → 404.
  - **Repetido**: si esa persona ya espera (o está siendo atendida) hoy en esa
    sala → **409** `{ code: 'already_waiting', message, ticket }`. Con
    `confirmDuplicate: true` se registra igual.
- `GET /api/admissions/tickets/mine` → mis registros de hoy (los 30 últimos),
  más nuevos primero.
- `PATCH /api/admissions/tickets/:id` `{ firstName?, lastName?, roomId? }` →
  `{ ticket }`. Cambiar de sala **conserva su hora de llegada** (no pierde su
  lugar).
- `POST /api/admissions/tickets/:id/cancel` → `{ ticket }` (anular).
- Editar y anular solo mientras espera: ya llamada → 409
  `Esta persona ya fue llamada: no se puede cambiar.` El portero solo toca lo
  que registró él (403 si no).

```ts
interface AdmissionTicket {
  id: string;
  code: string;            // ADM-004: para buscar; el TV muestra el nombre
  firstName: string;
  lastName: string;
  name: string;            // "Juan Pérez"
  status: 'WAITING' | 'CALLED' | 'IN_SERVICE' | 'ATTENDED' | 'ABSENT' | 'CANCELLED';
  room: { id: string; name: string; floor: string | null } | null;
  desk: { id: string; name: string; number: number } | null; // donde la llamaron
  arrivedAt: string;
  waitingMinutes: number;  // hasta el primer llamado (o hasta ahora)
  position: number | null; // 1 = la siguiente; null si ya no espera
  timesCalled: number;
  calledAt: string | null;
  closedAt: string | null;
  registeredBy: { id: string; name: string; role: 'ADMIN' | 'ADMISSIONS' | 'PORTER' } | null;
  calledBy: { id: string; name: string } | null;
}
```

### Pantalla

- Dos campos grandes, **Nombre** y **Apellido**, con **foco automático en
  Nombre**. Enter en Nombre pasa a Apellido; Enter en Apellido registra.
  Valida en el cliente con las mismas reglas para avisar antes de enviar,
  pero la API manda.
- La sala como **tarjetas grandes** (nombre, piso, "5 esperando"):
  preseleccionada la suya (`mine`) o la última usada (guárdala en el
  navegador). **Con una sola sala, no se pregunta.**
- Botón **Registrar** grande.
- Al registrar: aviso verde **"Juan Pérez → Laboratorio (Piso 2). Hay 3
  antes."** con **Deshacer** (unos 8 s; llama a `cancel`). El formulario
  queda limpio y con el foco en Nombre para la siguiente persona; la sala
  elegida se mantiene.
- **Repetido (409 `already_waiting`)**: un diálogo claro "Juan Pérez ya está
  esperando en Laboratorio desde las 9:12. ¿Registrarlo otra vez?" con
  **[No]** (el foco aquí) y **[Sí, registrar]** (reenvía con
  `confirmDuplicate: true`). Usa `ticket.arrivedAt` de la respuesta.
- Abajo, **"Mis registros de hoy"** en vivo: nombre, sala y estado en
  palabras: "Esperando · 3.º", "Llamado al Puesto 1", "Atendido", "No se
  presentó", "Anulado". Mientras espera: **Editar** (nombre o sala, en línea)
  y **Anular**.

---

## 4. Admisiones (admisionista con `admissions`) — llamar

### API

- `GET /api/admissions/options` → las salas donde puede atender (solo la suya
  si tiene sala fija), con puestos activos:
  `[{ id, name, floor, waiting, mine, desks: [{ id, name, number, busyBy, mine }] }]`.
- `GET /api/admissions/desk?officeId=<puesto>` →

```json
{
  "room": { "id": "…", "name": "Laboratorio", "floor": "Piso 2" },
  "desk": { "id": "…", "name": "Puesto 1", "number": 1 },
  "open": "AdmissionTicket | null",
  "waiting": ["AdmissionTicket, en orden de llegada"],
  "attendedToday": 12,
  "canRegister": false,
  "freeOrder": false
}
```

  Puesto de otra sala que la suya → 403; desactivado → 400.
- `POST /api/admissions/next` `{ officeId, openTicketId }` →
  `{ ticket, closed }`. Da por **atendida** a la persona abierta del puesto y
  llama a la primera de la fila. **`openTicketId` es obligatorio**: el id de
  `open` que tiene la pantalla, o `null`.
  - Nadie esperando → 404 `No hay personas en espera.`
  - La pantalla estaba desactualizada (doble toque, otra pestaña) → 409
    `{ code: 'stale_screen', openTicket }`: pinta `openTicket` como la actual,
    sin mostrar error.
  - Puesto con la persona de otra admisionista → 409
    `Ese puesto lo está usando Ana. Elige otro.`
- `POST /api/admissions/tickets/:id/call` `{ officeId, openTicketId }`:
  llamar a **esa** persona. Solo si `freeOrder` (o es la primera); si no, 403
  `Tu usuario llama por orden de llegada.`
- `POST /api/admissions/tickets/:id/repeat` `{ timesCalledSeen? }` →
  `{ ticket, alreadyApplied }`.
- `POST /api/admissions/tickets/:id/attended` y `/absent` →
  `{ ticket, alreadyApplied }`.
- Repetir y cerrar solo funcionan con la persona que llamó **esta** cuenta
  (403 si no).

### Pantalla

- **Primera vez:** elegir puesto con tarjetas (si no tiene sala fija, primero
  la sala). Los puestos ocupados por otra persona se ven con su nombre y
  deshabilitados. Se recuerda en el navegador; arriba queda un chip
  **"Laboratorio · Puesto 1"** para cambiar.
- En el centro, la **persona actual** en grande: nombre, "esperó 12 min",
  "llamada 2 veces", con **Repetir llamado**, **Atendido** y **No se
  presentó**.
- Un botón **enorme** **"Llamar siguiente: María Gómez"** (el nombre de
  `waiting[0]`). Atajo: **barra espaciadora**. Deshabilitado con un texto
  amable si no hay nadie.
- A un lado, la **fila de la sala en vivo**: nombre, minutos de espera, quién
  la registró, y Editar/Anular. El botón **"Llamar"** en cada fila **solo
  aparece si `freeOrder`**; si no, la fila es de solo lectura y un texto
  pequeño dice "Se llama por orden de llegada".
- **"Registrar persona"** plegable, **solo si `canRegister`** (el mismo
  formulario de la sección 3).
- Abajo, discreto: "Atendidas hoy: 12".
- **Fila vacía:** "No hay nadie esperando. Te avisamos cuando llegue alguien."
  y un sonido suave opcional (apagable) al llegar alguien a su sala.

---

## 5. Televisor

Sin configuración nueva. Lo que cambia en `GET /api/screens/board` y en
`ticket.called`:

- Las casillas de los puestos traen `roomId` y, cuando hay alguien llamado,
  **`patientName` siempre** (aunque la columna Paciente esté apagada).
  Píntalas con el **nombre en grande** y debajo "Admisiones · Puesto 1".
- Un televisor solo recibe los puestos **de su sala** (aunque su "Qué
  muestra" no incluya Admisiones) y nunca los de otra sala. Esto ya lo
  filtra la API: no filtres nada en el cliente.
- La voz llega en `ticket.called.voice` como siempre, y dice nombre y puesto.
- Los televisores **no** reciben `admissions.changed`.

---

## Prueba final (por el túnel)

1. Como administrador: crea dos salas, un puesto en cada una, un portero con
   sala A, una admisionista con sala A solo para llamar y otra con registrar y
   "cualquier orden". Vincula un TV a cada sala.
2. Como portero: registra a tres personas en la sala A con Enter-Enter. Prueba
   el repetido y el Deshacer.
3. Como admisionista: elige el puesto, "Llamar siguiente" → el TV de la sala A
   muestra el nombre y lo dice; el de la sala B no. Doble toque rápido: no
   debe salir error. Repetir, Atendido, No se presentó.
4. Con la admisionista de "cualquier orden": llama a la tercera de la fila
   desde el botón de su fila.
5. Comprueba que el portero no ve otras secciones y que en Ventanilla no
   aparece Admisiones.
