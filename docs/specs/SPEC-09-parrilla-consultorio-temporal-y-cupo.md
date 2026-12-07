# SPEC-09 — Parrilla del día, consultorio temporal y cupo

Estado: verificada (2026-12-07, v1, aprobada por el dueño). Alcance: módulo 5 de `docs/MIGRACION.md`,
parte 2 de 3. La **parrilla del día** de Citas (una columna por médico, una
fila por franja, y lo que no cabe en "fuera de horario"), las **jornadas de
hoy**, el **consultorio temporal** ("solo por unos días"), el **cambio
definitivo** de consultorio desde Citas y el **cupo** (hasta 2 médicos por
puerta y jornada). Completa los ganchos que SPEC-06 y SPEC-08 dejaron con
nombre: `officeOfDay`, `planOfficeMove` y `ensureCanChangeService`.

Origen en el monolito: `app/api/turnos/agenda/horario/route.ts`,
`app/api/turnos/consultorio-temporal/{route,[id]/route}.ts`,
`app/api/turnos/profesionales/[id]/{consultorio-temporal,consultorio-habitual}/route.ts`,
`app/api/turnos/profesionales/jornadas/route.ts` (solo el `GET`),
`lib/turnos/{consultorio-temporal,asignar-consultorio-temporal,cupo-de-consultorio,cambiar-consultorio-habitual,editar-ficha-profesional,mensaje-de-movimiento,prisma-asignaciones-consultorio}.ts`,
`lib/turnos/prisma-repository.ts` (`horarioDelDia`, `jornadasDelDia`,
`profesionalesDelDia`, `contarCitasPorProfesional`, `cerrarTemporal`,
`cambiarHabituales`), `lib/turnos/tiempo.ts` (`franjasDeJornada`,
`atiendeEnJornada`, `bloqueDeCita`), modelo `AsignacionTemporalConsultorio`.
Pruebas: `tests/{horario-citas,consultorio-temporal,cancelar-temporal,cupo-de-consultorio,consultorio-habitual,jornada-de-hoy}.test.mjs`.

## Problema

Con SPEC-08 ya se agendan citas, pero la sección Citas no tiene su vista
principal: la parrilla del día por médico y hora. Además el personal no puede
mover a un médico de consultorio por unos días (vacaciones de otro, una puerta
dañada) sin tocar su ficha, y nada impide que tres médicos con pacientes queden
en la misma puerta a la misma jornada.

## Solución

```
GET  /appointments/schedule?date=      → parrilla (citas + médicos del día + ajustes)
POST /professionals/:id/temporary-office → plan del cupo → 201 | 409 (choque) | 400
POST /professionals/:id/usual-office     → plan del cupo (serializable) → 200 | 409 | 400
PATCH /professionals/:id { officeId }    → el mismo plan del cupo antes de guardar
```

El **consultorio del día** de un médico es el de su temporal vigente ese día
o, si no tiene, el habitual (`officeId` de la ficha). Las citas no guardan
consultorio: mover al médico mueve a todos sus pacientes.

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Monolito | Notas |
| --- | --- | --- | --- | --- |
| `TemporaryOfficeAssignment` (`temporary_office_assignments`) | `id` | uuid | `id` | |
| | `businessId` | uuid, FK `CASCADE` | — | del token |
| | `professionalId` | uuid, FK `CASCADE` | `profesionalId` | |
| | `officeId` | uuid, FK `CASCADE` | `moduloId` | |
| | `startDate` | text `AAAA-MM-DD` | `desde` | día local del negocio, inclusive |
| | `endDate` | text `AAAA-MM-DD` | `hasta` | inclusive; se **recorta** al cancelar uno ya empezado |
| | `reason` | text ≤ 200, nullable | `motivo` | |
| | `createdBy` | uuid | `creadoPor` | |
| | `createdAt` | timestamptz | `creadoEn` | decide cuál manda si dos se solapan |
| | `cancelledAt` | timestamptz, nullable | `canceladaEn` | |
| | `cancelledBy` | uuid, nullable | `canceladaPor` | |

Índices: (`businessId`, `startDate`, `endDate`), (`businessId`, `professionalId`).
Sin tablas nuevas para la parrilla ni el cupo: se calculan.

### Contrato de API

El negocio sale del token; las fechas son días locales del negocio. La llave
`action:change-professional` es la de SPEC-08 (ADMIN siempre la tiene).

| Verbo | Ruta | Quién | Cuerpo / query | Respuesta |
| --- | --- | --- | --- | --- |
| GET | `/api/appointments/schedule` | sección `appointments` o `agenda` | `?date=` (obligatoria) | la parrilla (abajo) |
| GET | `/api/professionals/shifts-today` | sección `professionals` | — | `{ date, shifts: [{ professionalId, shift }] }` |
| GET | `/api/professionals` | (la de SPEC-06) | `?date=` nuevo, opcional | cada médico suma `dayOffice` (abajo) |
| GET | `/api/office-assignments` | llave **y** `appointments` o `agenda` | `?date=` (sin ella, hoy) | temporales vigentes ese día, con `label` (`solo hoy` / `solo este día` / `hasta el DD/MM`) |
| POST | `/api/professionals/:id/temporary-office` | llave **y** `appointments` o `agenda` | `{ officeId, from, to, reason?, onConflict? }` | 201 `{ assignments, message }` · 409 `{ conflicts }` |
| POST | `/api/office-assignments/:id/cancel` | llave **y** `appointments` o `agenda` | — | `{ assignment, change: 'cancelled' \| 'trimmed' \| 'none' }` |
| GET | `/api/professionals/:id/usual-office` | llave **y** `professionals` | — | `{ temporaries }`: sus temporales de hoy en adelante |
| POST | `/api/professionals/:id/usual-office` | llave **y** `professionals` | `{ officeId, onConflict?, cancelTemporaries?: uuid[] (≤ 50) }` | `{ cancelled, message }` · 409 `{ conflicts }` |
| PATCH | `/api/professionals/:id` | (la de SPEC-06) | `onConflict?` nuevo | 409 `{ conflicts }` si el `officeId` nuevo choca |

`onConflict` es `swap` (intercambiar) o `continue` (moverlo igual). El 409 va
en el formato de Nest con un campo más:
`{ statusCode: 409, error: 'Conflict', message: 'El consultorio elegido ya lo usa otro médico en esa jornada.', conflicts: [{ id, name, shift, patients }] }`.

**Parrilla** (`GET /appointments/schedule`):

```
{ date, appointmentMinutes,
  blocks: [ { shift: 'MORNING' | 'AFTERNOON', label, from, to,
              rows:    [{ time: 'HH:MM', bookable }],
              columns: [{ professionalId, name, serviceId, service, officeId, office,
                          officeService, temporary, appointments }],
              cells:   { '<professionalId>|HH:MM': [cita, …] } } ],
  outsideHours: [cita, …] }
```

Cada `cita` es la de SPEC-08 más `cannotMoveReason` (texto o `null`),
`previousProfessionalName` y `reassignedByName`.

**`dayOffice`** (solo con `?date=`): `{ id, name, temporary, until }` o `null`;
`officeId`/`office` siguen siendo el habitual.

### Reglas de negocio

**Consultorio del día** (`consultorio-temporal.ts`)

1. Un temporal **cubre** un día si no está cancelado y `startDate ≤ día ≤ endDate`.
   Si dos del mismo médico se solapan, manda el de `createdAt` más reciente.
   Sin temporal, el habitual; sin habitual, `null`.
2. Ese consultorio del día es el que cuenta en **todo** lo de SPEC-08 que mira
   el consultorio (`officeOfDay`): si el médico atiende (regla 2 de SPEC-08),
   listado, búsqueda, médicos destino. Un médico con su habitual desactivado
   pero movido a uno en uso **atiende** ese día.

**Parrilla del día** (`horarioDelDia`)

3. `date` obligatoria y válida (`Indica la fecha en formato AAAA-MM-DD.`).
   Cualquier día, también pasados: es lectura.
4. Solo médicos que **atienden** ese día (con su consultorio del día) y de
   servicios `BY_PROFESSIONAL`. Las citas de los que no atienden no salen ni
   en celdas ni en "fuera de horario" (no se borran). Canceladas, nunca.
5. **Franjas** de cada jornada: desde su inicio, cada `appointmentMinutes`,
   mientras la consulta **quepa completa** antes del fin (con 12 min: 07:00,
   07:12, …; una que se pasaría del cierre no se ofrece). Son las filas
   `bookable: true`.
6. **Filas extra**: la hora exacta de cada cita que no es franja abre su
   propia fila (`bookable: false`). Así caben las citas del reporte a las
   7:09 y las que quedaron al cambiar la duración de la consulta.
7. **Jornada del día de cada médico**: la que se deduce de las horas de sus
   citas de ese día (`shiftFromTimes`, ya existe). La hora del almuerzo se
   reparte con `bloqueDeCita`: del que ese día es de tarde, tarde; si no,
   mañana.
8. **Columnas**: un médico sale en una jornada si su ficha la cubre
   (`FULL_DAY` sale en las dos) **o** si ese día tiene citas en ella. Orden:
   por nombre de servicio, número de consultorio del día y nombre del médico.
   `appointments` cuenta sus citas de **esa** jornada (0 si no tiene).
   `temporary` dice si está en un consultorio temporal ese día.
9. **Celdas**: cada cita va en la celda de su médico y su hora; dos pacientes
   a la misma hora con el mismo médico van los dos en la misma celda.
10. **Fuera de horario**: toda cita viva de un médico que atiende y que no cayó
    en ninguna celda, por hora. No se pierde nada.
11. `cannotMoveReason`: el motivo de SPEC-08 regla 9 por el estado de la cita
    (`ATTENDED`, `CANCELLED`); el caso `ARRIVED` con turno ya llamado llega con
    el módulo 6.
12. Lo que atiende cada médico (programas y especialidades) **no** va en la
    parrilla: el frontend ya lo tiene con `GET /programs/by-professional` y
    `GET /specialties/by-professional` (SPEC-05/06).

**Jornadas de hoy**

13. `GET /professionals/shifts-today`: solo **hoy** del negocio (el monolito
    ignora `?fecha=`), deducida de las citas no canceladas. El médico sin
    citas hoy no aparece. Recalcular la jornada **habitual** desde las citas
    (`POST /profesionales/jornadas`) va con la carga, en SPEC-10, que es quien
    la usa.

**Consultorio temporal** (`asignar-consultorio-temporal.ts`)

14. Validación: `from`/`to` días que existan; `reason` ≤ 200 recortado
    (vacío → `null`). En orden:
    - `from` anterior a hoy → 400 `No se puede cambiar el consultorio de un día que ya pasó.`
    - `to < from` → 400 `La fecha final no puede ser antes del día elegido.`
    - `to > from + 366 días` → 400 `El plazo es mayor a un año: para eso cambia el consultorio habitual en Profesionales.`
15. El médico debe existir en el negocio y estar activo (otro negocio → 404;
    inactivo → 400 `El profesional indicado no existe o está inactivo.`). El
    destino debe existir en el negocio (404) y estar **en uso**: consultorio y
    su servicio activos (mismos mensajes de SPEC-08 regla 2).
16. Si el médico ya está en ese consultorio **todos** los días del plazo → 400
    `El médico ya está en ese consultorio todo el plazo.`
17. **Cupo** (reglas 22–24) contra los médicos que algún día del plazo están
    en el destino (por habitual o por otro temporal), con jornada de ficha que
    se cruza, contando sus citas no canceladas **del plazo**.
18. Con `swap`: cada médico con pacientes del destino recibe un temporal al
    consultorio del que sale el pedido (el del día `from`), mismo plazo. Si el
    pedido no tiene consultorio → 400 `X no tiene consultorio para intercambiar.`
    Todo en una transacción: entran todos o ninguno.
19. Respuesta con `message` (`mensajeDeMovimiento`):
    `Se movió a X con sus 5 pacientes al Consultorio 3 de Odontología, hasta el 12/12, intercambiado con Y.`
    (`(sin pacientes en ese plazo)` / `con su 1 paciente`; `solo hoy` /
    `solo el DD/MM` / `hasta el DD/MM` / `de forma definitiva`). El aviso de
    "paciente en atención" del monolito llega con el módulo 6.

**Cancelar un temporal** (`decidirCancelacionTemporal`)

20. No reescribe días pasados: ya cancelado → `change: 'none'` (200, sin
    auditar); `endDate < hoy` → 400 `Ese cambio de consultorio ya terminó: no hay nada que cancelar.`;
    empezó antes de hoy → se **recorta** `endDate` a ayer (`trimmed`); si no,
    se cancela entero (`cancelled`, con quién y cuándo). Escritura
    condicionada (sin cancelar y mismo `endDate`): de dos cancelaciones a la
    vez solo una cambia algo y solo esa se audita. Id de otro negocio → 404.

**Cambio definitivo** (`cambiar-consultorio-habitual.ts`)

21. Cambia el `officeId` de la ficha de hoy en adelante, por el mismo camino
    que la ficha (deja `fixedOffice = true`, como SPEC-06). Destino en uso
    (regla 15). Mismo habitual → 400
    `Ese ya es su consultorio habitual. Si hoy está en otro, cancela el cambio temporal.`
    El cupo mira el **habitual** de los demás médicos activos (un temporal
    ajeno se acaba solo) y sus citas no canceladas **de hoy en adelante**.
    `swap` da a cada ocupante con pacientes el habitual que se deja.
    `cancelTemporaries`: solo temporales del propio médico de hoy en adelante;
    uno que no lo sea → 400
    `Uno de los cambios temporales elegidos ya no está vigente o no es de este médico. Vuelve a abrir la ventana.`
    Se cancelan con la regla 20. Habituales y cancelaciones en **una**
    transacción `SERIALIZABLE` con el plan decidido dentro (dos cambios a la
    vez: uno falla, nunca dos médicos de más sin aviso; el fallo de
    serialización → 409 `Otra persona acaba de mover a un médico. Vuelve a intentarlo.`).

**Cupo** (`cupo-de-consultorio.ts`; completa `planOfficeMove` de SPEC-06)

22. Hasta **2** médicos por consultorio en jornadas que se cruzan (`FULL_DAY`
    se cruza con todo; mañana y tarde no se cruzan). **Solo ocupa la puerta
    quien tiene pacientes** en el plazo: uno sin citas no estorba.
23. Ocupantes con pacientes: 0 → se mueve; 2 o más → 400
    `En ese consultorio ya atienden X y Y con pacientes en esa jornada. No cabe un tercer médico: elige otro consultorio.`
    (aunque venga `onConflict`); 1 → sin `onConflict` **409** con
    `conflicts` (nombre, jornada y cuántos pacientes); con `continue` se
    mueve solo el pedido; con `swap`, reglas 18/21.
24. **Ficha** (`PATCH /professionals/:id` con `officeId` distinto): antes de
    guardar nada se **prevé** el cupo (regla 21) con el médico como queda
    (activo si la edición lo reactiva, con la jornada nueva). Un choque → 409
    sin haber guardado nada. Un médico que queda inactivo no ocupa puerta: se
    guarda sin preguntar.

**Cambio de servicio con citas** (completa `ensureCanChangeService` de SPEC-06)

25. Cambiar el servicio de un médico con citas `SCHEDULED` de hoy en adelante
    → 400 `X tiene citas programadas en Y. Atiéndelas o cancélalas antes de cambiarle el servicio.`
    (Y = su servicio actual).

**Auditoría**

26. `CONSULTORIO_TEMPORAL_ASIGNADO` por cada temporal creado (de = consultorio
    del día `from` antes del cambio, a, plazo, motivo);
    `CONSULTORIO_TEMPORAL_CANCELADO` (de, plazo, `cancelled`/`trimmed`, y
    `motivo: 'cambio_definitivo'` cuando lo cancela el definitivo); el
    definitivo registra `PROFESIONAL_ACTUALIZADO` por cada ficha movida, con
    los nombres de consultorio legibles como en SPEC-06. Los eventos ya existen
    en la lista blanca de SPEC-03.

## Sin cambios / fuera de alcance

- Paciente en atención al mover, `cannotMoveReason` por el turno y mover el
  turno con la cita → módulo 6.
- Avisos en vivo a la fila y al televisor al mover a un médico → módulo 8.
- Ocupación de consultorios de hoy y unificar consultorios → después del módulo 6.
- Recalcular la jornada habitual, carga del reporte, alias y purga → SPEC-10.
- El orden fino de consultorios del monolito (`orden-consultorios.ts`): aquí,
  servicio + número + nombre.

## Para el frontend

- **Citas → parrilla**: `GET /api/appointments/schedule?date=`. Pestañas
  mañana/tarde con `blocks`; filas con `rows` (las `bookable: false` son
  horas de citas fuera de franja: mostrarlas, pero no ofrecer agendar ahí);
  celdas por `'<professionalId>|HH:MM'`; un panel "Fuera de horario" con
  `outsideHours`. La columna muestra `office` y una marca si `temporary`.
- **Cambiar consultorio** (botón con la llave `action:change-professional`):
  "Solo por unos días" → `POST /api/professionals/:id/temporary-office`;
  "Definitivo" (solo con Profesionales) → primero
  `GET /api/professionals/:id/usual-office` para ofrecer cancelar sus
  temporales (el vigente hoy marcado por defecto) y luego `POST`. Si responde
  **409**, mostrar `conflicts` ("X atiende ahí con N pacientes") y reintentar
  con `onConflict: 'swap'` o `'continue'`, o cancelar. Mostrar `message` al
  terminar.
- **Tarjetas de temporales**: `GET /api/office-assignments?date=` con su
  `label`; "Cancelar" → `POST /api/office-assignments/:id/cancel`.
- **Profesionales**: el `PATCH` puede responder 409 igual que arriba (reenviar
  con `onConflict`). `GET /api/professionals?date=` para ver dónde está cada
  uno ese día; `GET /api/professionals/shifts-today` para la jornada de hoy.
- Errores: 400 con mensaje en español, 403, 404, 409, 429.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/office-assignments/**` | Nuevo módulo: entidad, DTOs, service (temporal, cancelar, definitivo), controller (`office-assignments`), `helpers/{office-of-day,office-capacity,move-message}.ts` + unitarias |
| `src/appointments/helpers/schedule.ts` | Nuevo: franjas, reparto en celdas, filas extra, fuera de horario (puro) + unitarias |
| `src/appointments/appointments.service.ts` | `schedule()`; `officeOfDay` con los temporales; contar citas por médico en un plazo |
| `src/appointments/appointments.controller.ts` | `GET schedule` |
| `src/professionals/**` | `?date=` con `dayOffice`, `shifts-today`, rutas `temporary-office` y `usual-office`, `onConflict` en el `PATCH`; completa `planOfficeMove` y `ensureCanChangeService` |
| `docs/MIGRACION.md` | Módulo 5: SPEC-09; glosario (`TemporaryOfficeAssignment`, `onConflict`, `dayOffice`) |

## Criterios de aceptación

1. Parrilla de un día sin citas: franjas de los ajustes (de 15 en 15, de
   07:00 a 11:45 con mañana 07:00–12:00), cada médico en su jornada, el de día
   completo en las dos, sin médicos de ventanilla.
2. Una cita a las 07:09 abre su fila `bookable: false`; dos a la misma hora
   con el mismo médico salen juntas; la cancelada libera la celda; cambiar
   `appointmentMinutes` no saca a nadie (lo que no cae va a `outsideHours`).
3. Médico de mañana con citas de tarde ese día: tiene columna en la tarde.
4. Médico desactivado: sin columna y sin sus citas; al reactivarlo vuelven.
5. Temporal de hoy: `GET /professionals?date=hoy` da el destino en
   `dayOffice` y el habitual intacto; la parrilla lo muestra `temporary`;
   después del plazo vuelve solo al habitual. Con su habitual desactivado y
   movido a uno en uso, se le puede agendar ese día.
6. Temporal: día pasado, fin antes del inicio, plazo > 1 año, destino
   desactivado, mismo consultorio todo el plazo → 400.
7. Cupo: destino con un médico **sin** citas → entra directo; con uno con
   citas → 409 con nombre y pacientes; `continue` → 201 un temporal; `swap` →
   201 dos temporales; con dos con citas → 400 aunque se mande `onConflict`.
8. Cancelar: de hoy → `cancelled`; empezado ayer → `trimmed` (ayer queda en
   el temporal, hoy en el habitual); dos veces → la segunda `none`; ya
   terminado → 400.
9. Definitivo: cambia la ficha (y `fixedOffice`); choca igual que el temporal
   pero contra el habitual; cancela el temporal elegido; uno ajeno → 400; sin
   la sección `professionals` → 403.
10. `PATCH /professionals/:id` hacia un consultorio con un médico con citas →
    409 y la ficha **no** cambió; con `onConflict` → 200.
11. Cambiar de servicio a un médico con citas `SCHEDULED` de hoy en adelante → 400.
12. Otro negocio → 404 en todas las rutas con id; la parrilla de A no trae
    médicos ni citas de B.
13. `build`, `lint`, unitarias, e2e y regresión de SPEC-06 y SPEC-08.

## Progreso

> Se marca cada paso al terminarlo, no al final.

- [x] Aprobada por el dueño
- [x] Helpers puros (consultorio del día, cupo, mensaje, franjas y parrilla) + unitarias
- [x] Entidad `temporary_office_assignments`
- [x] `officeOfDay` real en citas y `GET /professionals?date=`
- [x] Parrilla `GET /appointments/schedule` y `shifts-today`
- [x] Temporal: crear, listar, cancelar
- [x] Definitivo y cupo en el `PATCH` de la ficha
- [x] Cambio de servicio con citas
- [x] Verificación contra Postgres local
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-07 contra Postgres local: **72/72** comprobaciones en
vivo con dos negocios de prueba (`s09a-*`, `s09b-*`, quedan en la base local),
`build`, `lint`, 115 unitarias (22 de esta spec) y e2e. Regresión: SPEC-06
75/75 y SPEC-08 64/64.

| Criterio | Resultado |
| --- | --- |
| 1. Parrilla vacía: franjas de los ajustes, cada médico en su jornada, día completo en las dos | ✅ |
| 2. Hora fuera de franja abre fila `bookable: false`; la cancelada libera celda y fila | ✅ (dos pacientes en la misma celda y `outsideHours`: unitarias) |
| 3. Médico de mañana con citas de tarde tiene columna en la tarde | ✅ unitaria (a mano no se le puede agendar de tarde) |
| 4. Médico desactivado: sin columna ni citas; vuelven al reactivarlo | ✅ |
| 5. Temporal: `dayOffice`, habitual intacto, `temporary` en la parrilla, vuelve al habitual; habitual apagado + temporal en uso → se agenda ese día | ✅ |
| 6. Día pasado, fin antes del inicio, > 1 año, destino desactivado, ya está ahí → 400 | ✅ |
| 7. Cupo: sin citas entra; 409 con ocupantes; `continue`; `swap`; dos con citas → 400 | ✅ |
| 8. Cancelar: `cancelled`, `trimmed` hasta ayer, `none`, ya terminado → 400 | ✅ (el "empezado ayer" se preparó con SQL) |
| 9. Definitivo: ficha y `fixedOffice`, 409/400, cancela el temporal elegido, ajeno → 400, sin Profesionales → 403 | ✅ |
| 10. `PATCH` de la ficha: 409 sin guardar, `continue`, `swap` muda al ocupante | ✅ |
| 11. Cambiar de servicio con citas programadas → 400 | ✅ |
| 12. Otro negocio → 404 y listados separados | ✅ |
| 13. build, lint, unitarias, e2e, regresión SPEC-06/08 | ✅ |

Notas:

- Sin cambio de contrato; solo campos de más: `GET /office-assignments` trae
  también `professional` y `office` (nombres) y `GET …/usual-office` marca con
  `current` el temporal vigente hoy (el que la ventana marca por defecto).
- La auditoría guarda ids de consultorio (`from`, `to`), como el monolito; el
  definitivo y el `swap` de la ficha registran `PROFESIONAL_ACTUALIZADO` con
  `origin: 'office_move'` y los nombres legibles.
- La regresión de SPEC-08 tenía una preparación que pasaba de servicio a un
  médico con citas; la regla 25 ahora lo impide (es lo esperado), así que esa
  preparación se hizo con SQL.
- El `swap` desde la ficha guarda la ficha y después muda a los otros, en
  pasos separados (como el monolito: el "a medias" ahí se acepta). El
  definitivo de Citas sí va entero en una transacción serializable.
