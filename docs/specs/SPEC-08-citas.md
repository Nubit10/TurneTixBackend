# SPEC-08 — Citas: agendar, mover, cancelar y buscar

Estado: verificada (2026-12-06, v2, aprobada por el dueño: `date` + `time` locales). Alcance: módulo 5 de `docs/MIGRACION.md`,
parte 1 de 3. La **cita** como entidad y lo que el personal hace con ella a
mano: agendarla, reprogramarla, cancelarla, pasarla a otro profesional y
buscarla por documento. La parrilla del día, el consultorio temporal y la
carga del reporte vienen en las partes 2 y 3 (ver "Fuera de alcance").

Origen en el monolito: `app/api/turnos/agenda/{route,[id]/route,medicos-destino/route}.ts`,
`app/api/turnos/citas/{route,[id]/profesional/route}.ts`,
`lib/turnos/prisma-repository.ts` (`listarCitas`, `crearCita`, `cancelarCita`,
`reprogramarCita`, `cambiarProfesionalDeCita`, `validarFranjaDeCita`,
`conCupoRespaldado`, `exigirQueAtienda`, `buscarCitasPorDocumento`,
`otrasCitasDelPaciente`), `lib/turnos/{cita-transiciones,cambio-de-profesional,profesional-atiende,documento,tiempo}.ts`,
modelo `Cita`, índice `citas_cupo_manual_unico`. Pruebas:
`tests/{agenda-citas,cita-a-mano,agenda-de-quien-no-atiende,nueva-cita-de-hoy,buscador-agenda}.test.mjs`.

> v2 (al implementar, sin cambiar el contrato): el cambio de profesional
> también avisa si el cupo manual del destino ya está dado (antes daba 500 en
> el monolito); borrar un servicio con solo citas canceladas da un aviso
> propio; la llave se llama `action:change-professional`; `createdAt` y
> `updatedAt` de la cita van con zona horaria.

## Partición del módulo 5

| Parte | Spec | Qué |
| --- | --- | --- |
| 1 | **SPEC-08** (esta) | Entidad cita; agendar, reprogramar, cancelar, cambiar profesional, buscar por documento, médicos destino |
| 2 | SPEC-09 | Parrilla del día (`horarioDelDia`, jornadas del día, fuera de horario) + **consultorio temporal** y **cupo** (pendientes de SPEC-06): el cupo cuenta las citas de cada médico, por eso va después |
| 3 | SPEC-10 | Carga diaria del reporte (XML/Excel, plan, resultado, alias de consultorio, médicos creados por la carga) y **purga** |
| — | módulo 6 | **Registrar la llegada**: crea el turno, así que va con turnos |

## Problema

Hoy no hay citas: el personal no puede agendar a un paciente, ni moverlo de
hora o de médico, ni cancelarlo, y admisiones no tiene dónde buscarlo por su
documento. Todo lo demás del turnero (parrilla, llegada, fila del médico) se
apoya en la cita.

## Solución

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Monolito | Notas |
| --- | --- | --- | --- | --- |
| `Appointment` (`appointments`) | `id` | uuid | `id` | |
| | `businessId` | uuid | — | del token |
| | `patientDocument` | text | `documentoPaciente` | **normalizado** al guardar (regla 3) |
| | `documentType` | text, nullable | `tipoDocumento` | solo lo llena la carga (SPEC-10) |
| | `patientName` | text 3–80 | `nombrePaciente` | |
| | `professionalId` | uuid, FK `RESTRICT` | `profesionalId` | |
| | `serviceId` | uuid, FK `RESTRICT` | `servicioId` | el del médico al agendar o mover |
| | `startsAt` | timestamptz | `horaCita` | el instante |
| | `date` | text `AAAA-MM-DD` | `fecha` | el día **en la zona horaria del negocio**, calculado al guardar |
| | `status` | enum `SCHEDULED`, `ARRIVED`, `ATTENDED`, `CANCELLED` | `estado` (`PROGRAMADA`, `PRESENTADO`, `ATENDIDA`, `CANCELADA`) | partida `SCHEDULED` |
| | `origin` | enum `MANUAL`, `IMPORT` | `origen` | |
| | `procedure`, `cups` | text, nullable | `procedimiento`, `cups` | los llena la carga |
| | `createdBy` | uuid, nullable | `creadaPor` | |
| | `originalStartsAt` | timestamptz, nullable | `horaCitaOriginal` | la **primera** hora, no la anterior |
| | `rescheduleCount` | int, 0 | `vecesReprogramada` | |
| | `rescheduledAt`, `rescheduledBy`, `rescheduleReason` | | `reprogramada*`, `motivoReprogramacion` | |
| | `cancelledAt`, `cancelledBy`, `cancelReason` | | `cancelada*`, `motivoCancelacion` | |
| | `reportProfessionalId` | uuid, nullable, sin FK | `profesionalReporteId` | el médico con que vino del reporte |
| | `previousProfessionalId` | uuid, nullable, sin FK | `profesionalAnteriorId` | |
| | `reassignedAt`, `reassignedBy`, `reassignReason` | | `reasignada*`, `motivoReasignacion` | |
| | `importId` | uuid, nullable | `cargaId` | la FK llega con SPEC-10 |
| | `createdAt`, `updatedAt` | | | |

Índices:

- **Único `appointment_of_day`** (`businessId`, `date`, `patientDocument`,
  `professionalId`, `startsAt`), canceladas incluidas: es lo que hará inocuo
  volver a subir el mismo reporte (SPEC-10).
- **Único parcial `appointments_manual_slot`** (`businessId`, `date`,
  `professionalId`, `startsAt`) `WHERE origin = 'MANUAL' AND status <> 'CANCELLED'`:
  la garantía de verdad de que un cupo no se entrega dos veces a mano. Es
  parcial a propósito: el reporte del negocio sí cita a dos pacientes a la
  misma hora con el mismo médico.
- Normales: (`businessId`, `date`), (`businessId`, `date`, `professionalId`),
  (`businessId`, `patientDocument`).

### Contrato de API

El negocio sale del token. Las horas entran como **día y hora locales del
negocio** (`date` `AAAA-MM-DD` + `time` `HH:MM`), no como instante ISO: así el
frontend no hace cuentas de zona horaria. La respuesta trae las dos formas.

| Verbo | Ruta | Quién | Cuerpo / query | Respuesta |
| --- | --- | --- | --- | --- |
| GET | `/api/appointments` | sección `appointments` o `agenda` | `?date=` (sin ella, hoy) `&professionalId=` `&serviceId=` | citas del día sin canceladas, solo de médicos que atienden, por hora |
| POST | `/api/appointments` | `appointments` o `agenda` | `{ patientDocument, patientName, professionalId, date, time }` | la cita |
| PATCH | `/api/appointments/:id/reschedule` | `appointments` o `agenda` | `{ date, time, professionalId?, reason? }` | la cita |
| POST | `/api/appointments/:id/cancel` | `appointments` o `agenda` | `{ reason? }` | la cita |
| POST | `/api/appointments/:id/change-professional` | llave `action:change-professional` (ADMIN siempre) **y** `appointments` o `agenda` | `{ professionalId, reason }` | la cita |
| GET | `/api/appointments/target-professionals` | la misma que el cambio | `?date=` | `[{ serviceId, service, professionals: [{ id, name, office, shift }] }]` |
| POST | `/api/appointments/search` | `arrivals` o `appointments` | `{ document }` | `{ today: [...], upcoming: [...] }` |

La búsqueda va por **POST** a propósito: el documento del paciente no viaja en
la URL (los proxys la escriben en sus registros).

Cada cita se responde como `{ id, patientDocument, documentType, patientName,
professionalId, serviceId, date, time, startsAt, status, origin, procedure,
cups, createdAt, createdBy, originalStartsAt, rescheduleCount, rescheduledAt,
rescheduleReason, cancelledAt, cancelReason, previousProfessionalId,
reassignedAt, reassignReason }`. En `search.today` se suma
`cannotAdmitReason` (texto o `null`) y `ticketCode` (`null` hasta el módulo 6).

### Reglas de negocio

1. **Validación de campos**: documento 4–20 (`Ingresa al menos 4 dígitos del documento.`),
   nombre 3–80 recortado (`Ingresa el nombre del paciente.`), `date` un día
   que exista (`Indica una fecha que exista, en formato AAAA-MM-DD.`), `time`
   `HH:MM` estricto, `professionalId` uuid, motivos ≤ 200 recortados.
2. **Médico que atiende** (`exigirQueAtienda`, `profesional-atiende.ts`): no se
   agenda, reprograma ni pasa una cita a un médico inactivo, sin servicio, de
   servicio desactivado o cuyo consultorio esté desactivado o sea de un
   servicio desactivado. Mensajes del monolito, p. ej.
   `El consultorio Consultorio 3 está desactivado.` /
   `El servicio Odontología está desactivado.` / `El profesional está inactivo.`
   El consultorio que cuenta es el **del día** (en esta spec, el habitual;
   SPEC-09 suma el temporal en un método con nombre). Un id de otro negocio → 404.
3. **Documento normalizado** (`normalizarDocumento`): mayúsculas, fuera puntos,
   espacios y guiones, y fuera el tipo cuando va delante como palabra aparte
   (`CC 1.067.890.123` → `1067890123`; `AB123456` queda igual). Se guarda así y
   se busca así. Vacío tras normalizar → 400.
4. **Servicio por profesional**: el servicio del médico debe tener fila por
   profesional; si es compartida → 400
   `X atiende por ventanilla (orden de llegada), así que no lleva profesionales asignados.`
5. **Franja** (`validarFranjaDeCita`, la misma al agendar y al reprogramar):
   - Un día anterior a hoy (del negocio) → 400 `El AAAA-MM-DD ya pasó. Elige la fecha de hoy o una posterior.`
     Una hora ya pasada **de hoy** sí se acepta (el paciente que llega tarde).
   - La hora debe caer dentro de una jornada de los ajustes (SPEC-07), al
     minuto, con el fin excluido (a las 12:00 la mañana ya cerró) → si no, 400
     `Las 12:30 p. m. están fuera de la jornada. Se agenda de 7:00 a. m. a 12:00 p. m. y de 1:00 p. m. a 5:00 p. m.`
   - La jornada del médico manda, pero **las citas que ya tiene ese día
     suman** (nunca restan): al médico de mañana que ese día tiene pacientes
     de tarde se le puede agendar de tarde. Si no → 400
     `X atiende en la jornada de la mañana y el AAAA-MM-DD no tiene pacientes en la otra, así que no se le puede agendar a las 14:00.`
     Para deducir de qué lado cae una cita del almuerzo se usa la regla
     `bloqueDeCita` del monolito.
   - Ese minuto ya ocupado por otra cita viva del médico (sin contar la misma
     cita al reprogramar) → 400 `X ya tiene un paciente a las 09:00. Elige otra hora.`
   - La carrera entre dos operadores la cierra el índice parcial; su choque se
     traduce al mismo mensaje.
6. **Agendar a un paciente que ya tuvo esa cita cancelada** (mismo día,
   documento, médico y hora): se **reactiva** esa fila (vuelve a `SCHEDULED`,
   `MANUAL`, con el nombre nuevo y sin datos de cancelación), escritura
   condicionada a que siga cancelada. Si esa misma cita está viva → 400
   `Este paciente ya tiene registrada una cita con X a las 09:00 de ese día. Elige otra hora.`
7. **Cancelar**: solo una cita `SCHEDULED`. Avisos (`cita-transiciones.ts`):
   `ARRIVED` → `El paciente ya registró su llegada; no se puede cancelar.`;
   `CANCELLED` → `Esta cita ya estaba cancelada.`; `ATTENDED` →
   `Esta cita ya fue atendida; no se puede cancelar.` La fila no se borra:
   quedan quién, cuándo y el motivo. Escritura condicionada al estado; si otro
   la cambió en medio se relee y se dice qué pasó, o
   `Otra persona acaba de cambiar esta cita. Vuelve a abrirla para ver cómo quedó.`
   Todos estos son **400**, como en el monolito.
8. **Reprogramar**: solo `SCHEDULED` (`ARRIVED` →
   `Este paciente ya registró su llegada y su cita generó turno, así que no se puede mover. Agéndale una cita nueva.`,
   `CANCELLED` → `La cita fue cancelada; no se puede reprogramar.`, `ATTENDED`
   → `La cita ya fue atendida; no se puede reprogramar.`). Pasa por las reglas
   2, 4 y 5 con el médico nuevo si se manda. Guarda `originalStartsAt` solo la
   primera vez, sube `rescheduleCount`, recalcula `date` y toma el servicio
   del médico. Condicionada al estado como al cancelar.
9. **Cambiar de profesional** (`cambio-de-profesional.ts`): conserva la hora
   (viene del reporte) y **no** pasa por la regla 5; sí por la 2.
   - Mismo médico → 400 `La cita ya es de ese profesional.`; motivo de 3 a 200
     caracteres (`Escribe el motivo del cambio de profesional.`).
   - `ATTENDED` → `El paciente ya fue atendido; no se puede mover.`;
     `CANCELLED` → `La cita está cancelada; no se puede mover.`;
     `ARRIVED` se puede solo si su turno sigue en espera (y el turno se va con
     él, conservando su código). Eso llega con el módulo 6: queda el método
     con nombre `ticketToMove`. Hasta entonces una cita `ARRIVED` no existe.
   - Guarda `previousProfessionalId`, y en `reportProfessionalId` el médico con
     que vino del reporte (el actual si nunca se movió). Toma el servicio del
     médico nuevo. Si el destino ya tiene a ese paciente a esa hora → 400
     `X ya tiene a este paciente a esa hora; no se puede mover allí.`; si la
     cita es manual y el destino ya dio ese cupo a mano → 400
     `X ya tiene un paciente a las 09:00; no se puede mover allí.` (v2)
10. **Médicos destino**: los que atienden, agrupados por servicio, con su
    consultorio y la jornada de ese día (la deducida de sus citas; sin citas,
    la de su ficha). Sin el orden fino de consultorios del monolito: por
    nombre de servicio y de médico.
11. **Listado**: sin `date` es hoy (nunca la historia entera); sin canceladas;
    oculta las citas de los médicos que no atienden (regla 2), sin borrarlas:
    al reactivar el consultorio vuelven a verse.
12. **Búsqueda por documento**: `today` son las del día de hoy sin canceladas,
    con `cannotAdmitReason` si el médico no atiende
    (`…; esta cita no se puede admisionar.`); `upcoming` son las `SCHEDULED`
    de días **posteriores**, solo para informar al que se equivocó de día.
13. **Auditoría**: `CITA_CREADA`, `CITA_REPROGRAMADA` (hora anterior y nueva,
    veces, motivo), `CITA_CANCELADA` (motivo), `CITA_REASIGNADA` (de, a,
    motivo). **Sin nombre ni documento del paciente** en el detalle: el id
    basta.
14. **Catálogo** (completa los métodos con nombre de SPEC-04): borrar un
    servicio con citas no canceladas → 400
    `X tiene citas agendadas. Cancélalas o desactiva el servicio.`; pasarlo a
    ventanilla con citas `SCHEDULED` → 400
    `X tiene N cita(s) agendada(s) que quedarían sin doctor. Atiéndelas o cancélalas antes de pasarlo a ventanilla.`
    El `RESTRICT` de las FK cubre la carrera; si solo quedan citas
    canceladas → 400 `X tiene citas en su historial; desactívalo en lugar de borrarlo.` (v2).
    Los profesionales no se borran
    (solo se desactivan) y desactivar un servicio, consultorio o médico **no**
    lo impiden sus citas: solo se ocultan (regla 11).

> Decisión tomada (2026-12-06): el cuerpo lleva `date` + `time` locales, no un
> instante ISO como el monolito: así el frontend no calcula la
> zona horaria del negocio.

## Sin cambios / fuera de alcance

- **Parrilla del día** (`/agenda/horario`), jornadas del día, "fuera de
  horario", franjas sugeridas y el filtro por servicio del consultorio →
  SPEC-09, con el **consultorio temporal** y el **cupo**.
- **Carga diaria** del reporte, `documentType`/`procedure`/`cups`, alias de
  consultorio y **purga** → SPEC-10.
- **Registrar la llegada** (`ARRIVED`, turno, comprobante) y mover el turno al
  cambiar de profesional → módulo 6.
- Avisos en vivo a la agenda del médico → módulo 8.
- La simulación de pruebas del monolito (`/admin/pruebas`) no se migra.

## Para el frontend

- **Citas / Agenda**: `GET /api/appointments?date=` para la lista;
  `POST /api/appointments` para agendar; `PATCH …/:id/reschedule` para mover;
  `POST …/:id/cancel` para cancelar (motivo opcional).
- **Cambiar profesional**: botón visible solo con la llave
  `action:change-professional` (o ADMIN); `GET …/target-professionals?date=` para el
  selector y `POST …/:id/change-professional`.
- **Admisiones**: `POST /api/appointments/search` con `{ document }`; mostrar
  `today` (y su `cannotAdmitReason`) y, aparte, `upcoming` como aviso.
- Errores: 400 con el mensaje en español, 403, 404, 429.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/appointments/**` | Nuevo módulo: entidad, enums, DTOs, service, controller, `helpers/{document,shift-of-hour,appointment-transitions,attends,local-time}.ts` + pruebas unitarias |
| `src/services/services.service.ts` | Completa `ensureCanBeDeleted` y `ensureQueueModeCanChange` con las citas |
| `docs/MIGRACION.md` | Módulo 5 partido; glosario (`Appointment`, `ARRIVED`, `reportProfessionalId`) |

## Criterios de aceptación

1. Agendar en una hora libre deja `SCHEDULED`, `MANUAL`, con el servicio del
   médico, `date` del negocio y el documento normalizado.
2. Día pasado → 400; hora ya pasada de hoy → 200; fuera de jornada → 400 con
   los rangos; médico de mañana por la tarde → 400, salvo que ese día ya
   tenga pacientes de tarde.
3. Mismo minuto del mismo médico → 400; dos POST simultáneos al mismo cupo →
   un 200 y un 400.
4. Médico inactivo, de servicio o consultorio desactivado → 400 con el motivo;
   y sus citas no salen en el listado.
5. Cancelar `SCHEDULED` → 200 con quién y motivo, y libera el cupo; cancelar
   dos veces → 400. Volver a agendar al mismo paciente a esa hora reactiva la
   fila (mismo `id`).
6. Reprogramar guarda la hora original la primera vez y suma las veces; una
   cancelada → 400.
7. Cambiar de profesional: sin la llave → 403; mismo médico o sin motivo →
   400; a uno que no atiende → 400; válido → 200 con el anterior guardado.
8. Búsqueda: `CC 1.234.567` encuentra la cita de `1234567`; las de otros días
   futuros salen en `upcoming`, las pasadas no.
9. Un id de otro negocio → 404; el listado de A no trae citas de B.
10. Un servicio con citas no se borra ni pasa a ventanilla (400).
11. `build`, `lint`, unitarias, e2e y la regresión de SPEC-04/06.

## Progreso

- [x] Aprobada por el dueño
- [x] Helpers (documento, hora local, jornada, transiciones, atiende) + unitarias
- [x] Entidad e índices
- [x] Agendar, listar, reprogramar, cancelar
- [x] Cambiar profesional y médicos destino
- [x] Búsqueda por documento
- [x] Servicio con citas: borrar y pasar a ventanilla
- [x] Verificación contra Postgres local
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-06 contra Postgres local: **64/64** comprobaciones en
vivo con dos negocios de prueba (borrados después), regresión de SPEC-05
(63/63) y SPEC-06 (75/75), `build`, `lint`, unitarias (17 de esta spec) y e2e.

| Criterio | Resultado |
| --- | --- |
| 1. Agendar: `SCHEDULED`, `MANUAL`, servicio del médico, día del negocio, documento normalizado | ✅ (09:00 en Bogotá = 14:00Z) |
| 2. Día pasado, hora pasada de hoy, fuera de jornada, la otra jornada salvo pacientes ese día | ✅ |
| 3. Mismo minuto → 400; dos a la vez → 201 + 400 | ✅ |
| 4. Médico, servicio o consultorio que no atiende → 400; se ocultan y vuelven | ✅ |
| 5. Cancelar, cancelar dos veces, reactivar la misma fila | ✅ |
| 6. Reprogramar: hora original la primera vez, veces, cancelada → 400 | ✅ |
| 7. Cambiar profesional: 403 sin llave o sin Citas/Agenda, 400s, 200 con el anterior; médicos destino | ✅ |
| 8. Búsqueda: documento escrito de otra forma, `upcoming`, `cannotAdmitReason` | ✅ |
| 9. Otro negocio → 404; listados separados; super admin → 403 | ✅ |
| 10. Servicio con citas: ni se borra ni pasa a ventanilla | ✅ |
| 11. build, lint, unitarias, e2e, regresión SPEC-05/06 | ✅ |

Hallado al verificar: las columnas `createdAt`/`updatedAt` que crea
`@CreateDateColumn` en el resto de tablas son `timestamp` sin zona y el
driver las lee corridas por la zona del servidor; en `appointments` ya van
con zona. Las demás tablas quedan como están (ver AGENTS, siguiente paso).
