# SPEC-36 — Admisiones: la admisionista y el portero

Estado: verificada (2026-12-11, v3; aprobada el 2026-12-11 con D1–D8). Alcance: roles y usuarios (SPEC-02),
salas (SPEC-30), turnos y cartelera (SPEC-13/19), voz (SPEC-22), ventanilla
(SPEC-28). **Quita el rol `OPERATOR`.**

## Problema

Hay gente que llega **sin cita en el sistema de la institución**: a reclamar
resultados, a poner un reclamo o a hacerse un procedimiento. Hoy no hay cómo
registrarla y llamarla por su nombre en el televisor de la sala donde la van a
atender. El turno de ventanilla (SPEC-28) es anónimo (solo `CPM-004`), no sabe
de salas ni de pisos y lo llama cualquiera con la sección `counter`.

## Solución

Dos personas nuevas en el negocio, que reemplazan al "operador":

| Rol | Clave | Qué hace |
| --- | --- | --- |
| Admisionista | `ADMISSIONS` | **Llama** desde su puesto. **Registrar es opcional**: la institución decide si también registra (sin portero) o solo llama (con portero). Conserva lo que hacía el operador (agenda, llegada, ventanilla, abrir pantalla) si se le asigna |
| Portero | `PORTER` | **Solo registra** (por ahora): nombre, apellido y a qué sala va. No llama |

```
Portero / admisionista            Sala "Laboratorio" (Piso 2)           Televisor de esa sala
┌──────────────────────┐   turno  ┌──────────────────────────────┐  llamado ┌──────────────────────┐
│ Juan · Pérez         │ ───────► │ Fila de la sala              │ ───────► │ JUAN PÉREZ           │
│ Sala: Laboratorio P2 │          │ Puesto 1 (Ana)  Puesto 2 (…) │          │ Admisiones · Puesto 1│
└──────────────────────┘          └──────────────────────────────┘          └──────────────────────┘
                                   "Juan Pérez, admisiones, puesto uno"
```

- **Puesto de admisión:** un consultorio (`offices`) del servicio
  **Admisiones** que vive en una **sala** (`offices.roomId`). Así reutiliza la
  casilla de la cartelera, el número para la voz y el canal en vivo.
- **Servicio Admisiones:** uno por negocio, de fila compartida, que se crea solo
  con el primer puesto (nombre "Admisiones", prefijo `ADM`). Se puede
  renombrar y cambiar su prefijo en Servicios; no se puede borrar ni pasar a
  "por cita" mientras tenga puestos.
- **La fila es de la sala** (D2): cualquier admisionista con un puesto en esa
  sala llama al siguiente.
- **El turno lleva el nombre** (D3: solo nombre y apellido) y la sala a la que
  va. El televisor lo muestra y la voz lo dice (D6).
- **El televisor de una sala** muestra solo, sin configurar nada, los puestos
  de admisión de su sala (D5).

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `User` (`users`) | `role` | enum | `SUPER_ADMIN`, `ADMIN`, `ADMISSIONS`, `PORTER`. **Sin `OPERATOR`** (D1) |
| | `roomId` | uuid null, FK `SET NULL` | Sala donde opera. Solo admisionista y portero; null = no tiene fija (D4) |
| `Office` (`offices`) | `roomId` | uuid null, FK `SET NULL` | Sala del puesto. Solo puestos del servicio Admisiones |
| `Service` (`services`) | `isAdmissions` | bool, default false | Índice único parcial por negocio (`WHERE "isAdmissions"`) |
| `Ticket` (`tickets`) | `roomId` | uuid null, FK `SET NULL` | Sala a la que va (turno de admisión) |
| | `registeredBy` | uuid null | Quién lo registró (`userId`) |
| | `patientName` | text | Ya existe: "Nombre Apellido" |

Un turno de admisión es un turno sin cita (`appointmentId` y
`professionalId` null) del servicio Admisiones, con `roomId`.

**Migración (D7):** `scripts/sql/spec36-roles.sql`, antes de arrancar con el
código nuevo (con `synchronize`, al revés se pierden los roles):
`ALTER TYPE … RENAME VALUE 'OPERATOR' TO 'ADMISSIONS'`, `ADD VALUE 'PORTER'`,
columnas nuevas. Los usuarios `OPERATOR` pasan a **Admisionista** con sus
mismas secciones y contraseña.

### Secciones

`Section.role` pasa a `roles: UserRole[]` (los roles que la traen por
defecto).

| Llave | Etiqueta | Grupo | Por defecto |
| --- | --- | --- | --- |
| `admission-register` | Registrar persona | Admisiones | Admisionista (opcional), Portero |
| `admissions` | Admisiones (fila y llamar) | Admisiones | Admisionista |
| `action:admissions-free-order` | Llamar en cualquier orden | Permisos especiales | Llave de acción, apagada por defecto (D8) |
| `agenda`, `arrivals`, `walk-in`, `counter`, `open-screen` | Igual que hoy | Atención | Admisionista (antes Operador) |

- **Admisionista:** como el operador de hoy: sus secciones se pueden ajustar
  por usuario (`users.sections`); sin lista, las de su rol (que incluyen
  `admission-register`). **Registrar es opcional (D1):** quitarle
  `admission-register` la deja solo llamando. La llave
  `action:admissions-free-order` le permite llamar a cualquiera de la fila
  (D8).
- **Portero:** por ahora **solo** `admission-register`. Lo que puede tener
  sale de una lista `PORTER_SECTIONS` en `sections.ts` (hoy con esa sola
  llave), para poder ampliarlo después sin cambiar el modelo. Pedir otra →
  400 `El portero por ahora solo puede registrar personas.`
- **Administrador:** todo, como hoy.

### Contrato de API

**Usuarios** (sección `users`, SPEC-02):

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| POST | `/users` | `role`: `ADMIN` \| `ADMISSIONS` \| `PORTER`; `roomId?` (uuid \| null) |
| PATCH | `/users/:id` | Igual. Cambiar a `ADMIN` borra `roomId` |
| GET | `/users`, `/users/:id` | Suman `roomId` y `room: { id, name, floor } \| null` |
| GET | `/users/roles` (nueva) | `[{ role, label, description, defaultSections }]` para pintar las tarjetas de rol |

Errores: `roomId` de otro negocio o inexistente → 400 `La sala elegida no
existe.`; `roomId` en un administrador → se ignora; `role: 'OPERATOR'` → 400
`El rol debe ser Administrador, Admisionista o Portero.`

**Puestos de admisión** (sección `screens`, la de Salas y televisores):

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| POST | `/rooms/:id/desks` | `{ name?, number }` | 201 `{ room }` (con `desks`) | 400 número repetido en el negocio · 404 |
| PATCH | `/desks/:id` | `{ name?, number?, isActive? }` | `{ room }` | 400 · 404 |
| DELETE | `/desks/:id` | — | `{ room }` | 409 si tiene una persona llamada ahora |

`GET /rooms` suma `desks: [{ id, name, number, isActive, busyBy: { userId, name } \| null }]`
y `admissionsWaiting` por sala. `name` por defecto: `Puesto <number>`.
El primer puesto del negocio crea el servicio Admisiones; su frase de voz por
servicio queda `admisiones, puesto {number}` (editable en Ajustes → Voz).

**Registrar** (sección `admission-register`: portero y admisionista):

| Verbo | Ruta | Cuerpo / query | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/admissions/rooms` | — | `[{ id, name, floor, waiting, desksActive, mine }]` salas con al menos un puesto activo; `mine` = la sala del usuario | — |
| POST | `/admissions/tickets` | `{ firstName, lastName, roomId, confirmDuplicate? }` | 201 `{ ticket: AdmissionTicket, ahead }` | 400 · 404 sala · 409 `already_waiting` + `ticket` |
| GET | `/admissions/tickets/mine` | — | Los que registré hoy (últimos 30), más nuevos primero | — |
| PATCH | `/admissions/tickets/:id` | `{ firstName?, lastName?, roomId? }` | `{ ticket }` | 409 ya lo llamaron · 403 ajeno (portero) · 404 |
| POST | `/admissions/tickets/:id/cancel` | — | `{ ticket }` | 409 ya lo llamaron · 403 ajeno (portero) · 404 |

**Llamar** (sección `admissions`: admisionista):

| Verbo | Ruta | Cuerpo / query | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/admissions/options` | — | Salas con sus puestos activos (`busyBy`); si el usuario tiene `roomId`, solo esa | — |
| GET | `/admissions/desk` | `?officeId=` | `{ room, desk, open: AdmissionTicket \| null, waiting: AdmissionTicket[], attendedToday, canRegister, freeOrder }` | 400 no es puesto · 403 sala ajena · 404 |
| POST | `/admissions/next` | `{ officeId, openTicketId: uuid \| null }` | `{ ticket, closed }` | 404 "No hay personas en espera." · 409 `stale_screen` + `openTicket` · 409 puesto ocupado |
| POST | `/admissions/tickets/:id/call` | `{ officeId, openTicketId }` | igual | igual + 409 ya lo llamaron · 403 sin la llave `action:admissions-free-order` (D8) |
| POST | `/admissions/tickets/:id/repeat` | `{ timesCalledSeen? }` | `{ ticket, alreadyApplied }` | 403 · 409 |
| POST | `/admissions/tickets/:id/attended` | — | `{ ticket, alreadyApplied }` | 403 · 409 |
| POST | `/admissions/tickets/:id/absent` | — | `{ ticket, alreadyApplied }` | 403 · 409 |

```ts
interface AdmissionTicket {
  id: string;
  code: string;              // ADM-004 (para buscarlo; el TV muestra el nombre)
  firstName: string;
  lastName: string;
  name: string;              // "Juan Pérez"
  status: 'WAITING' | 'CALLED' | 'ATTENDED' | 'ABSENT' | 'CANCELLED';
  room: { id: string; name: string; floor: string | null };
  desk: { id: string; name: string; number: number } | null;   // donde lo llamaron
  arrivedAt: string;
  waitingMinutes: number;
  position: number | null;   // 1 = el siguiente; null si ya no espera
  timesCalled: number;
  registeredBy: { id: string; name: string; role: 'ADMISSIONS' | 'PORTER' | 'ADMIN' };
  calledBy: { id: string; name: string } | null;
}
```

**Tiempo real** (canal del personal, SPEC-18):
`{ type: 'admissions.changed', roomIds: string[] }` al registrar, editar,
anular, llamar o cerrar. El llamado sigue siendo `ticket.called` (con la
casilla del puesto) para la cartelera y los televisores. El portero se puede
conectar al canal (hoy solo administrador y operador).

### Reglas de negocio

**Roles y usuarios**

1. `OPERATOR` desaparece del sistema. Toda ruta que hoy pide
   `ADMIN, OPERATOR` pasa a `ADMIN, ADMISSIONS` (y `PORTER` donde lo necesite
   su pantalla: canal en vivo y `/admissions/rooms`).
2. El portero solo puede entrar a `admission-register`; cualquier otra ruta de
   negocio → 403 como hoy.
3. `roomId` del usuario: preselecciona la sala al registrar (el portero puede
   elegir otra) y **limita** a la admisionista a los puestos de esa sala. Sin
   sala, la admisionista elige sala y puesto al entrar (D4).

**Puestos**

4. Un puesto es un consultorio del servicio Admisiones con `roomId`; su
   `number` es único entre los puestos activos del negocio (la voz lo dice).
5. Borrar un puesto con historial lo desactiva; sin historial, lo borra. Con
   una persona llamada ahora → 409 `Ese puesto está atendiendo a alguien.`
6. Mover un puesto de sala publica `screen.changed` a los televisores de las
   dos salas.

**Registrar** (D3)

7. `firstName` y `lastName`: obligatorios, 2–40 caracteres, letras (con
   tildes y ñ), espacios, apóstrofo y guion. Se guardan recortados y con la
   inicial en mayúscula (`juan  pérez` → `Juan Pérez`). 400 `Escribe el nombre.`
   / `Escribe el apellido.` / `El nombre solo puede tener letras.`
8. `roomId` debe ser una sala con al menos un puesto activo: si no, 400 `Esa
   sala no tiene puestos de admisión activos.`
9. **Repetido:** si en esa sala ya hay hoy una persona con el mismo nombre
   (sin tildes ni mayúsculas) esperando o llamada → 409 `already_waiting`
   con ese turno. Con `confirmDuplicate: true` se registra igual.
10. El turno nace `WAITING`, con código diario del servicio Admisiones
    (`ADM-001`…), `arrivedAt` = ahora, `registeredBy` = el usuario.
11. Editar (nombre o sala) y anular: solo mientras espera. Cambiar de sala
    **conserva su hora de llegada** (su lugar). El portero solo los suyos; la
    admisionista, los de sus salas; el administrador, todos.

**Llamar** (D2)

12. La fila de una sala: sus turnos de admisión `WAITING` de hoy, por
    `arrivedAt`. Cualquier admisionista con puesto en esa sala la atiende.
13. "Llamar siguiente" y "Llamar a esta persona" siguen las reglas de la
    ventanilla (SPEC-28): cierran como atendido el turno abierto del puesto,
    `openTicketId` evita el doble toque (409 `stale_screen`), un puesto con el
    turno abierto de otra admisionista → 409 `Ese puesto lo está usando Ana.`
13b. **Orden (D8):** por defecto se llama **siempre por orden de llegada**
    ("Llamar siguiente"). Solo quien tenga la llave
    `action:admissions-free-order` (el administrador siempre) puede llamar a
    cualquiera de la fila ("su decisión"); sin ella → 403 `Tu usuario llama por
    orden de llegada.` Llamar a alguien que no es el primero queda en el
    registro (`fueraDeOrden: true`).
14. Repetir, atendido y no se presentó: como SPEC-28, solo el turno de su
    puesto.
15. El barrido de fin de jornada (SPEC-16) cierra también estos turnos.

**Televisor y voz** (D5, D6)

16. Un televisor muestra las casillas de los puestos **de su sala**, siempre,
    aunque su "Qué muestra" no incluya Admisiones. Los puestos de otra sala
    **no** salen en él, aunque muestre todo. La cartelera del personal sigue
    viéndolo todo.
17. La casilla y el `ticket.called` de un puesto llevan **siempre** el nombre
    de la persona (`patientName`), aunque la columna Paciente esté apagada.
18. La voz dice siempre el nombre y la frase del servicio Admisiones
    (`Juan Pérez, admisiones, puesto uno`), aunque las piezas generales no
    incluyan al paciente. Un televisor de publicidad (SPEC-35) no lo recibe.
19. Los turnos de admisión salen en Historial, Reportes y Estadísticas como el
    servicio Admisiones, sin cambios en esas rutas.

**Registro:** `ADMISION_REGISTRADA`, `ADMISION_EDITADA`, `ADMISION_ANULADA`,
`ADMISION_LLAMADA` (`fueraDeOrden: true|false`), `PUESTO_CREADO`,
`PUESTO_ACTUALIZADO`, `PUESTO_BORRADO`, y los de usuarios con el rol y la sala.

## Decisiones

Decididas por el dueño (2026-12-11):

- **D1:** se **quita el rol Operador**. Los roles del negocio son
  Administrador, Admisionista y Portero. El portero **por ahora** solo
  registra (podrá ampliarse). Que la admisionista registre es **opcional**:
  con portero, la institución la deja solo llamando; sin portero, también
  registra.
- **D2:** la fila es **de la sala**; cualquier admisionista de esa sala llama.
- **D3:** se registra **solo nombre y apellido** (más la sala).
- **D4:** la admisionista sin sala fija **elige sala y puesto al entrar**.
- **D5:** el televisor de una sala muestra **solo** las admisiones de su sala.
- **D6:** el televisor muestra el **nombre** y la voz lo dice con el puesto.

- **D7:** las cuentas de Operador que ya existen pasan a **Admisionista** con
  sus mismas secciones y contraseña.
- **D8:** se llama **por orden de llegada**. Llamar a quien ella decida es
  **opcional por admisionista**: una llave de acción que el administrador le
  activa. Sin la llave, solo "Llamar siguiente".

## Sin cambios / fuera de alcance

- La ventanilla anónima (SPEC-28) sigue igual para los demás servicios de fila
  compartida; el servicio Admisiones **no** sale en "Entregar turno" ni en
  "Ventanilla" (tiene su propio flujo).
- Imprimir comprobante, motivo de la visita, documento: no (D3).
- Que la persona se registre sola (kiosco): no.
- Pasar una persona de admisiones a un médico: no.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `scripts/sql/spec36-roles.sql` | Renombrar el enum, `PORTER`, columnas nuevas |
| `src/auth/interfaces/user-role.ts`, `sections.ts` | Roles nuevos, `roles[]`, secciones de admisiones, portero fijo |
| `src/auth/entities/user.entity.ts`, `src/users/**` | `roomId`, DTOs, `GET /users/roles`, política de permisos |
| `src/offices/entities/office.entity.ts`, `src/services/**` | `roomId`, `isAdmissions`, servicio automático |
| `src/rooms/**` | Puestos (`/rooms/:id/desks`, `/desks/:id`), `desks` en `GET /rooms` |
| `src/admissions/**` (nuevo) | Registrar, fila de la sala, llamar, editar, anular |
| `src/tickets/entities/ticket.entity.ts` | `roomId`, `registeredBy`, `patientFirstName` |
| `src/screen-filter/**`, `src/board/**` | Casillas de puestos por sala, nombre siempre (reglas 16–17) |
| `src/settings/helpers/voice.ts` | Nombre siempre para Admisiones (regla 18) |
| `src/realtime/**` | `admissions.changed`, el portero en el canal |
| Todas las rutas con `OPERATOR` | `ADMISSIONS` |

## Para el frontend

Prioridad del dueño: **lo más fácil de usar y la mejor experiencia posible**.
Al verificar se entrega un prompt completo (`docs/prompts/SPEC-36-frontend.md`)
con estas pantallas y estos principios:

**Principios para todas las pantallas**

- Una pantalla, una tarea. El botón principal es grande, de un color fuerte y
  siempre en el mismo lugar.
- Todo se puede hacer con el teclado (Enter para registrar, atajos para
  llamar) y con el dedo en una tablet (zonas de toque de 48 px o más).
- Nada se recarga a mano: el canal en vivo (`admissions.changed`) actualiza
  filas y conteos.
- Los errores se escriben en lenguaje de la persona, junto al campo, y nunca
  se pierde lo escrito.
- Cada acción que se puede deshacer muestra un aviso con **Deshacer** unos
  segundos (anular un registro recién hecho).

**1. Usuarios (administrador):** crear usuario con **tres tarjetas de rol**
grandes (Administrador / Admisionista / Portero) con ícono y una línea de qué
hace cada uno. Si es Admisionista o Portero, aparece "¿Dónde opera?" con las
salas como tarjetas (nombre + piso) y la opción "No tiene sala fija". Para la
Admisionista, dos interruptores claros con su explicación:
- **"También registra personas"**: encendido por defecto si el negocio no
  tiene porteros activos, apagado si los tiene ("Hay 2 porteros registrando:
  ella solo llamará").
- **"Puede llamar en cualquier orden"**: apagado por defecto ("Si está
  apagado, siempre llama por orden de llegada").
El resto de sus secciones quedan en "Opciones avanzadas"; el Portero no
muestra secciones. Un aviso explica que los Operadores pasaron a Admisionista.

**2. Salas (administrador):** cada sala suma un bloque "Puestos de admisión"
con chips "Puesto 1, Puesto 2" y un botón "+ Puesto" (número sugerido el
siguiente libre). Se ve quién está en cada puesto ahora y cuántas personas
esperan.

**3. Registrar persona (portero y admisionista):** pensada para hacerse en
menos de 5 segundos.
- Dos campos grandes, **Nombre** y **Apellido**, con foco automático en
  Nombre; Enter pasa a Apellido y Enter otra vez registra.
- La sala como **tarjetas grandes** (nombre, piso, "5 esperando"), con su sala
  ya elegida y recordando la última usada. Con una sola sala, no se pregunta.
- Al registrar: aviso verde "Juan Pérez → Laboratorio (Piso 2). Hay 3 antes."
  con **Deshacer**; el formulario queda limpio y con el foco en Nombre para el
  siguiente.
- Repetido (409): un diálogo claro "Juan Pérez ya está esperando en
  Laboratorio desde las 9:12. ¿Registrarlo otra vez?" con [No] y [Sí,
  registrar].
- Abajo, "Mis registros de hoy" con su estado en vivo (Esperando · 3.º,
  Llamado al puesto 1, Atendido) y, mientras espera, Editar y Anular.

**4. Admisiones (admisionista):**
- Primera vez: elegir puesto con tarjetas (si no tiene sala fija, primero la
  sala). Se recuerda; un chip arriba "Laboratorio · Puesto 1" permite cambiar.
- En el centro, la **persona actual** en grande (nombre, cuánto esperó) con
  **Repetir llamado**, **Atendido** y **No se presentó**.
- Un botón enorme **Llamar siguiente** que muestra a quién va a llamar
  ("Llamar siguiente: María Gómez"). Atajo: barra espaciadora.
- A un lado, la **fila de la sala** en vivo (nombre, minutos de espera, quién
  lo registró) con Editar/Anular. El botón "Llamar" en cada fila **solo
  aparece si `freeOrder`** (D8); si no, la fila es de solo lectura y se
  entiende que el orden es de llegada.
- El formulario de "Registrar persona", plegable, **solo si `canRegister`**;
  si no, la pantalla es solo para llamar.
- Fila vacía: un estado vacío amable ("No hay nadie esperando. Te avisamos
  cuando llegue alguien.") y un sonido suave opcional al llegar alguien.

**5. Televisor:** sin cambios de configuración: la casilla del puesto muestra
el **nombre en grande** y "Admisiones · Puesto 1".

## Criterios de aceptación

1. Migración: los `OPERATOR` quedan `ADMISSIONS` con sus secciones y entran
   igual; `OPERATOR` ya no se acepta.
2. Crear Admisionista y Portero con y sin sala; el portero solo entra a
   registrar (las demás rutas → 403) y pedirle otra sección → 400. Una
   admisionista sin `admission-register` no puede registrar (403) pero sí
   llamar.
3. El primer puesto crea el servicio Admisiones con su frase de voz; número
   repetido → 400; `GET /rooms` trae `desks` y `admissionsWaiting`.
4. Registrar: nombre normalizado, código `ADM-…`, posición; sala sin puestos →
   400; repetido → 409 y con `confirmDuplicate` → 201.
5. Editar y cambiar de sala conservando la hora; anular; el portero no toca lo
   ajeno; ya llamado → 409.
6. Dos admisionistas en la misma sala: cada "siguiente" llama a una persona
   distinta; doble toque → 409 `stale_screen`; puesto ocupado → 409. Sin la
   llave, llamar a una persona concreta → 403; con la llave, se llama y
   queda `fueraDeOrden` en el registro.
7. El televisor de la sala recibe `ticket.called` con el nombre aunque su
   "Qué muestra" no incluya Admisiones; el de otra sala no; la voz dice el
   nombre y el puesto.
8. `admissions.changed` llega al canal del personal (también al portero).
9. Otro negocio → 404. `npm run build`, `npm run lint` y `npm test` sin
   errores; regresión de ventanilla (SPEC-28) y televisores (SPEC-30/35).

## Progreso

- [x] Decisiones del dueño (D1–D8)
- [x] Aprobación del dueño (2026-12-11)
- [x] Migración de roles y columnas (`scripts/sql/spec36-roles.sql` en la base local; columnas por `synchronize`)
- [x] Roles, secciones y usuarios con sala
- [x] Puestos de admisión en salas
- [x] Registrar, editar, anular
- [x] Fila de la sala y llamar
- [x] Televisor, cartelera y voz
- [x] Verificación contra la API
- [x] Prompt para el frontend (`docs/prompts/SPEC-36-frontend.md`)

## Resultado

Verificada el 2026-12-11.

- **En vivo: 65/65** comprobaciones contra la API local (negocio `prueba`):
  roles y `OPERATOR` rechazado, usuarios con y sin sala, portero limitado,
  puestos (servicio y frase automáticos, número repetido, desactivar con
  historial), registrar/repetido/editar/cambiar de sala/anular, dos
  admisionistas en la misma sala (`stale_screen`, puesto ocupado, llave de
  orden libre, 403 sin ella), televisores por sala con SSE real (nombre y voz
  en el de su sala; nada en el de otra), `admissions.changed` al portero y no
  a los TV, otro negocio → 404. Registro: `ADMISION_*` y `PUESTO_*`;
  `ADMISION_LLAMADA` solo se guarda fuera de orden.
- **Regresión:** SPEC-35 21/21 (televisores, ventanilla y voz por SSE).
- **Unitarias:** 18 nuevas; 379/379 en total. `build` y `lint` limpios.
- Base local: 106 operadores → admisionistas (respaldo previo `pg_dump` en el
  scratchpad de la sesión).
- Script: `verify-spec36.mjs` (scratchpad de la sesión).

**v3 (ajustes al implementar, sin cambiar el alcance):**

- `tickets.patientFirstName` (nueva) para devolver nombre y apellido por
  separado sin adivinar con nombres compuestos.
- `PATCH /desks/:id` acepta también `roomId` (mover el puesto, regla 6).
- El repetido (regla 9) mira a quien espera, está llamada o en atención.
- `AdmissionTicket` suma `calledAt` y `closedAt`; `status` puede ser
  `IN_SERVICE`.
- La voz dice el número del puesto en cifras ("puesto 3", Piper lo lee) y el
  nombre con el formato de Ajustes → Voz (corto: nombre y primer apellido).
- `GET /users/roles` suma `usesRoom`. `GET /admissions/options` suma `mine`
  por sala y por puesto.
- Llamar a una persona concreta sin la llave se permite si es la primera de la
  fila (es lo mismo que "Llamar siguiente").
- El servicio Admisiones no puede pasar a "por cita" ni borrarse mientras
  tenga puestos.
