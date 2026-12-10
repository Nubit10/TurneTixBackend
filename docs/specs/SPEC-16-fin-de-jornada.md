# SPEC-16 — Fin de jornada: cerrar solos los turnos que quedaron abiertos

Estado: verificada (2026-12-08, v1; aprobada el 2026-12-08: D1 `@nestjs/schedule@^6`, D2 el interruptor recomendado). Alcance: módulo 6, parte 3/3. Una tarea
programada que, cada minuto, cierra como "sin confirmar" los turnos llamados
que el médico dejó abiertos después de su hora de cierre. No toca la fila de
espera, ni la pantalla del consultorio, ni los televisores (módulos 8 y 9).

## Problema

El médico llama a su último paciente y se va sin pulsar "Atendido" ni "No se
presentó". El turno se queda `CALLED` para siempre: en el televisor (cuando
exista) seguiría el número toda la tarde, la cita no queda atendida y los
reportes cuentan un paciente "en atención" de ayer.

```
CALLED / IN_SERVICE  ──(pasó su hora de cierre)──►  ATTENDED automático
                                                     closedBy = system:end-of-day
                                                     ("sin confirmar": el médico lo
                                                      corrige con SPEC-15)
```

Fuente de verdad: `lib/turnos/barrido-fin-de-jornada.ts`,
`lib/tareas/{barrido-fin-de-jornada,mundos-del-barrido}.ts`,
`lib/turnos/cierre-fin-de-jornada.ts` (`venceElTurno`, `horaMasTempranaDeCierre`),
`lib/turnos/reglas-de-cierre/sin-fallar.ts` y en el repositorio
`turnosAbiertosDesde`, `cerrarPorFinDeJornada`, `cerrarAbiertoComoAutomatico`,
`jornadasDelDia`. Pruebas: `barrido-fin-de-jornada`, `cierre-fin-de-jornada`,
`fin-de-jornada-postgres-falso`, `barrido-fin-de-jornada-entorno`.

## Solución

### Modelo de datos

Sin cambios. Usa columnas que ya existen en `tickets`: `status`, `autoClosed`,
`closedBy` (`system:end-of-day`, la constante `CLOSED_BY_END_OF_DAY` de
SPEC-15), `closedAt`, `servedAt`, `calledAt`. Los ajustes de cierre ya están
en `business_settings` (SPEC-07: `morningCutoff`, `afternoonCutoff`,
`closeGraceMinutes`, fines de jornada y `appointmentMinutes`).

### Contrato de API

Ninguna ruta nueva. Lo que ve el frontend ya existe:
`ticket.closedByEndOfDay` en `GET /doctor/desk` (SPEC-15) y "Sí vino" / "No
vino" con `POST /doctor/tickets/:id/confirm-close`.

### Reglas de negocio

1. **Cada minuto**, para **todos los negocios**, se buscan los turnos `CALLED`
   o `IN_SERVICE` de los **últimos 7 días** (por la fecha del negocio). Ayer
   basta con el servidor encendido; la semana cubre un servidor que estuvo
   apagado unos días. Sin turnos abiertos es una sola consulta y nada más.
2. **Hora de cierre de cada turno** (`closingTimeOf` de SPEC-15, sin cambios):
   la jornada de las citas vivas del médico **ese día** (`shiftFromTimes`); sin
   citas, su jornada habitual; sin médico, la tarde. Base = el mayor entre el
   fin de esa jornada y su última cita + `appointmentMinutes`; más
   `closeGraceMinutes`; nunca después del tope (`morningCutoff` para la
   mañana, `afternoonCutoff` para tarde y día completo).
3. **Un llamado tardío tiene su gracia:** el turno vence cuando pasan su hora
   de cierre **y** `closeGraceMinutes` desde su último llamado (`calledAt`),
   pero nunca después del tope (`ticketExpires`, monolito `venceElTurno`).
   Ej.: tope 12:35, llamado a las 12:30 → se cierra a las 12:35.
4. **Atajo:** si todos los abiertos de un negocio son de hoy y todavía no llega
   la hora más temprana a la que podría cerrarse alguno (la menor entre la de
   la mañana y la de la tarde sin citas), no se leen médicos ni citas.
5. **El cierre** es el mismo cierre automático de "llamar al siguiente" con
   `closedBy = system:end-of-day`: `ATTENDED`, `autoClosed: true`, `closedAt`
   y `servedAt` = ahora; su cita pasa de `ARRIVED` a `ATTENDED`. **Nunca** lo
   marca ausente. Con el candado del médico y la fila bloqueada (`FOR UPDATE`),
   y solo si sigue abierto: un "Atendido" o "No se presentó" que llega al
   mismo tiempo no se pisa. Nunca toca un turno `WAITING`.
6. Turnos de un **día anterior** también se cierran (la primera vuelta tras
   encender el servidor). Quedan "sin confirmar", pero el médico ya no los
   puede corregir: SPEC-15 rechaza cambiar un turno de un día anterior.
7. **Nunca tumba nada:** un turno que falla al cerrarse se registra con
   `Logger` y el barrido sigue con los demás; un negocio que falla no detiene
   a los otros; un error general se registra y se reintenta al minuto
   siguiente. Si una vuelta tarda más de un minuto, la siguiente se salta (no
   se amontonan). Ajustes ilegibles → los valores de partida.
8. **Una sola instancia barre:** cada vuelta pide un candado de PostgreSQL sin
   esperar (`pg_try_advisory_lock`); si otra instancia del API ya lo tiene,
   esa vuelta no hace nada.
9. **Interruptor** (variable de entorno `END_OF_DAY_SWEEP`): con `STAGE=prod`
   barre salvo `END_OF_DAY_SWEEP=0`; en cualquier otro `STAGE` solo barre con
   `END_OF_DAY_SWEEP=1`. Así un `.env` de desarrollo que apunte a otra base
   no cierra turnos de verdad. Al arrancar se escribe en el log si está
   encendido.
10. Sin auditoría por turno (como el monolito): el log dice cuántos cerró por
    negocio en cada vuelta en que cerró alguno.

Decisión D1 (2026-12-08, el dueño): tarea programada con `@nestjs/schedule@^6`.

Decisión D2 (2026-12-08): el interruptor de la regla 9, como el monolito
(el dueño aprobó seguir sin objetarlo; cambiarlo es una línea).

## Sin cambios / fuera de alcance

- Avisar a los televisores que el consultorio quedó libre (`modulo.liberado`):
  módulo 8.
- Que el administrador corrija "sin confirmar" desde un panel: spec aparte si
  se pide.
- Turnos `WAITING` que nadie llamó: se quedan como están (los de ayer ya no
  salen en la fila: SPEC-13 solo mira hoy).
- Demostración: no hay.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `package.json` | `@nestjs/schedule@^6` (D1) |
| `src/tickets/helpers/closing-time.ts` (+ `.spec.ts`) | `ticketExpires`, `earliestClosing` (puros) |
| `src/jobs/end-of-day/end-of-day.service.ts` | Nuevo. Una vuelta del barrido para todos los negocios |
| `src/jobs/end-of-day/end-of-day.job.ts` | Nuevo. `@Cron` cada minuto, interruptor, sin amontonar, candado entre instancias |
| `src/jobs/end-of-day/end-of-day.module.ts` | Nuevo |
| `src/app.module.ts` | `ScheduleModule.forRoot()` y el módulo |
| `src/tickets/tickets.service.ts` | `closeAutomatically(manager, id, now, closedBy)`: el cierre automático, compartido por "siguiente" (SPEC-15) y el barrido |
| `src/doctor-desk/ticket-calls.service.ts` | Usa `tickets.closeAutomatically` (sale su copia privada) |
| `src/jobs/end-of-day/end-of-day.job.spec.ts` | Unitarias del interruptor |
| `.env.template` | `END_OF_DAY_SWEEP` |

## Criterios de aceptación

1. Unitarias: `ticketExpires` antes y después de la hora; llamado tardío con
   su gracia y con el tope; `earliestClosing`.
2. En vivo (con `END_OF_DAY_SWEEP=1` y ajustes del negocio de prueba puestos
   para que la hora de cierre ya pasara): un turno `CALLED` queda `ATTENDED`
   automático con `closedBy = system:end-of-day` y su cita `ATTENDED`; un
   `WAITING` no cambia; uno `CALLED` de ayer también se cierra; uno con
   llamado reciente espera su gracia.
3. Con la hora de cierre aún lejos, no cierra nada.
4. `confirm-close` "No vino" sobre el cerrado de hoy lo deja `ABSENT`; `desk`
   lo muestra con `closedByEndOfDay: true` antes de corregirlo.
5. Sin `END_OF_DAY_SWEEP=1` en dev, el log dice que está apagado y no cierra.
6. `npm run build`, `npm run lint` y unitarias sin errores.

## Progreso

- [x] Aprobación del dueño (D1 librería, D2 interruptor)
- [x] Helpers puros + unitarias
- [x] Servicio y tarea programada
- [x] build, lint, unitarias; verificación contra la base

## Para el frontend

Nada nuevo que llamar. En la pantalla del consultorio, un turno con
`closedByEndOfDay: true` se rotula "Cerrado al terminar la jornada" y ofrece
"Sí vino" / "No vino" como cualquier "sin confirmar" de hoy (ya está en el
prompt de SPEC-15).

## Resultado

Verificada el 2026-12-08.

- `npm run build` y `npm run lint` limpios; Jest 15 suites, 196 pruebas
  (5 nuevas de `ticketExpires`/`earliestClosing`, 2 del interruptor).
- En vivo, **12/12** (API con `END_OF_DAY_SWEEP=1`, negocio `s16a-mxfjiqin`,
  script `verify-spec16.mjs` del scratchpad): log "encendido"; con la hora de
  cierre lejos, el de hoy sigue abierto y el de ayer se cierra; con la hora
  pasada, cierra el llamado hace 2 h (`system:end-of-day`, cita `ATTENDED`),
  no toca el `WAITING`, respeta la gracia del llamado de hace 5 min y lo
  cierra al vencerla; nunca ausente; `desk` lo muestra `NO_ANSWER` con
  `closedByEndOfDay`; "No vino" lo deja `ABSENT` y la cita `ARRIVED`; el de
  ayer da 400 "día anterior"; el log cuenta los cerrados por negocio.
- Al encenderlo también cerró los turnos abiertos que habían dejado las
  pruebas de SPEC-13 y 15 en la base local (negocios `s13a-*`, `s15a-*`).
- La API quedó otra vez sin `END_OF_DAY_SWEEP` (apagado, como en dev).
