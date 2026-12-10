# SPEC-18 — Tiempo real: avisos en vivo para el personal y el consultorio

Estado: verificada (2026-12-08, v2; aprobada el 2026-12-08: D1 Bearer con cliente SSE sobre `fetch`, D2 sin datos del paciente, D3 `@Sse` sin tope de no leídos; el dueño confirmó SSE frente a WebSockets). Alcance: módulo 8. Un canal SSE por
negocio, con dos puertas: la del personal (JWT) y la del médico (token de
SPEC-14). Los avisos que publican los módulos ya hechos (turnos, citas,
catálogos, ajustes). **No** incluye la puerta del televisor ni los avisos de
televisores, logo y voz (módulos 9 y 10); el canal los deja listos para
añadirlos.

## Problema

Hoy la pantalla del consultorio relee `GET /doctor/desk` cada 5 segundos, y
admisiones, Citas y "Turnos en curso" no se enteran de nada si no recargan.
Con veinte pantallas eso son miles de peticiones por hora para enterarse de
cosas que pasan pocas veces, y aun así llegan tarde (un llamado se ve hasta 5
s después). En el monolito el servidor **avisa**: un canal SSE por el que
llegan los llamados, el consultorio que queda libre, la fila que cambió y los
cambios de catálogo, y cada pantalla relee solo lo que le toca.

## Solución

```
Acción (llamar, cerrar, llegada, cita, catálogo…) ─► RealtimeService.publish(businessId, evento)
                                                         │  (después de confirmar la transacción)
                                                         ▼
                                         Hub en memoria, un búfer por negocio
                                                         │
          GET /api/realtime/stream  (personal, JWT)  ◄───┤
          GET /api/doctor/stream    (médico, token)  ◄───┘   cada conexión: solo SU negocio
```

### Modelo de datos

Sin tablas: el hub vive en la memoria del proceso (un solo servidor, como el
monolito; con varias instancias haría falta un bus compartido, fuera de
alcance).

| Estructura (memoria) | Contenido | Tope |
| --- | --- | --- |
| Hub | `EventEmitter`; arranque al azar (`boot`) que identifica el proceso | — |
| Búfer por negocio | últimos eventos con su número y hora | 200 por negocio, 2 min para reenviar |
| Aforo | conexiones abiertas en total y por IP | 4 000 total; 400 por IP solo con `TRUST_PROXY=1` |
| Canales del médico | `professionalId` → conexiones abiertas, para cortarlas | — |
| Día de cada negocio conectado | último día visto en su zona horaria | — |

### Contrato de API

| Verbo | Ruta | Quién | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/realtime/stream` | Personal con sesión de un negocio (`@Auth(ADMIN, OPERATOR)`) | `text/event-stream` | 401, 403 (super admin: no tiene negocio), 503 aforo lleno con `Retry-After: 15` |
| GET | `/doctor/stream` | Médico con su token (`DoctorSessionGuard`) | `text/event-stream` | 401 (sesión cerrada, como el resto de `/doctor`), 503 |

Reanudación: la cabecera `Last-Event-ID` (la manda sola el cliente SSE al
reconectar) o `?since=<marca>` (máx. 64 caracteres).

**Formato.** Cada mensaje es `id: <marca>\ndata: <json>\n\n`. Los eventos de
datos llevan su propia marca `<boot>.<n>`; los mensajes de control llevan la
última marca hasta la que esa conexión ya está al día (v2: Nest numera 1, 2,
3… todo mensaje sin `id`, y el navegador devolvería ese número como
`Last-Event-ID`). El primer mensaje lleva además `retry: 1000`.

**Mensajes de control** (no traen datos que pintar):

| `type` | Cuándo |
| --- | --- |
| `heartbeat` | Cada 20 s, como evento con datos (un comentario no llega a `onmessage` y el cliente no notaría el silencio) |
| `channel.ready` `{ upToDate: boolean }` | Al abrir, después de reenviar lo perdido. `true`: ya recibió todo lo que pasó mientras estuvo fuera; `false`: tiene que pedir su estado completo una vez |
| `session.closed` | Solo en `/doctor/stream`: la sesión del médico se cerró; el servidor corta el canal |

**Eventos de datos** (nombres nuevos en inglés; glosario abajo):

| `type` | Campos | Lo publica |
| --- | --- | --- |
| `ticket.called` | `slot: Slot`, `repeated: boolean` | Llamar (`next`, `:id/call`), volver a llamar (`recall`) → `repeated: false`; repetir (`repeat`) → `true` |
| `office.freed` | `officeId`, `seat` | Atendido / ausente a mano (no la corrección de un automático); barrido de fin de jornada de un turno con consultorio |
| `queue.changed` | `serviceId`, `professionalId \| null` | Llegada (SPEC-13); corrección de un cierre automático; cita de **hoy** creada, movida, cancelada, cambiada de médico (las dos filas) o importada (una por fila, no por cita); consultorio temporal puesto o quitado; cambio definitivo de consultorio (cada médico movido) |
| `board.changed` | — | Cambio de médico de una cita ya llegada; consultorio temporal; cambio definitivo de consultorio |
| `settings.changed` | — | Crear/editar/borrar servicio, consultorio, profesional (y sus programas/especialidades), programa, especialidad; guardar ajustes y reglas de cierre (SPEC-07); cambio definitivo de consultorio |
| `day.changed` | — | Medianoche en la zona horaria del negocio (un aviso por negocio con canales abiertos) |

```ts
interface Slot {            // la casilla del llamado; sin id del turno
  officeId: string;
  officeName: string;
  officeNumber: number | null;   // número efectivo (SPEC-04)
  seat: string;                  // `${officeId}:${professionalId}` o `officeId`
  serviceId: string;
  serviceName: string;
  professionalId: string | null;
  professionalName: string | null;
  code: string;                  // C-007
  calledAt: string;              // ISO
  timesCalled: number;
  nextCode: string | null;       // el que sigue en la fila de ese médico (previsión)
}
```

### Reglas de negocio

**El hub**

1. Un evento se publica **después** de confirmar la transacción que lo
   causa, y **nunca tumba la acción**: si armarlo o publicarlo falla, se
   registra en el log y la respuesta sigue igual (el monolito: un llamado
   quedaba hecho sin campana y el médico veía un error).
2. Todo es por negocio: un evento lleva su `businessId` (no viaja al
   cliente) y cada conexión recibe solo los de su negocio.
3. Cada evento recibe la marca `<boot>.<n>`, con `n` consecutivo **por
   negocio**. Se guardan los últimos 200 de cada negocio.
4. Al reconectar con una marca: si es de este proceso y negocio, ninguno de
   los perdidos falta del búfer y ninguno tiene más de **2 minutos**, se
   reenvían en orden y `channel.ready.upToDate = true`; si no se puede
   garantizar (otro proceso, marca rara o del futuro, descartados, viejos), no
   se reenvía nada y `upToDate = false`. Marca igual a la última: nada que
   reenviar, `true`. Sin marca: `false`. Reenviar llamados de un corte largo
   haría sonar la campana por cada uno como si acabaran de pasar.
5. Reenviar lo perdido, mandar `channel.ready` y suscribirse ocurren en el
   mismo turno de ejecución: ningún evento se cuela entre medio ni llega dos
   veces.

**La conexión**

6. Latido cada 20 s. **Reciclado**: el servidor cierra cada conexión entre 4
   y 6 minutos después de abrirla (al azar, para que no reconecten todas a la
   vez); el cliente reconecta solo y, con `Last-Event-ID`, recibe solo lo
   perdido. Así una conexión muerta en silencio (corte de internet) no retiene
   su plaza más que eso.
7. Al cerrarse la petición (el cliente se fue) se sueltan suscripción,
   temporizadores y plaza en el acto. Soltar es idempotente.
8. **Aforo**: 4 000 conexiones abiertas en total (`REALTIME_MAX_CONNECTIONS`)
   y 400 por IP (`REALTIME_MAX_CONNECTIONS_PER_IP`) solo con `TRUST_PROXY=1`
   (sin proxy la IP no es de fiar). Lleno → 503 "La pantalla no se puede
   conectar en este momento porque el servidor ya atiende todas las
   conexiones en vivo que admite. Se reintentará sola en unos segundos." con
   `Retry-After: 15`, y `CANAL_EN_VIVO_RECHAZADO` (al log) como mucho una vez
   cada 10 s. Un valor inválido en el entorno no apaga el tope.
9. **Medianoche**: un reloj por negocio con canales abiertos publica
   `day.changed` una vez, un segundo después de la medianoche en su zona.

**La puerta del médico**

10. Se valida la sesión al abrir (como el resto de `/doctor`). Abrir y
    mantener el canal **no** cuenta como actividad (si contara, una pantalla
    abandonada no se cerraría a las 3 horas).
11. Se corta **en el acto** con `session.closed` cuando se cierra la sesión:
    entra en otro equipo, sale ("Cambiar de médico"), le cambian, desactivan
    o borran el PIN, o lo desactivan. Respaldo: cada canal revalida su sesión
    cada **60 s** (incluye el cierre por 3 h sin uso); un error al revalidar
    (base caída) no corta.
12. El médico recibe todos los eventos de su negocio; su pantalla decide qué
    le toca (regla 14).

**Para quien escucha (contrato con el frontend)**

13. Un mensaje que no se entiende (tipo desconocido o forma rara) se ignora.
14. Qué relee cada pantalla: el consultorio relee `desk` con `ticket.called`
    de **su** consultorio, `office.freed` de su consultorio, `queue.changed`
    de su servicio y médico, `settings.changed` y `day.changed`; admisiones,
    Citas y "Turnos en curso" releen su lista con cualquier evento de datos.
    Silencio de 65 s (3 latidos + 5 s) = conexión muerta: reconectar.
15. Mientras el canal esté abierto, las pantallas dejan de releer cada 5 s;
    sin canal (503 o caído), vuelven a releer cada 15 s hasta reconectar.

Decisión D1 (2026-12-08): **Bearer en la cabecera** con un cliente SSE sobre
`fetch` (p. ej. `@microsoft/fetch-event-source`); el token nunca va en la URL.

Decisión D2 (2026-12-08): la casilla **no** lleva datos del paciente hasta el
módulo 9.

Decisión D3 (2026-12-08): **`@Sse`** de Nest, sin el tope de mensajes sin
leer; lo cubre el reciclado de 4–6 min.

## Sin cambios / fuera de alcance

- Puerta del televisor (`pantallas/stream`), `pantalla.desvinculada`,
  filtro por grupo de TV, `marca.cambiada` (logo), `voz.prueba`: módulos 9 y
  10. El hub y el formato ya los admiten.
- `datos.reiniciados` (panel de simulación): fuera de la migración.
- Completar la casilla con programa y especialidad del médico (voz y
  columnas del televisor): módulos 9 y 10.
- Ventanilla y fila compartida: fuera de alcance.
- Varias instancias del servidor (Redis pub/sub): fuera de alcance.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/realtime/realtime.module.ts` | Nuevo, global: hub, aforo, canales del médico |
| `src/realtime/realtime.service.ts` | `publish(businessId, event)` que nunca lanza; `stream(...)` que arma el `Observable` |
| `src/realtime/realtime.controller.ts` | `GET /realtime/stream` (`@Sse`) |
| `src/realtime/interfaces/realtime-event.ts` | Tipos de eventos y mensajes de control |
| `src/realtime/helpers/hub.ts`, `capacity.ts`, `midnight.ts` (+ `.spec.ts`) | Puros: búfer y reanudación, aforo, próxima medianoche por zona |
| `src/realtime/helpers/slot.ts` | Arma la casilla de un turno llamado |
| `src/doctor-desk/doctor-desk.controller.ts` | `GET /doctor/stream` (`@Sse`) |
| `src/doctor-access/pins.service.ts`, `doctor-session.service.ts`, `src/professionals/professionals.service.ts` | Al cerrar sesiones: cortar los canales del médico |
| `src/doctor-desk/ticket-calls.service.ts` | `ticket.called`, `office.freed`, `queue.changed` (corrección) |
| `src/jobs/end-of-day/end-of-day.service.ts` | `office.freed` |
| `src/appointments/appointments.service.ts`, `src/appointment-imports/*` | `queue.changed` (agenda de hoy y llegada), `board.changed` |
| `src/office-assignments/office-assignments.service.ts`, `src/professionals/professionals.service.ts` | `queue.changed`, `board.changed`, `settings.changed` |
| `src/services/*`, `src/offices/*`, `src/programs/*`, `src/specialties/*`, `src/settings/*` | `settings.changed` |
| `src/main.ts` | Nada nuevo si `@Sse` basta (CORS ya abierto) |
| `.env.template` | `REALTIME_MAX_CONNECTIONS`, `REALTIME_MAX_CONNECTIONS_PER_IP` |
| `docs/MIGRACION.md` | Glosario de eventos |

Glosario (para `docs/MIGRACION.md`): `turno.llamado` → `ticket.called`,
`modulo.liberado` → `office.freed`, `fila.cambiada` → `queue.changed`,
`cartelera.cambiada` → `board.changed`, `configuracion.cambiada` →
`settings.changed`, `dia.cambiado` → `day.changed`, `latido` →
`heartbeat`, `canal.listo` → `channel.ready`, `sesion.cerrada` →
`session.closed`, casilla → `Slot`, puesto → `seat`.

## Para el frontend

- Un cliente SSE para las dos puertas (según D1), con reconexión,
  `Last-Event-ID`, vigilancia de silencio de 65 s y "al volver al frente,
  rehacer el canal si no llegó nada en 25 s".
- Consultorio: deja de releer cada 5 s; relee `desk` según la regla 14; con
  `session.closed` vuelve a la pantalla del PIN sin reintentar.
- Admisiones, Citas, "Turnos en curso": releen su lista con los eventos de
  datos; con `channel.ready.upToDate = false`, una relectura completa.
- Se entrega un prompt al verificar.

## Criterios de aceptación

1. Personal y médico abren su canal: `retry`, `channel.ready` con `upToDate:
   false`, y latido.
2. Llamar en el consultorio → `ticket.called` en los canales de **su**
   negocio (no en otro negocio), con la casilla sin id del turno ni datos del
   paciente; repetir → `repeated: true`; atendido → `office.freed`.
3. Llegada → `queue.changed` con el servicio y el médico; cita de mañana → nada.
4. Editar un servicio → `settings.changed`.
5. Reconectar con `Last-Event-ID` reciente → reenvía lo perdido en orden y
   `upToDate: true`; con una marca de otro arranque o vieja → `false` sin
   reenviar.
6. Médico: entrar en otro equipo, cambiar su PIN o salir → `session.closed` y
   el canal se cierra; con el token cerrado → 401.
7. Super admin → 403; sin token → 401; aforo lleno (tope bajado por entorno)
   → 503 con `Retry-After`.
8. Reciclado: la conexión se cierra sola (con un tope corto en la prueba).
9. Una acción cuyo aviso falla sigue respondiendo bien.
10. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3 como se recomendaron)
- [x] Hub, aforo y medianoche (puros + unitarias)
- [x] Puertas del personal y del médico
- [x] Avisos desde turnos y consultorio
- [x] Avisos desde citas, catálogos y ajustes
- [x] Corte del canal del médico
- [x] Verificación contra la API
- [x] Prompt para el frontend (`docs/prompts/SPEC-18-frontend.md`)
- [ ] El frontend lo prueba por el túnel

## Resultado

Verificada el 2026-12-08: **33/33** en vivo (negocio `s18a-mxfkuetf`, script
`verify-spec18.mjs` con un cliente SSE sobre `fetch`, API con
`REALTIME_RECYCLE_MS=20000` y `REALTIME_MAX_CONNECTIONS=12`) + 11 unitarias
(`src/realtime/helpers/realtime.spec.ts`). `build`, `lint` y las 226 pruebas,
sin errores.

Implementado:

- `src/realtime`: `RealtimeHub` (búfer y reanudación por negocio),
  `Capacity` (aforo), `timing.ts` (latido, reciclado, medianoche) y
  `RealtimeService` (`publish` que nunca lanza, `queuesChanged`,
  `professionalsMoved`, `closeDoctorChannels`, `watchDoctor`, `open`).
  `GET /realtime/stream`. Módulo global.
- `@AnnounceSettingsChanged()` (interceptor): `settings.changed` después de
  una respuesta buena en servicios, consultorios, programas, especialidades,
  ajustes, reglas de cierre, médicos (crear, editar, programas,
  especialidades) y recalcular jornadas.
- `GET /doctor/stream` en `DoctorDeskController`; `stillValid` en
  `DoctorSessionService` revalida cada 60 s sin contar como actividad.
- Avisos en `TicketCallsService` (llamar, repetir, volver a llamar, cerrar y
  corregir), `EndOfDayService`, `AppointmentsService` (crear, mover, cancelar
  y cambiar de médico, solo si es de hoy; llegada),
  `AppointmentImportsService`, `OfficeAssignmentsService` y la mudanza
  definitiva en `ProfessionalsService`.
- Corte del canal del médico al entrar en otro equipo, al salir, al cambiar,
  desactivar o borrar su PIN y al desactivar al médico.
- `REALTIME_RECYCLE_MS` existe solo para las pruebas: no va en
  `.env.template`.

Hallazgo (v2): `@Sse` le pone `id: 1, 2, 3…` a todo mensaje sin `id`, así
que un latido rompía la reanudación. Corregido: el control lleva la marca de
la conexión.

Sin probar en vivo: `board.changed` del consultorio temporal (va por el mismo
camino que la mudanza, `professionalsMoved`), el reloj de medianoche (solo
unitaria) y un aviso que falla (lo cubre el `try/catch` de `publish`).
