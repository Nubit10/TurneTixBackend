# SPEC-28 — Ventanilla: turnos sin cita y el funcionario que los llama

Estado: verificada (2026-12-10, v2; aprobada el 2026-12-10 con D1–D3 como se recomendaron: D1 dos secciones, D2 anónimo, D3 solo ventanilla y código). Alcance: servicios de fila compartida
(`queueMode = SHARED`): entregar el turno en el mostrador, la fila de la
ventanilla y llamar / repetir / cerrar desde ella. Reabre la sección
`/operador` que el monolito retiró (`docs/ALCANCE.md` §2). No toca la fila del
médico (SPEC-13/15) ni la cita.

> v2 (al implementar): `GET /counter/options` (servicios de ventanilla con sus
> ventanillas) para que la pantalla elija; el doble toque de "Llamar
> siguiente" responde 409 `stale_screen` con `openTicket` (no hay id del turno
> en la petición para reconocerlo); el comprobante se reimprime con la sección
> `walk-in`; la cartelera da el "próximo" de la fila compartida.

## Problema

Hoy un turno solo nace cuando llega un paciente con cita (SPEC-13) y solo lo
llama su médico (SPEC-15). Los servicios sin cita —caja, facturación, SIAU,
admisiones— ya existen en el catálogo como `SHARED` ("atiende por ventanilla,
orden de llegada", SPEC-04/06), pero no tienen cómo entregar un turno ni quién
lo llame: el servicio existe y no sirve para nada. Un negocio que no sea el
hospital original (farmacia, notaría, banco) vive casi solo de esto.

## Solución

Tres piezas, con las reglas del monolito (`app/api/turnos/{ventanilla,
pendientes,llamar-siguiente}`, `[id]/{repetir,atendido,ausente}`,
`lib/turnos/reglas-llamado.ts`, `acceso-ventanilla.ts`):

```
Mostrador:  POST /walk-in-tickets { serviceId }  → turno CAJ-004 en espera + comprobante
Ventanilla: GET  /counter?serviceId&officeId     → su fila + su turno abierto
            POST /counter/next                   → cierra el suyo y llama al primero
            POST /counter/tickets/:id/{repeat,attended,absent}
Cartelera:  la casilla del consultorio (ventanilla) se ilumina igual que la del médico
```

El funcionario que llama es una **cuenta del personal** (usuario y contraseña),
no un médico con PIN: el turno guarda `calledBy = userId` y la ventanilla
(`officeId`) que eligió en su pantalla.

### Modelo de datos

Sin tablas nuevas. `tickets` ya tiene lo necesario:

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Ticket` (`tickets`) | `appointmentId`, `professionalId`, `appointmentAt` | — | `null` en un turno de ventanilla |
| | `arrivedAt` / `queueKey` | timestamptz | La hora de entrega: el orden es de llegada |
| | `calledBy` | uuid | El `userId` del funcionario (en el del médico, su id) |
| | `officeId` | uuid | La ventanilla desde la que lo llamaron |
| `Office` (`offices`) | `serviceId` | uuid \| null | Ventanilla de ese servicio, o genérica (`null`) |

Sección nueva en `auth/interfaces/sections.ts`:

| Llave | Etiqueta | Grupo | Rol por defecto |
| --- | --- | --- | --- |
| `counter` | Ventanilla | Atención | `OPERATOR` |
| `walk-in` | Entregar turno | Atención | `OPERATOR` |

**D1 (resuelta): dos secciones**: `walk-in` para el mostrador que entrega,
`counter` para quien llama (en el monolito era una sola).

### Contrato de API

| Verbo | Ruta | Sección | Cuerpo / query | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/walk-in-tickets/services` | `walk-in` | — | Servicios `SHARED` activos: `{ id, name, prefix, waiting }` | — |
| POST | `/walk-in-tickets` | `walk-in` | `{ serviceId }` | 201 `{ ticket, receipt }` (mismo comprobante que SPEC-13, sin médico ni hora de cita) | 400 servicio por cita · 400 desactivado · 404 otro negocio |
| GET | `/counter/options` | `counter` | — | Servicios `SHARED` activos con `waiting` y sus ventanillas activas compatibles: `offices: [{ id, name, number, generic }]` | — |
| GET | `/tickets/:id/receipt` | + `walk-in` | — | Reimprimir (ya existía, SPEC-13) | — |
| GET | `/counter` | `counter` | `?serviceId=&officeId=` | `{ service, office, waiting: [...], open: ticket\|null }` | 400 servicio por cita · 400 ventanilla de otro servicio · 404 |
| POST | `/counter/next` | `counter` | `{ serviceId, officeId, openTicketId: uuid\|null }` | 200 `{ ticket, closed: ticket\|null }` | 404 "No hay pacientes en espera." · 409 `stale_screen` + `openTicket` · 409 ventanilla ocupada · 400 |
| POST | `/counter/tickets/:id/repeat` | `counter` | `{ timesCalledSeen? }` | 200 `{ ticket, alreadyApplied }` | 403 turno ajeno · 409 ya cerrado · 404 |
| POST | `/counter/tickets/:id/attended` | `counter` | — | 200 `{ ticket, alreadyApplied }` | 403 turno ajeno · 409 cerrado de otra forma · 404 |
| POST | `/counter/tickets/:id/absent` | `counter` | — | 200 `{ ticket, alreadyApplied }` (sobre un cierre automático, lo corrige) | 403 turno ajeno · 409 cerrado de otra forma · 404 |

`waiting` lleva `{ id, code, arrivedAt, waitingMinutes }`, sin nombre de
paciente (no hay: el turno nace sin cita).

### Reglas de negocio

1. **Entregar.** Solo servicios `SHARED` y activos. Por cita → 400 `Este
   servicio atiende por cita: el turno se genera al registrar la llegada del
   paciente.`; desactivado → 400 `El servicio X está desactivado; no genera
   turnos.`. El código sale del mismo contador diario del negocio que SPEC-13
   (`PREFIJO-NNN`, único por negocio y día, con el mismo candado).
2. Entregar deja rastro: evento `TURNO_GENERADO` con el usuario, el código y el
   servicio (el monolito lo añadió porque era la única acción sin rastro).
3. **Orden de la fila:** por `queueKey` (= hora de entrega), solo los de hoy en
   la zona del negocio, solo `WAITING`. Sin prioridad (igual que SPEC-13 D1).
4. **Ventanilla compatible.** Se llama solo un servicio `SHARED`
   (`X atiende por cita: a sus pacientes los llama su profesional desde su
   consultorio.`) y desde una ventanilla de ese servicio o genérica
   (`Y no pertenece a X. Elige una ventanilla de ese servicio.`). Activa, y de
   servicio activo (mismos textos que el médico, SPEC-15).
5. **Una persona por ventanilla.** Si en esa ventanilla hay hoy un turno
   abierto llamado por **otro** (funcionario o médico) → 409 `Y lo está usando
   Z en este momento (turno CAJ-003).`. Un médico en un consultorio puede
   compartir salón (SPEC-15); una ventanilla, no.
6. **Llamar al siguiente** en una transacción con candado de la ventanilla:
   valida que el abierto real del funcionario en esa ventanilla sea
   `openTicketId` (si no, 409 `El paciente del turno X ya fue llamado y sigue
   en atención. Ciérralo o repítelo antes de llamar al siguiente.`), reclama
   al primero de la fila (`FOR UPDATE SKIP LOCKED`: dos ventanillas no se
   llevan al mismo) y da por atendido al anterior (`closedBy = userId`, cierre
   automático, como el médico). Doble toque: la segunda petición trae el
   abierto viejo → 409 `stale_screen` con `openTicket` (el recién llamado),
   sin llamar a nadie más.
7. **Turno ajeno.** Repetir, atendido y ausente solo sobre un turno `SHARED`
   que llamó **ese** funcionario → 403 `Ese turno no lo llamaste tú desde una
   ventanilla, así que no puedes cerrarlo ni repetirlo.`. Otro negocio → 404.
8. **Avisos en vivo (SPEC-18):** entregar → `queue.changed` (las otras
   ventanillas lo ven sin pulsar nada); llamar y repetir → `ticket.called`
   (con voz, SPEC-22/23) y `board.changed`; cerrar → `office.freed`. La
   cartelera ya ubica la casilla por consultorio cuando no hay médico.
9. **Fin de jornada (SPEC-16):** los de ventanilla abiertos se cierran solos
   igual que los demás; los `WAITING` de ayer no vuelven a la fila (regla 3).
10. Historial y Reportes (SPEC-27) ya cuentan estos turnos; en
    `byProfessional` caen en "Sin médico".

**D2 (resuelta): anónimo**, como el monolito; el nombre se puede añadir
después sin romper el contrato.

**D3 (resuelta): solo ventanilla y código** en la cartelera
(`professionalName: null`, `seat` = la ventanilla); el "próximo" de la casilla
es el primero de la fila compartida del servicio.

## Sin cambios / fuera de alcance

- Volver a llamar un turno cerrado (`recall`) desde la ventanilla: el monolito
  no lo tenía para el operador.
- Quiosco de autoservicio sin sesión (pantalla táctil pública): otra spec.
- Prioridad (adulto mayor, embarazada): sigue fuera (SPEC-13 D1).
- Pasar un turno de una ventanilla a otro servicio.
- La fila del médico y su pantalla no cambian.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/auth/interfaces/sections.ts` | `walk-in` y `counter` (grupo Atención) |
| `src/counter/` | Nuevo módulo: `counter.controller.ts`, `walk-in.controller.ts`, `counter.service.ts`, `dto/counter.dto.ts`, `helpers/counter-rules.ts` (+ `.spec.ts`) |
| `src/tickets/tickets.service.ts` | `takeCode` (código diario compartido), `createWalkIn`, `sharedQueueOf`; el comprobante cuenta la fila compartida |
| `src/tickets/tickets.controller.ts` | El comprobante acepta `walk-in` |
| `src/security/helpers/saved-events.ts` | Se guarda `TURNO_GENERADO` con `origen: 'ventanilla'` |
| `src/board/board.service.ts`, `helpers/board-photo.ts` | `sharedNext`: el próximo de la fila compartida |
| `src/app.module.ts` | Registrar `CounterModule` |
| `docs/prompts/SPEC-28-frontend.md` | Prompt para el frontend |

## Para el frontend

- Pantalla **Entregar turno**: botones por servicio `SHARED` con cuántos
  esperan; al tocar, imprime el comprobante (el mismo de la llegada).
- Pantalla **Ventanilla**: elegir servicio y ventanilla (se recuerdan en el
  equipo), la fila en vivo por `/realtime/stream` (`queue.changed`), botones
  Llamar siguiente / Repetir / Atendido / No se presentó. Mandar siempre
  `openTicketId` (el que ve, o `null`); ante 409, recargar `GET /counter`.

## Criterios de aceptación

1. Entregar en un `SHARED` → 201 `CAJ-001`, `CAJ-002`… sin repetir con los de
   cita del mismo prefijo; servicio por cita → 400; desactivado → 400; de otro
   negocio → 404; `TURNO_GENERADO` registrado.
2. `GET /counter` lista solo los de hoy, en orden de entrega, y el abierto del
   funcionario en esa ventanilla.
3. Dos ventanillas llaman a la vez → se llevan turnos distintos.
4. Llamar con `openTicketId` viejo → 409; doble toque → mismo turno, sin cerrar
   a nadie; llamar cierra el anterior como atendido.
5. Ventanilla de otro servicio → 400; ocupada por otro → 409; consultorio de un
   servicio por cita → 400.
6. Repetir / cerrar un turno de otro funcionario o de un médico → 403.
7. Cartelera y voz: el llamado sale en la casilla de la ventanilla y se anuncia.
8. Fin de jornada cierra los de ventanilla abiertos.
9. `npm run build`, `npm run lint` y pruebas unitarias sin errores.

## Progreso

- [x] D1–D3 resueltas por el dueño
- [x] Secciones y módulo `counter`
- [x] Entregar turno
- [x] Fila, llamar, repetir y cerrar
- [x] Avisos, cartelera y voz
- [x] Pruebas unitarias
- [x] Verificación contra la base
- [x] Prompt del frontend

## Resultado

Verificada el 2026-12-10 contra la API local (negocio `prueba`), con datos
creados por el script (servicios `Caja PMEK`, `Facturación PMEK`, `Consulta
PMEK`, ventanillas `Ventanilla PMEK 1/2/F` y operadores `ana.pmek`,
`beto.pmek`, `caro.pmek`; quedan en la base local).

- **43/43 en vivo**: entregar (códigos consecutivos, comprobante con `ahead`,
  por cita 400, inexistente 404, sin sección 403, reimprimir), opciones,
  fila en orden, ventanilla de otro servicio 400, dos ventanillas a la vez
  se llevan turnos distintos, `stale_screen` 409, ocupada 409 con el nombre,
  casilla en la cartelera con el próximo, repetir e idempotencia, ajeno 403
  (de otro funcionario y de un médico), siguiente cierra el anterior,
  fila vacía 404, corrección del automático a ausente, atendido e
  idempotencia, 409 al cerrar o repetir uno cerrado, servicio desactivado 400.
- **En vivo por SSE**: `queue.changed` (`professionalId: null`),
  `ticket.called` en la casilla de la ventanilla con voz, `office.freed`.
- **Auditoría**: `TURNO_GENERADO` guardado con usuario, código y
  `origen: ventanilla`.
- **7 unitarias** (`counter-rules.spec.ts`); 334 en total. Build y lint limpios.
- La voz dice la frase general ("consultorio número 1"): para "ventanilla",
  frase por servicio en Ajustes → Voz (SPEC-22). Fin de jornada: el barrido de
  SPEC-16 ya cierra turnos sin médico (no se probó en vivo).
