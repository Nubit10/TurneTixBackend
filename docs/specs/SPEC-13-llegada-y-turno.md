# SPEC-13 — Llegada del paciente y turno en la fila del médico

Estado: verificada (2026-12-08, v1; aprobada el 2026-12-08: D1 sin prioridad,
D2 `POST /appointments/:id/arrival`). Alcance: módulo 6, parte 1/3. Crea los
turnos (`tickets`) y la llegada. *(Nota 2026-12-08: llamar y cerrar pasó a
SPEC-15 y el fin de jornada a SPEC-16; SPEC-14 es la entrada del médico con
PIN.)* Llamar, repetir, atendido y ausente van en
SPEC-14; el cierre automático y el fin de jornada, en SPEC-15. La entrada del
médico con PIN es el módulo 7; el aviso en vivo, el módulo 8.

## Problema

Hoy la cita se agenda y se ve en la pantalla Citas, pero cuando el paciente
llega no pasa nada: no hay turno, ni código para dictarle, ni fila del médico.
Es el paso del flujo del día que une la agenda con el llamado:

```
cita SCHEDULED ──(admisiones registra la llegada)──► cita ARRIVED + turno WAITING
                                                     en la fila de su médico
```

Fuente de verdad: `registrarLlegada`, `generarTurnoDeLaCita`,
`siguienteCodigo`, `comprobanteDeLlegada` (`lib/turnos/prisma-repository.ts`),
`lib/turnos/reglas-fila.ts`, `ordenAtencion` (`lib/turnos/estadisticas.ts`),
`turno-vigente.ts`, y las pruebas `orden-fila`, `turnos-flujo`,
`llegada-desde-agenda`, `turno-vigente-de-cita`.

## Solución

### Modelo de datos

Tabla nueva `tickets` (glosario: Turno → `Ticket`). Se crean desde ya las
columnas que usarán SPEC-14 y 15, para no migrar la tabla dos veces.

| Campo | Tipo | Notas |
| --- | --- | --- |
| `id` | uuid | |
| `businessId` | uuid FK | |
| `code` | varchar(16) | `PREFIJO-001`. Único por (`businessId`, `date`, `code`) |
| `serviceId` | uuid FK `RESTRICT` | |
| `status` | enum `TicketStatus` | `WAITING`, `CALLED`, `IN_SERVICE`, `ATTENDED`, `ABSENT`, `CANCELLED` (EN_ESPERA, LLAMADO, EN_ATENCION, ATENDIDO, AUSENTE, CANCELADO) |
| `date` | varchar(10) | `AAAA-MM-DD` en la zona del negocio (el de la cita) |
| `queueKey` | timestamptz null | Puesto en la fila (regla 3). Null sin cita |
| `appointmentId` | uuid FK null `SET NULL` | |
| `professionalId` | uuid FK null `SET NULL` | |
| `appointmentAt` | timestamptz null | Hora de la cita, copiada |
| `patientName` | varchar null | Copiado de la cita (solo pantallas con sesión) |
| `officeId` | uuid FK null `SET NULL` | Se llena al llamar (SPEC-14) |
| `calledBy`, `calledAt`, `firstCalledAt`, `servedAt`, `timesCalled`, `closedBy`, `closedAt`, `autoClosed` | | Para SPEC-14/15; aquí nacen vacíos (`timesCalled` 0, `autoClosed` false) |
| `arrivedAt` | timestamptz | Hora de admisión: se fija UNA vez y es la misma que entra en `queueKey` |

Índices: (`businessId`, `date`, `status`), (`businessId`, `date`,
`professionalId`, `status`), (`appointmentId`).

Decisión D1 (2026-12-08): **sin prioridad**. No hay columna `priority`; si
un negocio la pide, spec propia con la forma de marcarla.

### Contrato de API

| Verbo | Ruta | Permiso | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/appointments/:id/arrival` | sección `arrivals`, `appointments` **o** `agenda` | — | 201 `{ ticket, receipt, alreadyRegistered }` | 400, 404, 409 |
| GET | `/api/tickets/:id/receipt` | las mismas | — | 200 `receipt` | 404 |

Decisión D2 (2026-12-08): `POST /appointments/:id/arrival`.

`ticket`:

```json
{ "id": "uuid", "code": "C-007", "status": "WAITING", "date": "2026-12-09",
  "serviceId": "uuid", "professionalId": "uuid", "appointmentId": "uuid",
  "appointmentTime": "07:10", "arrivedAt": "2026-12-09T11:52:00Z", "late": false }
```

`receipt` (lo que admisiones le dicta al paciente, como el monolito):

```json
{ "ticketId": "uuid", "code": "C-007", "service": "Consulta externa",
  "professional": "ANA GÓMEZ", "professionalId": "uuid",
  "officeId": "uuid", "office": "CONS 03- CONSULTA EXTERNA", "officeNumber": 3,
  "appointmentTime": "07:10", "patientName": "JUAN PÉREZ",
  "ticketStatus": "WAITING", "late": false, "ahead": 2 }
```

`office` es el del turno si ya lo llamaron; si no, el consultorio **del día**
del médico (temporal o habitual). `ahead`: cuántos turnos en espera de su
médico van antes que él (regla 4).

### Reglas de negocio

1. **Solo citas de hoy y vivas.** La cita es del negocio (si no, 404 "La cita
   indicada no existe."). `CANCELLED` → 400 "La cita fue cancelada.". De otro
   día → 400 "Esta cita no es de hoy, es del AAAA-MM-DD. Solo se puede
   registrar la llegada el mismo día de la cita." ("hoy" en la zona del
   negocio). `ATTENDED` → 400 "Esta cita ya registró la llegada del paciente.".
2. **El médico tiene que atender** (activo, con servicio y consultorio del
   día activos: `whyNotAttending` de SPEC-09) → si no, 400 con el mismo
   motivo. Mejor que admisiones se entere con el paciente delante.
3. **Puesto en la fila (`queueKey`), fijado UNA vez al llegar, sin
   tolerancia:**
   - A tiempo (admisión ≤ hora de la cita): `queueKey` = hora de la cita. El
     de las 7:10 que llegó a las 6:40 no le gana al de las 7:00 que llegó a
     las 6:50.
   - Tarde: perdió su cita. `queueKey` = 1 ms después del mayor entre su
     llegada y la clave del último tardío que espera en esa fila. Va detrás de
     todos los que llegaron a tiempo, también de los admitidos a tiempo
     después de él.
   - El sistema **nunca** rechaza una llegada por tardía.
4. **Orden de la fila del médico** (`ticketOrder`): primero los que llegaron a
   tiempo y luego los tardíos; dentro de cada grupo por `queueKey` (o
   `createdAt` si falta); a igual clave, por código con orden numérico. Solo
   turnos `WAITING` de **hoy** (los de ayer no se arrastran).
5. **Código del turno:** prefijo del servicio de la cita + `-` + número de 3
   cifras (más si pasa de 999), que **reinicia cada día** y es por negocio.
   Sale del **mayor** del prefijo ese día + 1 (no de contar), bajo un candado
   de transacción por (negocio, día, prefijo): dos llegadas simultáneas no
   sacan el mismo.
6. **Todo o nada y sin duplicar:** dentro de una transacción, con el candado
   del médico (el mismo que usarán sus llamados), la cita pasa a `ARRIVED`
   **solo si** sigue `SCHEDULED` con el mismo médico y la misma hora; luego
   nace el turno `WAITING`. Si no avanzó:
   - otra petición registró la llegada → 201 con su turno y
     `alreadyRegistered: true` (el reintento de una respuesta perdida no crea
     otro turno);
   - la cita cambió de médico u hora en medio → 409 "La cita cambió de
     profesional o de hora mientras registrabas la llegada. Búscala de nuevo y
     vuelve a registrarla.".
   - Una cita ya `ARRIVED` con turno → 201 con ese turno y
     `alreadyRegistered: true`.
7. **Turno vigente de una cita:** el más reciente que no esté `CANCELLED`; si
   todos lo están, `CANCELLED`.
8. **Auditoría:** `citas.llegada.registrada` (identificador: el código; detalle:
   cita y médico) solo la primera vez. Como en el monolito, no está en la
   lista de eventos que se guardan (SPEC-03): se emite y no se guarda.

### Lo que esto enciende en el módulo 5

Los ganchos que SPEC-08/09/10 dejaron esperando turnos:

9. **Cambiar de profesional** una cita `ARRIVED`: se puede si su turno sigue
   `WAITING`, y el turno se va con ella **conservando su código y su
   `queueKey`** (cambia `professionalId` y `serviceId`). Si ya lo llamaron →
   400 "Ya fue llamado por X; no se puede mover." (`whyNotChangeProfessional`
   ya tiene los textos; hoy recibe `null`).
10. **Cancelar o mover de hora** una `ARRIVED` sigue rechazado (ya está).
11. **Agenda en tarjetas** (`GET /appointments/schedule`): cada cita trae
    `ticket: { id, code, status, late } | null` (el vigente) y su
    `cannotMoveReason` real.
12. **Carga del reporte:** `patientsInRoomToday` cuenta los turnos de hoy del
    médico en `WAITING`, `CALLED` o `IN_SERVICE` (como `enSala` del monolito).

## Sin cambios / fuera de alcance

- Llamar, repetir, rellamar, atendido, ausente: SPEC-14. Cierre automático y
  fin de jornada: SPEC-15.
- Turno de ventanilla (fila compartida) y su fila: fuera de alcance
  (`PRODUCT.md`: el negocio no lo usa). `QueueMode.SHARED` no genera turnos.
- La fila del médico con nombres solo la verá el médico (módulo 7). Aquí no
  hay ruta que la liste; `ahead` del comprobante sale de ella.
- Aviso en vivo a la fila y voz: módulos 8 y 10.
- Deshacer una llegada: el monolito no lo ofrece en su API.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/tickets/entities/ticket.entity.ts` | Nuevo |
| `src/tickets/interfaces/ticket-status.ts` | Nuevo |
| `src/tickets/helpers/queue.ts` (+ `.spec.ts`) | Nuevo. `queueKeyOnArrival`, `missedAppointment`, `ticketOrder`, `nextCode`, `currentTicketOf` (puros) |
| `src/tickets/tickets.service.ts` | Nuevo. `registerArrival`, `receipt`, `waitingAhead`, `patientsInRoom`, `currentTickets`, `moveWithAppointment` |
| `src/tickets/tickets.controller.ts` | Nuevo. `GET tickets/:id/receipt` |
| `src/tickets/tickets.module.ts` | Nuevo |
| `src/appointments/appointments.controller.ts` | `POST :id/arrival` |
| `src/appointments/appointments.service.ts` | `ticketToMove` real, `ticket` en la agenda, mover el turno al cambiar de profesional |
| `src/appointment-imports/import-catalog.service.ts` | `patientsInRoomToday` real |

## Criterios de aceptación

1. Llegada a tiempo → 201, cita `ARRIVED`, turno `WAITING` con código
   `PREFIJO-001`, `queueKey` = hora de la cita, `late: false`.
2. Segunda llegada a la misma cita (y dos simultáneas) → mismo turno,
   `alreadyRegistered: true`, un solo turno en la base.
3. Código: 001, 002… por prefijo y día; otro negocio con el mismo prefijo
   empieza en 001; 20 llegadas simultáneas no repiten código.
4. Orden: 7:00, 7:10, 7:20 llegando en orden cruzado salen por hora de cita;
   el tardío queda detrás de todos los a tiempo, también de los admitidos
   después; entre tardíos manda el orden de admisión (`ahead` lo refleja).
5. Errores: cita de otro negocio 404; cancelada, de otro día, ya atendida,
   médico desactivado → 400 con su texto.
6. Cambiar de profesional una `ARRIVED` en espera mueve el turno con su código;
   uno llamado (puesto a `CALLED` por SQL) → 400.
7. La agenda muestra el turno de la cita; `GET tickets/:id/receipt` de otro
   negocio → 404.
8. Permisos: con `arrivals`, `appointments` o `agenda` sí; sin ellas 403.
9. `npm run build`, `npm run lint` y unitarias sin errores.

## Progreso

- [x] Aprobación del dueño (D1 sin prioridad, D2 `POST /appointments/:id/arrival`)
- [x] Entidad, enum y módulo
- [x] Helpers puros + unitarias
- [x] Servicio, rutas y ganchos del módulo 5
- [x] build, lint, unitarias; verificación contra la base

## Para el frontend

- **Registrar llegada** (admisiones, pantalla Citas y Agenda): `POST
  /api/appointments/:id/arrival`, sin cuerpo. 201 `{ ticket, receipt,
  alreadyRegistered }`. Mostrar el comprobante: código grande, consultorio,
  médico, hora de la cita, "N pacientes antes" (`ahead`) y "Llegó tarde" si
  `late`. Con `alreadyRegistered: true`, avisar "Ya tenía su llegada
  registrada" y mostrar el mismo comprobante.
- `GET /api/tickets/:id/receipt`: volver a mostrar el comprobante.
- `POST /api/appointments/search`: cada cita de hoy trae `ticketCode` y
  `ticket`; el botón se oculta si la cita no está `SCHEDULED` y se deshabilita
  con `cannotAdmitReason`.
- `GET /api/appointments/schedule`: cada cita trae `ticket` (código y estado)
  y `cannotMoveReason` real.
- Errores: 400 (cancelada, de otro día, ya atendida, médico que no atiende),
  404, 409 (la cita cambió en medio: volver a buscarla). Mostrar `message`.

## Resultado

Verificada el 2026-12-08 contra la base local: 26/26 en vivo (negocios
`s13a-mxfb0ujz` y `s13b-mxfb0ujz`, citas de hoy cargadas con el reporte) y
11 unitarias de la fila (79 con las de citas, consultorios y carga).
Cubre: llegada a tiempo (C-001, `queueKey` = hora de la cita, comprobante con
consultorio del día y `ahead`), reintento y dos llegadas simultáneas (un solo
turno), códigos por prefijo, 20 llegadas simultáneas sin repetir código, otro
negocio empieza en 001, orden 23:30/23:40/23:50 y los tardíos detrás por
admisión, errores (otro negocio 404, cancelada, otro día, ya atendida, médico
desactivado sin turno), cambio de profesional que mueve el turno con su código
y rechazo si ya fue llamado (estado puesto por SQL), turno en la agenda y en la
búsqueda, comprobante ajeno 404, permisos por sección.

Desviaciones: la hora de admisión va en `arrivedAt` (no en `createdAt`) para
fijarla en el mismo instante que `queueKey`. `patientsInRoomToday` de la carga
quedó conectado a los turnos, pero su caso (destino fuera de uso con pacientes
en sala) no se probó en vivo.
