# Plan de migración del monolito por módulos

Origen: `C:\Users\Daniel Rivero\Documents\Sistema De Turnos` (Next.js 16,
Prisma, PostgreSQL). Es **solo lectura**: de allí se sacan reglas, no se toca.

Cada módulo de abajo se convierte en **una spec** (`SPEC-NN`) cuando le llega
su turno. No se escriben todas por adelantado: cada una se escribe leyendo el
código del monolito en ese momento, porque esa es la fuente de verdad de las
reglas.

## Reglas de la migración

1. **La fuente de verdad del comportamiento es el monolito.** Validaciones,
   orden, estados, mensajes y casos borde se copian de `lib/<dominio>/` y de sus
   pruebas (`tests/*.test.mjs`, ~300 archivos). Antes de escribir una spec,
   lee las pruebas de ese dominio: ahí están los casos que ya rompieron.
2. **Todo es multi-negocio desde el primer módulo.** Cada entidad lleva
   `negocio` (`negocioId`), cada consulta filtra por el negocio del token, y
   cada `@unique` del monolito se vuelve `@Unique(['negocio', ...])`.
3. **Los índices escritos a mano del monolito** (nombres únicos sin distinguir
   mayúsculas, cupo manual único, etc.) se recrean con `@Index(..., { unique:
   true, where })` o en migración, ahora incluyendo `negocioId`.
4. **Copia todos los campos.** Un campo del monolito que se descarta en
   silencio es un bug.
5. Al cerrar cada spec: anotar aquí el módulo como hecho y qué rutas del
   monolito ya tienen equivalente.

## Módulos, en orden

Cada uno depende de los anteriores.

| # | Módulo | Origen en el monolito | Tablas | Spec | Estado |
| --- | --- | --- | --- | --- | --- |
| 1 | **Negocios y cuentas** (multi-negocio, login por usuario, roles, secciones, sesiones revocadas) | `lib/usuarios`, `lib/permissions`, `lib/auth*`, `app/api/usuarios`, `app/api/cuenta` | `usuarios`, `sesiones_revocadas` + nueva `negocios` | SPEC-02 | ✅ verificada |
| 2 | **Auditoría y seguridad** (registro de eventos, limitador de intentos, cifrado/huellas) | `lib/seguridad` | `eventos_seguridad` | SPEC-03 | ✅ verificada |
| 3 | **Catálogos** (servicios, consultorios, profesionales, programas, especialidades, alias, consultorio temporal/habitual) | `lib/turnos/reglas-catalogo*`, `lib/programas`, `lib/especialidades`, `lib/catalogo-del-medico`, `app/api/turnos/{servicios,modulos,profesionales,programas,especialidades,consultorio-temporal}` | `servicios`, `modulos`, `alias_consultorio`, `profesionales`, `programas`, `especialidades`, `profesionales_*`, `asignaciones_temporales_consultorio` | SPEC-04 (servicios y consultorios), SPEC-05 (programas y especialidades), SPEC-06 (profesionales) | SPEC-04, 05 y 06 ✅ verificadas · consultorio temporal y cupo pasan al módulo 5 |
| 4 | **Configuración del negocio** (ajustes, jornadas, reglas de cierre, marca/logo, fondos, nombres de secciones) | `lib/turnos/configuracion*`, `lib/marca`, `lib/fondos`, `app/api/turnos/{configuracion,reglas-de-cierre}`, `app/api/marca`, `app/api/fondos` | `configuracion`, `reglas_cierre_turnos` | SPEC-07 (ajustes: sonido, jornadas, cierre, nombres de secciones) | SPEC-07 ✅ verificada · fondo, cartelera y voz con módulos 9–10; logo y galería, spec propia |
| 5 | **Agenda y citas** (CRUD, carga diaria XML/Excel, llegada/admisiones, cambio de profesional, purga) | `lib/citas`, `app/api/turnos/citas/*`, `app/api/turnos/agenda/*` | `citas`, `cargas_citas` | SPEC-08 (citas a mano), SPEC-09 (parrilla del día + consultorio temporal y cupo), SPEC-10 (carga diaria y purga) | SPEC-08, 09 y 10 ✅ verificadas · la llegada pasa al módulo 6 |
| 6 | **Turnos** (generación al llegar, fila por médico, llamar, rellamar, atendido, ausente, cierre automático y fin de jornada) | `lib/turnos/reglas-{fila,llamado,cierre,recuperacion}*`, `barrido-fin-de-jornada`, `app/api/turnos/*` | `turnos`, `llamados_anteriores_rellamado` | SPEC-13 (llegada y turno), SPEC-15 (llamar y cerrar desde el consultorio), SPEC-16 (fin de jornada) | SPEC-13 y SPEC-15 ✅ verificadas · SPEC-16 verificada · ventanilla en SPEC-28 ✅ verificada |
| 7 | **Consultorio del médico** (entrada con PIN de 6 dígitos, sesión del médico, actividad, llamar desde su consultorio) | `lib/consultorio`, `app/api/consultorio/*`, `app/api/medico`, `app/api/profesionales/*/pin` | `pines_profesional`, `accesos_profesional` | SPEC-14 (entrada con PIN y sesión), SPEC-15 (pantalla del consultorio), SPEC-17 (equipos bloqueados y cierres que no llegaron) | SPEC-14, 15 y 17 ✅ verificadas |
| 8 | **Tiempo real** (canales en vivo para consultorio, panel y televisores) | `lib/realtime` (SSE en proceso) | — | SPEC-18 (canal del personal y del médico; el del televisor, con el módulo 9) | SPEC-18 ✅ verificada (televisor con el módulo 9) |
| 9 | **Televisores y cartelera** (vincular TV con PIN, grupos de TV, cobertura, estado de la cartelera, presentación) | `lib/pantallas`, `app/api/pantallas/*`, `app/api/turnos/pantalla` | `pantallas`, `pines_pantalla`, `grupos_tv*`, `pantallas_grupo`, `pines_generales_cedidos` | SPEC-19 (cartelera y sus ajustes), SPEC-20 (televisores: PIN, vincular, foto y canal), SPEC-21 (grupos de TV) | SPEC-19, SPEC-20 y SPEC-21 ✅ verificadas · voz con el módulo 10 · **SPEC-30** (salas con televisores, PIN por televisor; reemplaza grupos y PIN general) y **SPEC-31** (diseño de la pantalla) ✅ verificadas |
| 10 | **Voz del llamado** (frase, cola de voz, audio generado) | `lib/voz`, `app/api/pantallas/voz/*` | — | SPEC-22 (ajustes y texto del llamado), SPEC-23 (audio con Piper en el servidor) | SPEC-22 ✅ verificada · SPEC-23 ✅ verificada |

Notas del módulo 3: alias de consultorio van con el módulo 5 (los crea la
carga de citas); ocupación de hoy, después del módulo 6; unificar consultorios, descartado (2026-12-22).
El **consultorio temporal** (`asignaciones_temporales_consultorio`), el cambio
definitivo con **cupo** (hasta 2 médicos por puerta y jornada, 409 con
`onConflict: swap | continue`), `GET /professionals?date=` y las jornadas de hoy
se apoyan en las citas de cada médico: van en una spec propia con el módulo 5
(decisión del dueño al aprobar SPEC-06, 2026-12-06).

Fuera de la migración por ahora (ver `PRODUCT.md`): histórico,
demostración y simulación. Las **Estadísticas** (retiradas en el monolito)
se hicieron con su criterio escrito: SPEC-29 (`src/statistics`), verificada. La **ventanilla del operador** se reabrió y migró
aparte: SPEC-28 (`src/counter`), verificada. El **Historial de turnos**
y los **Reportes** (vivos en el monolito) se migraron aparte: SPEC-27
(`src/history`, `src/reports`), verificada.

## Decisiones que afectan a todos los módulos (resueltas 2026-12-05)

- **D1 — Contrato: rutas nuevas.** No se copia el contrato del monolito. Rutas
  REST por recurso, en inglés y kebab-case (estilo Vibetel), con el formato de
  error de Nest (`{ message, error, statusCode }`). Las **reglas** sí se copian
  del monolito; solo cambia la forma de la API. El frontend se adapta.
- **D2 — Tiempo real: SSE.** Se mantiene SSE como en el monolito, con `@Sse`
  de Nest. Nada de socket.io.
- **D3 — Negocio.** El **personal** entra solo con usuario y contraseña: el
  `username` es único en toda la plataforma y el negocio sale de la cuenta
  (cambio del 2026-12-05, SPEC-02 v3; antes se escribía el código). Cada
  negocio sigue teniendo un `code` (slug) único que **televisores y médicos**
  indican al vincular el equipo / entrar con PIN, porque un PIN sí se repite
  entre negocios.

## Glosario monolito → DigiTurno

Código, tablas y rutas en inglés; textos para el usuario en español. Usa
**siempre** estos nombres; si falta uno, añádelo aquí antes de usarlo.

| Monolito (español) | DigiTurno (código) | Ruta / tabla |
| --- | --- | --- |
| Negocio (nuevo; antes "hospital") | `Business` | `/businesses`, `businesses` |
| Usuario / funcionario | `User` | `/users`, `users` |
| Rol ADMINISTRADOR / OPERADOR | `UserRole.ADMIN` / `UserRole.OPERATOR` | |
| Secciones (permisos del operador) | `sections` | |
| Servicio | `Service` | `/services`, `services` |
| Modo de fila COMPARTIDA / POR_PROFESIONAL | `QueueMode.SHARED` / `QueueMode.BY_PROFESSIONAL` | |
| Clave externa (nombre en el reporte del hospital) | `externalKey` | |
| Módulo / consultorio | `Office` | `/offices`, `offices` |
| Profesional / médico | `Professional` | `/professionals`, `professionals` |
| Jornada MANANA / TARDE / COMPLETA | `Shift.MORNING` / `Shift.AFTERNOON` / `Shift.FULL_DAY` | |
| Jornada fija ("Siempre día completo") | `fixedShift` | |
| Consultorio fijo | `fixedOffice` | |
| Programas / especialidades del médico | `ProfessionalProgram` / `ProfessionalSpecialty` | `professional_programs`, `professional_specialties` |
| Programa | `Program` | `/programs` |
| Especialidad | `Specialty` | `/specialties` |
| Cita | `Appointment` | `/appointments` |
| Carga de citas | `AppointmentImport` | `/appointment-imports` |
| Horario del día (parrilla de Citas) | `schedule` | `/appointments/schedule` |
| Asignación temporal de consultorio | `TemporaryOfficeAssignment` | `/office-assignments`, `temporary_office_assignments` |
| Consultorio del día (temporal o habitual) | `dayOffice` / `officeOfDay` | `/professionals?date=` |
| Al chocar: intercambiar / continuar | `onConflict: 'swap' \| 'continue'` | |
| Cambio definitivo (consultorio habitual) | usual office | `/professionals/:id/usual-office` |
| Turno | `Ticket` | `/tickets` |
| Ventanilla (llamado del operador, fila compartida) | `Counter` | `/counter` |
| Turno de ventanilla (entregar turno sin cita) | `WalkInTicket` | `/walk-in-tickets` |
| Configuración | `BusinessSettings` | `/settings` |
| Pantalla / televisor | `Screen` | `/screens` |
| Grupo de TV | `ScreenGroup` | `/screen-groups` |
| Evento de seguridad | `SecurityEvent` | `security_events` |
| Canal en vivo (SSE) | `RealtimeService` | `/realtime/stream`, `/doctor/stream` |
| `turno.llamado` / `modulo.liberado` | `ticket.called` / `office.freed` | evento SSE |
| `fila.cambiada` / `cartelera.cambiada` | `queue.changed` / `board.changed` | evento SSE |
| `configuracion.cambiada` / `dia.cambiado` | `settings.changed` / `day.changed` | evento SSE |
| `latido` / `canal.listo` / `sesion.cerrada` | `heartbeat` / `channel.ready` / `session.closed` | control SSE |
| Casilla (de la pantalla) / puesto | `Slot` / `seat` | |
| Ventanilla de admisión (antes "puesto") | `Desk` (un `Office` de Admisiones con sala) | `/rooms/:id/desks`, `/desks/:id` |
| Módulo de admisiones | `Room` con ventanillas activas | `/admissions/rooms` |
| Enviar al consultorio | `refer` / `Referral` | `/admissions/tickets/:id/refer` |
| Cartelera (estado de la sala) | `board` / `BoardSlot` | `/tickets/board`, `/settings/board` |
| Columna de la cartelera / abreviatura | `BoardColumn` / `abbreviations` | `business_settings` |
| Pantalla / televisor, PIN de pantallas | `Screen` / `ScreenPin` | `screens`, `screen_pins`, `/screens/*` |
| `pantalla.desvinculada` | `screen.unlinked` | mensaje de control SSE |
