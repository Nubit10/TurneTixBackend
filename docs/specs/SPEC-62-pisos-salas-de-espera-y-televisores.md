# SPEC-62 — Pisos, salas de espera y televisores

Estado: implementada (2026-12-25, v1; el dueño aprobó la propuesta ese día: «Hazlo así. Frontend, backend y tu
base con copia previa; cada televisor puede mostrar varias salas»). Alcance: `src/rooms`, `src/screens`,
`src/screen-filter`, `src/offices`, `src/admissions`, `src/appointment-imports`, `src/integrations`,
`src/reports`, `src/tickets`.
Reemplaza la SPEC-61 y cambia las SPEC-30 (piso como texto, televisores dentro de una sala), 38 y 57.
Frontend: su SPEC-74.

## Problema

1. El piso era un texto libre y opcional: en la base local ya convivían «Piso 1», «piso 2» y «piso 10».
2. Los televisores iban dentro de una sala, así que dos salas del mismo piso eran dos tarjetas grandes sin
   relación.
3. Con la SPEC-61 un consultorio no pertenecía a ninguna sala: había que marcarlo televisor por televisor, y
   nadie sabía a qué sala mandar al paciente.
4. Una sala se creaba de dos formas distintas (Televisores y Ventanillas).

## Solución

```
Piso (número) ─┬─ Sala de espera ─── consultorios y ventanillas
               └─ Televisor ─── muestra una o varias salas de espera de su piso
```

La **sala de espera** es donde espera el paciente. Un consultorio o una ventanilla dice su sala; un televisor
dice qué salas muestra. Nada más decide lo que sale en un televisor.

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `rooms` | `floor` | `int not null` | 1 a 99. Antes, texto opcional |
| `rooms` | único `rooms_floor_name_unique` | `businessId, floor, nameKey` | Antes, por negocio: ahora cada piso puede tener su «Sala de espera» |
| `screens` | `floor` | `int not null` | Reemplaza a `roomId` |
| `screens` | único `screens_floor_name_unique` | `businessId, floor, nameKey` | Antes, por sala |
| `screen_rooms` | `screenId, roomId` | clave | Nueva: qué salas muestra. Reemplaza a `screen_offices` |
| `offices` | `roomId` | `uuid null` | Para todos: consultorios y ventanillas. `null` solo en los que crea la agenda |

### Contrato de API

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| GET | `/rooms` | `{ rooms, screens, withoutRoom }`. `rooms[]`: `floor` número, `offices[]` (`id`, `name`, `number`; solo consultorios activos), `desks[]` y `shownIn[]` (los nombres de los televisores que la muestran, también para quien no tiene `screens`); ya no trae `screens`. `screens[]`: `floor`, `roomIds`. `withoutRoom[]`: consultorios activos sin sala. Secciones `screens` u `offices`; sin `screens`, `screens` va vacío |
| POST | `/rooms` | `{ name, floor }`, los dos obligatorios. Secciones `screens` u `offices` |
| PATCH | `/rooms/:id` | `{ name?, floor? }` |
| PUT | `/rooms/order` | `{ roomIds }` → lo mismo que `GET /rooms` |
| POST | `/screens` | `{ name, floor, roomIds, presentation? }` → `{ screen, pin }`. Reemplaza a `POST /rooms/:id/screens` |
| POST | `/screens/pair` | Lo mismo con `code` y `deviceName?`. Reemplaza a `POST /rooms/:id/screens/pair` |
| PUT | `/screens/order` | `{ floor, screenIds }` → `{ screens }`. Reemplaza a `PUT /rooms/:id/screens/order` |
| PUT | `/screens/display` | `{ floor, layout?, media? }` → `{ screens }`: a todos los del piso. Reemplaza a `PUT /rooms/:id/display` |
| PATCH | `/screens/:id` | `{ name?, floor?, roomIds?, presentation? }` |
| GET | `/screens/uncovered-offices` | **Se quita**: sale de `GET /rooms` |
| POST | `/offices` | `roomId` obligatorio; ya no recibe `screenIds` |
| PATCH | `/offices/:id` | `roomId` opcional; no puede quedar en `null` |
| GET | `/offices` | Cada uno trae `room: { id, name, floor } \| null` |
| POST | `/rooms/:id/desks` | Ya no recibe `screenIds` |
| GET | `/tickets/:id/receipt` | Suma `room` y `floor` de la sala del consultorio |
| GET | `/reports/tickets` | Filtros `floor` y `roomId`; filas con `room` y `floor` |

`floor` es un número en toda la API (`/admissions/rooms`, `/admissions/destinations`, `/users`, la sesión,
la foto del televisor y la vinculación). «Piso N» lo escribe cada pantalla. La foto del televisor y la
vinculación dan en `roomName` las salas que muestra, unidas («Atención de citas y Laboratorio»).

### Reglas de negocio

1. Toda sala y todo televisor tienen un piso, de 1 a 99.
2. Un televisor muestra una o varias salas **de su piso**. Una de otro piso responde 400, sin guardar nada.
   Sin ninguna, solo si es de publicidad (no muestra Turnos).
3. Un consultorio creado desde el panel lleva sala; una ventanilla, también. Lo que se agrega a una sala sale
   solo en los televisores que la muestran.
4. Los consultorios que crean la carga de la agenda y las integraciones (`/v1/integration/catalog/offices`,
   que no cambia): con una sola sala en el negocio, van a esa; con varias o
   ninguna, quedan sin sala; el resultado de la carga lo dice y salen en `withoutRoom`. Mientras tanto, sus
   llamados no salen en ningún televisor.
5. Cambiar una sala de piso: el televisor que solo muestra esa sala se va con ella; el que muestra otras se
   queda en su piso y deja de mostrarla. Si en el piso nuevo ya hay un televisor con ese nombre, 400.
6. Cambiar un televisor de piso pide elegir a la vez sus salas del piso nuevo.
7. Una sala no se borra con consultorios o ventanillas activos, ni si un televisor de turnos solo muestra esa.
8. Dos salas, o dos televisores, del mismo piso no se llaman igual; en pisos distintos, sí pueden.
9. Un id de sala de otro negocio responde 404.
10. La sala de un turno en Reportes: la de su fila de admisión o, si no tiene, la de su consultorio hoy.

### Datos que ya había

`scripts/sql/spec62-pisos-y-salas.sql`, **antes** de arrancar la versión nueva, también en dev, y después de
`spec61-una-lista-por-televisor.sql` en una base anterior a la SPEC-61. Cada televisor queda mostrando lo mismo:

- El piso toma el número escrito («piso 10» → 10; «Segundo piso» → 2). Sin número, 1, y lo avisa.
- El televisor queda en el piso de su sala.
- Las ventanillas conservan su sala. Los consultorios que comparten televisores van juntos a una sala que
  salga en esos mismos: la que ya tenían si coincide; si no, una vacía de ese piso; si no hay, una nueva.
- Un consultorio que no salía en ningún televisor queda sin sala, salvo que el negocio tenga una sola.
- Lo que no se puede conservar igual (una ventanilla de otro piso) sale en un aviso.

## Fuera de alcance

Sótanos y pisos con nombre. El diseño, los aparatos y la columna Servicio de cada televisor.

## Progreso

- [x] SQL y entidades
- [x] Salas, televisores, filtro, consultorios, ventanillas y carga de la agenda
- [x] Comprobante y Reportes
- [x] Unitarias, compilación y lint
- [x] Copia de la base: migración comparada y API
- [x] Base local (con copia previa) y 3010
