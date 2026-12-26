# SPEC-38 — El televisor muestra consultorios, y un televisor puede estar en varios aparatos

> Cambiada por la SPEC-61 (2026-12-25): ya no hay `show` ni lista de la sala; cada televisor tiene una sola lista.

Estado: verificada (2026-12-14, v2; aprobada el mismo día con D4 = 3 aparatos y D5 recomendada). Alcance: qué muestra cada televisor
(SPEC-30, que heredó la cobertura de SPEC-21), consultorios en las salas
(`offices.roomId`, hoy solo para los puestos de SPEC-36) y la vinculación del
aparato (SPEC-20, SPEC-30 regla 13, SPEC-37). No toca el diseño de la
pantalla (SPEC-31/35), la columna Servicio ni la cartelera de Ajustes.

## Problema

1. **Qué muestra cada televisor se elige mal.** Hoy se marcan servicios,
   programas y especialidades por televisor. Pero un televisor cuelga en un
   pasillo y los pacientes miran **las puertas que tienen enfrente**: el
   administrador piensa "este TV muestra los consultorios 1 al 6". Además:
   - Si un médico pasa a otro consultorio, con el filtro de hoy lo sigue su
     programa y puede salir en el TV de otro pasillo.
   - Con tres televisores en la misma sala, se marca lo mismo tres veces.
   - El aviso "médicos que no salen en ningún TV" obliga a revisar a mano.
2. **Un televisor del sistema es un solo aparato.** El dueño (2026-12-14):
   un televisor del sistema (su sala, qué muestra, su diseño) puede verse en
   **varios aparatos físicos a la vez** (p. ej. dos pantallas iguales en
   la misma sala). Hoy vincular un aparato **desconecta** al anterior.

## Solución

### 1. El consultorio pertenece a una sala

Cada consultorio puede tener **una** sala (D3). Se asigna una vez: en la
sala ("Consultorios de esta sala") o en la ficha del consultorio. Es la misma
columna `offices.roomId` que ya usan los puestos de Admisiones (SPEC-36), que
siguen igual.

### 2. Qué muestra el televisor: tres opciones

| `show` | Muestra | Nota |
| --- | --- | --- |
| `room` | Los consultorios de **su sala** | **De fábrica.** Un TV nuevo sale bien sin marcar nada; un consultorio que entra a la sala aparece en todos sus TV |
| `offices` | Los consultorios **elegidos** (`officeIds`), de cualquier sala | Para un TV que cubre parte de la sala, o consultorios de otra |
| `all` | Todo el negocio | Como hoy |

- **Se quita** el filtro por servicio, programa y especialidad (D1), con sus
  tablas `screen_coverage_*`. La **columna Servicio** (`presentation`) se
  queda: es cómo se rotula la casilla, no qué se muestra.
- El médico **sigue al consultorio**: si lo pasan a otro (temporal o
  definitivo, SPEC-09), sale en los TV que muestran ese consultorio.
- Los puestos de admisión (SPEC-36) siguen saliendo **solo en los TV de su
  sala**, con cualquier opción.
- "Copiar de otro televisor" copia `show` y `officeIds`.
- El aviso pasa a ser **"Consultorios que no salen en ningún TV"**:
  consultorios activos que ningún televisor con aparato vinculado muestra.

### 3. Un televisor, varios aparatos

```
Televisor "Sala de espera A"  (sala, qué muestra, diseño, columna Servicio)
 ├─ Aparato 1  "Pared norte"   token propio · conectado · con voz
 ├─ Aparato 2  "Pared sur"     token propio · sin conexión · sin voz
 └─ + Agregar aparato  (código de 6 dígitos que muestra la pantalla, SPEC-37)
```

- Cada aparato tiene **su propio token** (no vence, como hoy) y su estado:
  vinculado desde, conectado, última conexión, versión de la app, equipo e IP.
- Vincular con el código de la pantalla **agrega** un aparato; ya no
  reemplaza al anterior. Se quita uno solo ("Desvincular este aparato") o
  todos ("Desvincular todos").
- Todos los aparatos de un televisor muestran **lo mismo**: un cambio en el
  panel (`screen.changed`) les llega a todos.
- **Voz por aparato** (D5): cada aparato tiene "Con voz" (de fábrica sí).
  Dos pantallas en la misma sala hablando a la vez suenan con eco; así se deja
  hablar solo a una.
- Como mucho **3 aparatos** por televisor (D4).

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `offices` | `roomId` | uuid \| null | Ya existe. Ahora vale para todo consultorio, no solo puestos |
| `screens` | `show` | enum `room` \| `offices` \| `all` | Reemplaza `showAll`. De fábrica `room` |
| `screen_offices` (nueva) | `screenId`, `officeId` | uuid, uuid | Solo con `show = offices`. Al borrar el consultorio, se borra la fila |
| `screen_devices` (nueva) | `id` | uuid | El aparato. Su token es `<id>.<secreto>` |
| | `screenId`, `businessId` | uuid | |
| | `name` | text | De fábrica "Aparato N"; se puede cambiar |
| | `tokenHash` | text, único | SHA-256 del secreto |
| | `voice` | bool | Con voz. De fábrica `true` |
| | `linkedAt`, `lastConnectionAt` | timestamptz | |
| | `appVersion`, `agent`, `ip` | text \| null | Lo que se vio al vincular / conectar |
| | `linkedBy` | uuid \| null | Quién lo vinculó |
| `screens` | `tokenHash`, `linkedAt`, `lastConnectionAt`, `appVersion` | — | **Se quitan**: pasan al aparato |
| `screen_coverage_service/program/specialty` | — | — | **Se borran** (D1) |

Sin migración de datos (D2: no está en producción): los televisores quedan
en `show = room` y los aparatos vinculados hoy se vuelven a vincular con el
código de la pantalla.

### Contrato de API

**Consultorios en salas (sección `screens`):**

| Verbo | Ruta | Cuerpo | Respuesta |
| --- | --- | --- | --- |
| GET | `/rooms` | — | Cada sala suma `offices: [{ id, name, number, serviceId, serviceName, isActive }]` |
| PUT | `/rooms/:id/offices` | `{ officeIds: uuid[] }` | `{ room }`. Pone esos en la sala; los que estaban y no vienen quedan sin sala. Un consultorio de otra sala **se mueve** aquí (D3) |
| PATCH | `/offices/:id` | `{ roomId: uuid \| null }` (además de lo de hoy) | El consultorio |

**Qué muestra (sección `screens`):**

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| POST | `/rooms/:id/screens`, `/rooms/:id/screens/pair` | `show?` (`room`), `officeIds?` en vez de `showAll`/`coverage` |
| PATCH | `/screens/:id` | Igual: `show`, `officeIds`. `officeIds` solo con `offices` (al menos uno); con otra opción → 400 |
| GET | `/screens/uncovered-offices` | **Nueva**: `[{ id, name, number, serviceName, doctorToday }]`. Reemplaza `/screens/uncovered-doctors` (se quita) |

**Aparatos (sección `screens`):**

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| POST | `/screens/:id/pair` | `{ code, name? }` | 200 `{ screen, device }` — **agrega** un aparato | 400 código · 400 "Este televisor ya tiene 3 aparatos" (el código sigue sirviendo) |
| PATCH | `/screen-devices/:id` | `{ name?, voice? }` | `{ device }` | 404 |
| DELETE | `/screen-devices/:id` | — | 204; a ese aparato le llega `screen.unlinked` | 404 |
| POST | `/screens/:id/unlink` | — | Desvincula **todos** sus aparatos | |

`RoomScreen` (en `GET /rooms` y las respuestas del panel) cambia:
`linked`, `linkedAt`, `connected`, `lastConnectionAt`, `appVersion` salen y
entran `devices: ScreenDevice[]` y `connectedDevices: number`.
`ScreenDevice = { id, name, voice, linkedAt, connected, lastConnectionAt,
appVersion, agent, ip }`. `showAll` y `coverage` salen; entran `show` y
`officeIds`.

**El aparato (público):** `POST /screens/pairing` y `GET
/screens/pairing/:id` no cambian; en `linked` llega además `device: { id,
name }`. `GET /screens/board` y el canal funcionan con el token del aparato;
`screen` en la foto suma `device: { id, name, voice }`.

### Reglas de negocio

1. Un consultorio está en una sala o en ninguna (D3).
2. `show = room`: las casillas de los consultorios con `roomId` = la sala
   del TV. `offices`: las de `officeIds`. `all`: todas.
3. Una casilla libre (sin turno) sale igual, por su consultorio.
4. El puesto de admisión sale solo en los TV de su sala, con cualquier `show`.
5. Un consultorio inactivo no sale y no cuenta en el aviso.
6. Mover un consultorio de sala, o cambiar `show`/`officeIds`, avisa con
   `screen.changed` a los TV afectados (a todos sus aparatos).
7. Cada aparato abre como mucho **2 canales en vivo** (hoy son 2 por
   televisor): pasado el tope se cierra el más viejo de **ese aparato**.
8. Aparato sin voz: su `ticket.called` llega sin `voice`, su
   `voice.test` no llega y `GET /screens/voice/:id` le responde 404.
9. Desvincular un aparato no toca los demás. Borrar el televisor desvincula
   todos.
10. `POST /screens/link` (PIN de 3 dígitos, transición de SPEC-37) también
    **agrega** un aparato.
11. Se registran `PANTALLA_VINCULADA` (con el aparato) y
    `PANTALLA_DESVINCULADA` (uno o todos).

### Decisiones

> Decisión D1 (resuelta 2026-12-14, el dueño: la recomendada): **se quita**
> el filtro por servicio, programa y especialidad; queda la columna Servicio.

> Decisión D2 (resuelta 2026-12-14): **sin migración**: no está en
> producción. Todo TV queda en `room` y los aparatos se vuelven a vincular.

> Decisión D3 (resuelta 2026-12-14, el dueño: la recomendada): un
> consultorio está en **una sola sala**; para mostrarlo desde otra, "Elegir
> consultorios".

> Decisión D4 (resuelta 2026-12-14, el dueño): como mucho **3 aparatos**
> por televisor.

> Decisión D5 (resuelta 2026-12-14, el dueño: la recomendada): **voz por
> aparato**, interruptor "Con voz" (de fábrica encendido).

## Sin cambios / fuera de alcance

- Diseño de la pantalla, galería, solo publicidad (SPEC-31, 26, 35).
- La columna Servicio por televisor (`presentation`).
- Las salas en sí (nombre, piso, orden) y los puestos de admisión (SPEC-36).
- La cartelera general del panel (`/tickets/board`).
- Que un consultorio esté en dos salas (D3).

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/screens/entities/screen-device.entity.ts`, `screen-office.entity.ts` | Nuevas |
| `src/screens/entities/screen.entity.ts` | `show`; sin token ni estado del aparato |
| `src/screens/entities/screen-coverage-*.entity.ts` | Se borran |
| `src/screens/screens.service.ts`, `screens.controller.ts` | `show`/`officeIds`, aparatos, `uncovered-offices` |
| `src/screens/screen-devices.controller.ts` | Nueva: `PATCH/DELETE /screen-devices/:id` |
| `src/screens/screen-pairing.service.ts`, `screen-link.service.ts` | Agregar aparato en vez de reemplazar |
| `src/screens/guards/screen-session.guard.ts` | Token del aparato |
| `src/screen-filter/**` | Filtro por consultorio en vez de cobertura |
| `src/rooms/**` | `offices` en `GET /rooms`, `PUT /rooms/:id/offices` |
| `src/offices/dto`, `offices.service.ts` | `roomId` para todo consultorio |
| `src/realtime/realtime.service.ts` | Canales por aparato; `screen.unlinked` a uno |
| `src/voice/**` | Sin voz por aparato |

## Para el frontend

- **Salas:** en cada sala, "Consultorios de esta sala" (lista con número,
  nombre y servicio; agregar / quitar; los que están en otra sala, con su
  sala al lado y "Mover aquí"). En la ficha del consultorio, campo "Sala".
- **Televisor → Qué muestra:** tres tarjetas: "Los consultorios de su sala
  (N)" (de fábrica, con la lista en gris), "Elegir consultorios" (lista
  agrupada por servicio, buscador, marcar todos del servicio, médico de hoy
  al lado como pista) y "Todo el negocio". Se quitan las casillas de
  servicio / programa / especialidad.
- **Televisor → Vinculación** pasa a **"Aparatos (N)"**: una fila por
  aparato (nombre editable, conectado / visto hace X, versión, equipo, "Con
  voz", "Desvincular") y "+ Agregar aparato" con el campo de 6 dígitos.
  "Desvincular todos" en "Más".
- **Aviso:** "Consultorios que no salen en ningún TV" con enlace a cada uno.

## Criterios de aceptación

1. Un TV nuevo en una sala muestra solo los consultorios de esa sala, sin
   marcar nada; al meter otro consultorio a la sala, aparece en todos sus
   aparatos en vivo.
2. Con "Elegir consultorios" sale exactamente lo elegido; `officeIds` con
   `room`/`all` → 400.
3. Un médico que cambia de consultorio sale en los TV de su consultorio nuevo.
4. Dos aparatos vinculados al mismo TV ven lo mismo; desvincular uno no corta
   al otro; el 4.º aparato → 400.
5. Un aparato sin voz no recibe `voice` ni el audio.
6. `uncovered-offices` lista los consultorios activos que ningún TV muestra.
7. `npm run build`, `npm run lint` y las pruebas sin errores.

## Progreso

- [x] D1–D3 del dueño (2026-12-14)
- [x] D4–D5 y aprobación del dueño (2026-12-14)
- [x] Consultorios en salas (`offices.roomId`, `PUT /rooms/:id/offices`)
- [x] `show` / `officeIds` y filtro por consultorio; quitar cobertura
- [x] Aparatos: tabla, token, vincular agrega, desvincular uno / todos
- [x] Canal y voz por aparato
- [x] `uncovered-offices`
- [x] Verificación contra la API
- [x] Prompt para el frontend (`docs/prompts/SPEC-38-frontend.md`)

## v2 (2026-12-14, al implementar; no cambia el alcance)

- `POST /screens/:id/pair` sigue respondiendo **200** (como en SPEC-37), no
  201. Con el tope lleno responde 400 **antes** de gastar el código.
- `POST /rooms/:id/screens/pair` acepta `deviceName?` (nombre del aparato) y
  `show`/`officeIds` en vez de `showAll`/`coverage`.
- Sin nombre, el aparato se llama "Aparato N". Dos aparatos del mismo
  televisor no repiten nombre (400).
- `GET /screens/uncovered-offices` responde `{ applies, offices: [{ id,
  name, number, serviceName, roomId, doctorToday }] }`; `applies: false` si
  ningún televisor (que no sea de publicidad) tiene aparatos.
- `GET /offices` y `/offices/:id` devuelven `roomId`. Por `PATCH
  /offices/:id` no se cambia la sala de un puesto de admisión (400), ni pasa
  a Admisiones un consultorio con sala (400: sería un puesto).
- Apagar o prender la voz de un aparato cierra su canal: reconecta solo y
  toma el valor nuevo.
- Un **puesto de admisión** es un consultorio del servicio Admisiones con
  sala (antes bastaba la sala). Se ajustó: no salen en `offices` de
  `GET /rooms`; borrar una sala solo lo frenan sus puestos activos; la
  ventanilla (SPEC-28) los reconoce por el servicio.
- Los catálogos ya no frenan el borrado de un servicio, programa o
  especialidad "porque lo usa un televisor" (la cobertura ya no existe).
- Base local: `scripts/sql/spec38-televisores.sql` borra las tablas
  `screen_coverage_*`; las columnas viejas de `screens` las quita TypeORM en
  dev. Fuera de dev, quitarlas también.

## Resultado (2026-12-14)

50/50 en vivo contra la API real (negocio `prueba`, canal SSE real) + 400
unitarias (filtro por consultorio, aviso, voz por aparato); `build` y `lint`
sin errores. Regresión de solo lectura: los puestos de admisión siguen en
sus salas, no salen como consultorios ni como ventanillas (3/3).

Probado: sala con consultorios (`PUT /rooms/:id/offices`, puesto → 400,
desconocido → 400, la ficha dice su sala, la sala de un puesto no se cambia
por Consultorios); TV nuevo en `room` sin aparatos; `officeIds` sin
"Elegir" y "Elegir" sin consultorios → 400; `showAll` viejo → 400; tres
aparatos con nombre y "Aparato 2", nombre repetido → 400, 4.º → 400; el
código que no entró sirve después; los tres ven lo mismo, solo los de su
sala; meter un consultorio a la sala avisa en vivo a los tres aparatos y ya
sale; "Elegir consultorios" y "Todo el negocio"; voz apagada en un aparato:
su canal se cierra, no recibe `voice.test` y su audio da 404, el otro sí;
desvincular un aparato le manda `screen.unlinked` y los otros siguen;
`uncovered-offices` sin los de la sala ni puestos; crear y vincular en la
sala con nombre de aparato; PIN de la transición también agrega;
desvincular todos; borrar la sala deja sus consultorios sin sala.
No probado en vivo: que una sala con puestos activos no se borre (la
prueba la frenó el permiso de borrado; el código solo cuenta puestos del
servicio Admisiones).
