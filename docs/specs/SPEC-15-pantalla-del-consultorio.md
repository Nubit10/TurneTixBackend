# SPEC-15 — Pantalla del consultorio: su fila, su agenda y los llamados

Estado: verificada (2026-12-08, v2; aprobada el 2026-12-08: D1 sin tabla del llamado anterior, D2 rutas `/doctor/desk` + `/doctor/tickets/:id/<acción>`, D3 cola sin red fuera). Alcance: módulo 6, parte 2/3, y módulo 7,
parte 2. v2: un turno ajeno da 404 también al llamarlo (la regla 7
contradecía a la 19). Lo que el médico ve y hace desde su consultorio con la sesión de
SPEC-14: su fila y su agenda del día; llamar al siguiente, llamar a uno de la
fila, repetir, volver a llamar, atendido, ausente y confirmar un "sin
confirmar". El cierre automático por fin de jornada es SPEC-16; el aviso en
vivo a televisores y pantallas, el módulo 8.

## Problema

SPEC-13 pone al paciente en la fila de su médico y SPEC-14 deja entrar al
médico con su PIN, pero el médico todavía no puede hacer nada: no ve a quién
tiene, no puede llamarlo ni cerrar su turno. Sin esto el turno nace y se queda
en `WAITING` para siempre.

```
WAITING ──llamar──► CALLED ──atendido──► ATTENDED      (cita ATTENDED)
                      │   └──ausente───► ABSENT        (cita sigue ARRIVED)
                      ├──repetir──► CALLED (timesCalled + 1)
                      └──llamar al siguiente──► ATTENDED automático ("sin confirmar")
ABSENT / ATTENDED ──volver a llamar (hoy, dentro de su jornada)──► CALLED
ATTENDED automático ──confirmar: sí vino / no vino──► ATTENDED / ABSENT
```

Fuente de verdad: `app/api/consultorio/route.ts`,
`app/api/consultorio/llamar-siguiente`, `app/api/consultorio/turnos/[turnoId]/{llamar,llamar-de-la-fila,repetir,atendido,ausente,confirmar-cierre}`,
`lib/turnos/{reglas-llamado,reglas-cierre,reglas-recuperacion,reglas-confirmacion-cierre,llamado-de-la-fila,agenda-profesional,cierre-fin-de-jornada,rastro-llamado,efectos-del-cierre}.ts`,
`lib/consultorio/acciones-de-la-fila.ts` y en el repositorio `llamar`,
`llamarDentroDeTransaccion`, `llamarPaciente`, `rellamarDentroDeTransaccion`,
`repetirLlamado`, `cerrarTurno`, `corregirCierreAutomatico`,
`confirmarCierreAutomatico`, `agendaProfesional`, `pendientesDeHoy`. Pruebas:
`turnos-flujo`, `llamado-de-la-fila`, `llamar-tardio`,
`reglas-de-cierre-en-el-rellamado`, `rellamado-otro-consultorio`,
`acciones-de-la-fila`, `vista-agenda-consultorio`, `orden-fila`.

## Solución

### Modelo de datos

`tickets` (SPEC-13) ya trae las columnas del llamado y del cierre. Se añaden
las del **rellamado**, que guardan el cierre que tenía el turno antes de
volver a llamarlo (rastro; cerrar el turno de nuevo no las borra):

| Campo | Tipo | Notas |
| --- | --- | --- |
| `recallOrigin` | varchar(20) null | `ABSENT`, `AUTO_CLOSED` o `ATTENDED_MANUAL` (monolito `origenRellamado`) |
| `previousClosedAt` | timestamptz null | `cerradoEnAnterior` |
| `previousClosedBy` | text null | `cerradoPorAnterior` |
| `recalledAt` | timestamptz null | `horaRellamado` |

Columnas existentes que se usan aquí: `officeId` (desde dónde lo llamaron),
`calledBy` (el id del médico: no tiene cuenta), `calledAt` (último llamado, se
pisa al repetir), `firstCalledAt` (primero, nunca se toca), `timesCalled`,
`servedAt` (hora de atención, solo `ATTENDED`), `closedAt`, `closedBy`,
`autoClosed`.

`closedBy` es texto: el id del médico que cerró, vacío en el cierre
automático de "siguiente" y `system:end-of-day` en el de fin de jornada
(SPEC-16). Así se distinguen los dos "sin confirmar" sin otra columna.

Decisión D1 (2026-12-08): **no se crea** la tabla `llamados_anteriores_rellamado`
del monolito (solo la leía "Retroceder", que el monolito quitó). El rellamado
queda en las cuatro columnas de arriba y en el evento `TURNO_RECUPERADO`.

`IN_SERVICE` (EN_ATENCION) sigue en el enum pero ninguna acción del
consultorio lo pone, igual que en el monolito: "abierto" es `CALLED` o
`IN_SERVICE`.

### Contrato de API

Todas con el token del médico (`DoctorSessionGuard`, SPEC-14) y bajo
`/api/doctor`. El negocio y el médico salen de la sesión, nunca de la URL ni
del cuerpo. Cada acción (no el `GET`) cuenta como actividad de la sesión.

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/api/doctor/desk?date=AAAA-MM-DD` | — | 200 `desk` | 400, 401 |
| POST | `/api/doctor/tickets/next` | `{ openTicketId, confirmedFor? }` | 200 `{ ticket }` | 400, 401, 404, 409 |
| POST | `/api/doctor/tickets/:id/call` | `{ openTicketId, confirmedFor? }` | 200 `{ ticket, alreadyApplied }` | 400, 401, 404, 409 |
| POST | `/api/doctor/tickets/:id/repeat` | `{ timesCalledSeen? }` | 200 `{ ticket, alreadyApplied }` | 400, 401, 404, 409 |
| POST | `/api/doctor/tickets/:id/recall` | `{ openTicketId }` | 200 `{ ticket, alreadyApplied }` | 400, 401, 404, 409 |
| POST | `/api/doctor/tickets/:id/attended` | — | 200 `{ ticket, alreadyApplied }` | 400, 401, 404, 409 |
| POST | `/api/doctor/tickets/:id/absent` | — | 200 `{ ticket, alreadyApplied }` | 400, 401, 404, 409 |
| POST | `/api/doctor/tickets/:id/confirm-close` | `{ result: 'ATTENDED' \| 'ABSENT' }` | 200 `{ ticket, alreadyApplied }` | 400, 401, 404, 409 |

Decisión D2 (2026-12-08): las rutas de arriba (`/doctor/desk` para leer y
`/doctor/tickets/...` con un verbo por acción).

`openTicketId` (uuid o `null`) es **obligatorio**: el turno que la pantalla
cree tener abierto. Si falta → 400 "Esta pantalla está desactualizada. Recarga
la página (tecla F5) y vuelve a intentarlo.".

`desk`:

```json
{
  "professional": { "id": "uuid", "name": "ANA GÓMEZ" },
  "office": { "id": "uuid", "name": "CONS 03- CONSULTA EXTERNA", "number": 3, "isActive": true },
  "service": { "id": "uuid", "name": "Consulta externa" },
  "outOfUse": null,
  "date": "2026-12-09",
  "currentTicket": null,
  "queue": [ ticket ],
  "agenda": [ agendaItem ]
}
```

- `office`: su consultorio **del día** (temporal o habitual, SPEC-09), aunque
  esté inactivo, para poder decir cuál es. `outOfUse`: el motivo de
  `whyNotAttending` (uso `attend`) o `null`; con motivo la pantalla apaga los
  botones de llamar (el servidor rechaza igual).
- `currentTicket`: su turno abierto de **hoy** (el de `calledAt` más
  reciente), aunque `date` sea otro día: el paciente que tiene enfrente es
  siempre el de hoy.
- `queue`: sus turnos `WAITING` de hoy en el orden real de atención
  (`ticketOrder`, SPEC-13).
- `agenda`: sus citas vivas de `date` (sin canceladas) con su turno vigente.

`ticket` (lo que ve el médico; lleva el nombre del paciente porque es su
pantalla con sesión):

```json
{ "id": "uuid", "code": "C-007", "status": "CALLED", "patientName": "JUAN PÉREZ",
  "appointmentTime": "07:10", "arrivedAt": "ISO", "late": false,
  "timesCalled": 1, "firstCalledAt": "ISO", "calledAt": "ISO", "servedAt": null,
  "autoClosed": false, "closedByEndOfDay": false, "officeId": "uuid" }
```

`agendaItem`:

```json
{ "appointmentId": "uuid", "patientName": "JUAN PÉREZ", "document": "1067…",
  "appointmentTime": "07:10", "group": "WAITING", "ticket": ticket | null,
  "queuePosition": 2, "recoverable": false, "recallEndedAt": null }
```

### Reglas de negocio

**Leer (`GET /doctor/desk`)**

1. `date` por defecto hoy (zona del negocio); mal formada → 400 "La fecha no
   es válida. Usa el formato AAAA-MM-DD.".
2. La agenda se ordena por lo que el médico puede hacer: grupo
   `IN_SERVICE` (turno abierto) → `WAITING` (por su puesto en la fila,
   `queuePosition` 1 = el próximo) → `NO_ANSWER` (ausentes y cerrados
   automáticos) → `ATTENDED` (cerrados a mano) → `NOT_ARRIVED` (sin turno);
   dentro del grupo, por hora de cita.
3. `recoverable`: si hoy se le puede "volver a llamar" (regla 14);
   `recallEndedAt` ("HH:MM"): la hora en que terminó ese plazo, si es lo
   único que lo impide, para que la pantalla diga "El plazo para volver a
   llamar terminó a las HH:MM" en vez de callar.

**Llamar (`next` y `:id/call`)**

4. Desde su consultorio **del día**, nunca uno que mande la pantalla. Antes de
   llamar: el médico tiene que atender (`whyNotAttending` uso `attend`: activo,
   servicio y consultorio del día activos) → si no, 400 con el motivo. Sin
   consultorio → 400 "No tienes consultorio asignado, así que todavía no
   puedes llamar pacientes. Pide en admisiones o en sistemas que te lo
   asignen.". Un consultorio puede tener a varios médicos a la vez: no se
   pide que esté libre.
5. **Todo en una transacción con el candado del médico** (el mismo de la
   llegada, SPEC-13): leer su turno abierto de hoy, comprobarlo, reclamar al
   paciente y cerrar al anterior van juntos o no van.
6. **La pantalla al día:** si `openTicketId` no es su turno abierto real (y
   hay uno abierto) → 409 `{ code: 'stale_screen', message: "El paciente del
   turno C-005 ya fue llamado y sigue en atención. Ciérralo o repítelo antes
   de llamar al siguiente.", openTicket: ticket }`, sin tocar nada. Si no hay
   ninguno abierto, llamar es seguro aunque la pantalla crea que sí.
7. `next` toma el primero de su fila de hoy (`ticketOrder`); fila vacía → 404
   "No hay pacientes en espera.". `:id/call` toma ESE paciente: si no es suyo
   → 404 (regla 19; v2); si ya no está `WAITING` de hoy
   → 400 "Ese paciente ya no está en espera. Actualiza tu pantalla.". Doble
   toque sobre el que ya está abierto → 200 con él y `alreadyApplied: true`,
   sin llamar ni cerrar a nadie.
8. **Reclamar, no leer y escribir:** el paso a `CALLED` es un `UPDATE … WHERE
   status = 'WAITING'`; si no afecta filas, `next` prueba con el siguiente.
   Al llamar: `CALLED`, `officeId`, `calledBy` = id del médico, `calledAt` =
   ahora, `timesCalled + 1`; `firstCalledAt` solo si estaba vacío.
9. **Llamar al siguiente cierra al anterior** como `ATTENDED` automático
   (`autoClosed: true`, `closedBy` vacío, `closedAt` y `servedAt` = ahora), con
   la fila bloqueada (`FOR UPDATE`) y solo si sigue abierto; su cita pasa a
   `ATTENDED`. Es un "sin confirmar": el médico lo corrige después (regla 18).
10. **Confirmar antes de llamar** (nunca se bloquea, se pregunta). Si el
    paciente tiene cita y (a) su hora todavía no llega, o (b) llegó tarde y
    hay pacientes que llegaron a tiempo esperando, sin la confirmación → 409
    `{ code: 'confirm_call', message, confirmation: { ticketId, code,
    patientName, appointmentTime, beforeTime, appointmentsBefore, late,
    onTimeAhead } }`. `appointmentsBefore`: sus citas de hoy anteriores que
    siguen `SCHEDULED`. `onTimeAhead`: los a tiempo que esperan. La pantalla
    pregunta y reenvía con `confirmedFor` = ese `ticketId`; una confirmación
    para otro paciente no vale (vuelve a preguntar por el real). Textos: "Aún
    no es la hora de la cita de este paciente. Confirma si quieres llamarlo
    igual." y "Este paciente llegó tarde y hay N pacientes que llegaron a
    tiempo esperando. ¿Llamarlo de todas formas?".
11. Auditoría: `TURNO_LLAMADO` (identificador: el código; detalle: `ticketId`,
    médico, consultorio, `timesCalled`). Si fue fuera de orden (`saltados`
    > 0) o antes de hora, otro `TURNO_LLAMADO` con `fueraDeOrden`, `saltados`,
    `antesDeHora` y `llegoTarde`, sin datos del paciente: ese sí se guarda
    cuando lleva hora (SPEC-03). El apunte **nunca** tumba la acción.

**Repetir (`:id/repeat`)**

12. Solo un turno suyo, de hoy y abierto: `WAITING` → 400 "El turno C-007
    todavía no ha sido llamado."; cerrado → 409 "El turno C-007 ya se cerró;
    no se puede volver a llamar."; de un día anterior → 400 "Este turno es de
    un día anterior y ya quedó registrado; no se puede cambiar.". El médico
    tiene que atender (regla 4).
13. Suma `timesCalled` y pisa `calledAt` (nunca `firstCalledAt`).
    `timesCalledSeen` es el conteo que veía la pantalla: si el servidor ya va
    por otro, la repetición ya se hizo (respuesta perdida) → 200
    `alreadyApplied: true` sin volver a sonar. El `UPDATE` va condicionado a
    ese conteo: dos reintentos suman uno. Apunta `TURNO_REPETIDO`.

**Volver a llamar (`:id/recall`)**

14. Recuperables, solo **suyos y de hoy** ("Ese paciente no está en tu
    agenda." / "Solo se puede volver a llamar a un paciente de hoy."):
    `ABSENT`, `ATTENDED` automático y `ATTENDED` a mano (el médico pudo
    marcarlo por error). `WAITING` → 400 "El paciente del turno C-007 sigue
    en la fila de espera: lo llamas con \"Llamar siguiente\" cuando le toque,
    sin saltarte a nadie."; `CANCELLED` → 400 "…tiene el turno cancelado, así
    que no se puede volver a llamar.". Ya abierto → 200 `alreadyApplied`.
15. **Solo mientras siga abierta su jornada de hoy:** hasta la misma hora en
    que el cierre automático cerraría sus turnos (`closingTimeOf`, regla 20),
    inclusive ese minuto. Pasada → 400 "El plazo para volver a llamar terminó
    a las HH:MM: el paciente del turno C-007 queda cerrado.".
16. Mismo candado, misma comprobación de `openTicketId` (409 `stale_screen`
    con "Tu pantalla no estaba al día: tienes en atención al paciente del
    turno C-005. Revísalo antes de volver a llamar a otro paciente.") y mismo
    cierre automático del abierto que al llamar. Reabre **el mismo turno**:
    `CALLED`, su consultorio del día, `calledAt` = ahora, `timesCalled + 1`,
    sin cierre (`closedAt`, `closedBy`, `servedAt` vacíos, `autoClosed`
    false), `firstCalledAt` intacto, y las columnas del rellamado con el
    cierre que tenía. Condicionado a que siga en el estado leído (si no, 409
    "El turno C-007 cambió mientras lo llamabas (ahora está X). Revisa tu
    pantalla."). Su cita `ATTENDED` vuelve a `ARRIVED`. Apunta
    `TURNO_RECUPERADO` con `estadoAnterior` (se guarda siempre).

**Cerrar (`:id/attended`, `:id/absent`)**

17. Turno suyo (si no, 404), de hoy (400 de día anterior), ya llamado (400
    "todavía no ha sido llamado"). Bajo el candado del médico:
    - abierto → se cierra: `ATTENDED` (`servedAt` = ahora, cita `ATTENDED`) o
      `ABSENT` (cita sigue `ARRIVED`); `closedAt` = ahora, `closedBy` = el
      médico, `autoClosed` false. `UPDATE` condicionado a que siga abierto;
      si otro camino lo cerró en medio, se relee y se decide otra vez.
    - cerrado automático → lo **corrige** (lo marcado a mano manda sobre la
      suposición), igual que la regla 18.
    - ya en el estado pedido → 200 `alreadyApplied: true` (respuesta perdida).
    - cerrado a mano en otro estado → 409 "El turno C-007 ya se cerró como
      ausente; no se puede marcar como atendido." (con "automáticamente al
      llamar al siguiente" / "al terminar la jornada" cuando aplica).
    Apunta `TURNO_ATENDIDO` / `TURNO_AUSENTE` (detalle: médico; y
    `corrigeCierreAutomatico` si corrigió), solo si no era `alreadyApplied`.

**Confirmar un "sin confirmar" (`:id/confirm-close`)**

18. Solo suyo, de hoy y sobre un `ATTENDED` **automático**: "Sí vino" lo deja
    `ATTENDED` a mano; "No vino" lo deja `ABSENT`, sin `servedAt`, y su cita
    vuelve a `ARRIVED`. `closedAt` **no** cambia (el turno terminó cuando se
    llamó al siguiente); `closedBy` = el médico; `autoClosed` false. Ya como
    se pide → `alreadyApplied`; cerrado a mano en otro estado → 409 "El
    paciente del turno C-007 ya no está pendiente de confirmar. Actualiza tu
    pantalla.". `result` inválido → 400 "Elige si el paciente vino o no vino.".
    Nunca cierra a un paciente abierto.

**Comunes**

19. Un turno de otro médico o de otro negocio en `:id/*` → 404 (como el resto
    de la API; el monolito respondía 401 de acceso inválido).
20. `closingTimeOf(día, médico, ajustes)` (puro, lo reutiliza SPEC-16): la
    jornada que cuenta es la de **sus citas vivas de hoy** (`shiftFromTimes`,
    SPEC-08); sin citas, su jornada habitual; sin ninguna, la tarde. Base = el
    mayor entre el fin de esa jornada (`morningEnd` o `afternoonEnd`) y su
    última cita + `appointmentMinutes`; más `closeGraceMinutes`; nunca después
    del tope (`morningCutoff` para la mañana, `afternoonCutoff` para tarde y
    día completo). Todo de los ajustes de SPEC-07.
21. Choques pasajeros de la base (serialización, deadlock, tiempo de espera
    del candado) → 503 "El sistema está ocupado. Vuelve a intentarlo.".

Decisión D3 (2026-12-08): la **cola de cierres sin red** del monolito
(`cierresPendientes`, `cierres-sin-registrar.ts`) queda **fuera**, con el
panel de equipos bloqueados. Lo idempotente de los cierres (regla 17) ya deja
reenviar sin miedo.

## Sin cambios / fuera de alcance

- Cierre automático por fin de jornada (el barrido): SPEC-16. Aquí solo la
  fórmula de la hora (regla 20) y el texto "al terminar la jornada".
- Avisos en vivo (`turno.llamado`, `modulo.liberado`, `fila.cambiada`) y voz:
  módulos 8 y 10. Mientras tanto la pantalla del médico relee `desk`.
- Si la cartelera muestra códigos o nombres (`salaConNombres`): con los
  televisores (módulo 9). Aquí viajan los dos.
- Ventanilla (fila compartida, operador que llama): fuera de alcance.
- "Retroceder": el monolito lo quitó.
- El administrador corrigiendo cierres desde el panel: spec aparte si se pide.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/tickets/entities/ticket.entity.ts` | Columnas del rellamado |
| `src/tickets/helpers/calls.ts` (+ `.spec.ts`) | Puros: `decideClose`, `decideRepeat`, `decideRecall`, `decideCloseConfirmation`, `callConfirmation`, `skipped`, `recallData`, `closeData`, `correctionData`, `canRecall`, `recallEndedAt` |
| `src/tickets/helpers/closing-time.ts` (+ `.spec.ts`) | `closingTimeOf`, `shiftThatCounts`, `latestTime` (SPEC-16 los reutiliza) |
| `src/tickets/helpers/doctor-agenda.ts` (+ `.spec.ts`) | `buildAgenda`, `groupOf` |
| `src/doctor-desk/ticket-calls.service.ts` | Llamar, repetir, volver a llamar, cerrar, confirmar; transacción con el candado del médico, 503 en choques pasajeros |
| `src/doctor-desk/doctor-desk.service.ts` | `GET desk` |
| `src/doctor-desk/doctor-desk.controller.ts`, `dto/doctor-desk.dto.ts`, `doctor-desk.module.ts` | Rutas con `DoctorSessionGuard`. Módulo propio: turnos ← citas ← sesión del médico ya forman cadena, y meterlo en `tickets` la cerraba en círculo |
| `src/appointments/appointments.service.ts` | `doctorOfDay` (médico con su consultorio del día y el motivo si no atiende) |
| `src/app.module.ts` | `DoctorDeskModule` |

## Criterios de aceptación

1. `desk`: médico con tres llegados → `queue` en orden de atención, agenda con
   grupos y puestos; `currentTicket` null; `date` de mañana trae su agenda y
   el `currentTicket` de hoy.
2. `next` llama al primero (`CALLED`, `timesCalled` 1, `firstCalledAt`);
   `next` otra vez con `openTicketId` correcto llama al segundo y deja al
   primero `ATTENDED` automático con su cita `ATTENDED`.
3. `next` con `openTicketId` viejo → 409 `stale_screen` sin cambios; sin la
   clave → 400. Fila vacía → 404.
4. `:id/call` a uno de la fila salta a los demás (conservan su puesto); antes
   de su hora → 409 `confirm_call`; con `confirmedFor` correcto llama; con
   `confirmedFor` de otro vuelve a preguntar. Tardío con a tiempo esperando →
   409; sin a tiempo → llama directo. Doble toque → `alreadyApplied`.
5. Dos `next` simultáneos del mismo médico no llaman a dos pacientes ni
   cierran mal al anterior.
6. `repeat` suma uno; con `timesCalledSeen` viejo → `alreadyApplied` sin
   sumar; sobre un cerrado → 409.
7. `attended`/`absent` cierran; repetirlos → `alreadyApplied`; `absent` sobre
   un `ATTENDED` a mano → 409; sobre uno automático lo corrige.
8. `confirm-close` "no vino" deja `ABSENT`, cita `ARRIVED`, `closedAt` igual.
9. `recall` de un `ABSENT` lo reabre (`CALLED`, columnas de rellamado, cita
   `ARRIVED`) y cierra el abierto; fuera de plazo (ajustes con cierre ya
   pasado) → 400 con la hora; `WAITING` → 400.
10. Turno de otro médico u otro negocio → 404; JWT del personal → 401; médico
    con consultorio del día desactivado → 400 al llamar y `outOfUse` en `desk`.
11. Las acciones mueven `lastActivityAt` de la sesión; el `GET` no.
12. `npm run build`, `npm run lint` y unitarias sin errores.

## Progreso

- [x] Aprobación del dueño (D1 sin tabla, D2 rutas, D3 cola sin red fuera)
- [x] Columnas del rellamado y helpers puros + unitarias
- [x] Servicio de llamados y cierres
- [x] `desk` y rutas del médico
- [x] build, lint, unitarias; verificación contra la base

## Para el frontend

- **Pantalla del consultorio** (tras entrar con PIN): `GET /api/doctor/desk`
  con `Authorization: Bearer <token>`; releerla cada pocos segundos hasta que
  llegue el tiempo real (módulo 8). Mostrar el paciente en atención
  (`currentTicket`), la fila (`queue`) y la agenda por grupos.
- Botones: "Llamar siguiente" → `POST /doctor/tickets/next`; tocar uno de la
  fila → `POST /doctor/tickets/:id/call`; "Repetir" → `repeat` con
  `timesCalledSeen`; "Atendido" / "No se presentó" → `attended` / `absent`;
  "Sí vino" / "No vino" en un sin confirmar → `confirm-close`; "Volver a
  llamar" (solo si `recoverable`) → `recall`. Toda llamada manda
  `openTicketId` = `currentTicket?.id ?? null`.
- 409 `confirm_call` → diálogo con `confirmation` y, si acepta, reenviar con
  `confirmedFor: confirmation.ticketId`. 409 `stale_screen` → recargar `desk`
  y mostrar `message`. Otros 400/409 → mostrar `message` y recargar.
- Con `outOfUse` → aviso fijo y botones de llamar apagados. 401 → volver al
  PIN (SPEC-14).

## Resultado

Verificada el 2026-12-08 contra la base local: **69/69 en vivo** (negocio
`s15a-mxfivhnw`, citas puestas por SQL a horas relativas a la hora de la
prueba) y 24 unitarias nuevas (189 en total). `npm run build` y `npm run lint`
sin errores.

Cubre: `desk` (fila en orden A–D, F, W y el tardío al final; agenda por grupos
con puesto, nombre y documento; otro día con el `currentTicket` de hoy; fecha
mala 400; `outOfUse` con el consultorio desactivado); `next` (sin
`openTicketId` 400, pantalla vieja 409 `stale_screen` sin tocar nada, cierre
automático del anterior con su cita `ATTENDED`, dos `next` simultáneos: uno 200
y otro 409, un solo llamado; fila vacía 404); llamar de la fila antes de hora
(409 `confirm_call` con `appointmentsBefore`, confirmación para otro paciente
vuelve a preguntar) y tardío con puntuales esperando (`onTimeAhead`,
`saltados` y `llegoTarde` guardados en `security_events`); doble toque;
repetir con y sin conteo viejo; atendido, ausente y sus 409; corrección de un
automático (`closedAt` intacto, cita de vuelta a `ARRIVED`); confirmar "sin
confirmar"; volver a llamar (ausente, atendido a mano, pantalla vieja, en
espera 400, fuera de plazo 400 con la hora y `recallEndedAt` en la agenda);
404 de otro médico y otro negocio; 401 con el JWT del personal; actividad
solo con las acciones; turno de un día anterior 400.

Notas: la prueba corrió a las 21:40, después del tope de cierre de la tarde
por defecto (19:00): "volver a llamar" se rechazaba con razón, y el script
llevó el tope del negocio de prueba a 23:59. El 503 por choque pasajero de la
base no se provocó en vivo. Con el consultorio desactivado el médico no llama
ni repite, pero sí cierra (como el monolito).
