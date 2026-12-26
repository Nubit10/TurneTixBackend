# DigiTurno — backend NestJS

API de DigiTurno: sistema de turnos **multi-negocio**. NestJS 11 · TypeORM ·
PostgreSQL · JWT (Passport).

**Es una migración.** El backend sale, módulo por módulo, del monolito Next.js
`C:\Users\Daniel Rivero\Documents\Sistema De Turnos` (un solo hospital).
Ese monolito es la **fuente de verdad de las reglas** y es de solo lectura.
Producto: `PRODUCT.md`. Plan, orden de módulos y decisiones abiertas:
`docs/MIGRACION.md`. Pruebas del frontend vía ngrok: `docs/NGROK.md`.

> **Las conversaciones se borran.** Este archivo es la memoria del proyecto.
> Todo agente (o persona) que empiece una sesión **lee este archivo completo
> primero**, y antes de terminar **actualiza la sección "Estado"**. Si algo no
> está escrito aquí o en `docs/specs/`, no existe para la próxima sesión.

---

## Estado

> Única fuente de verdad del avance. Se actualiza al cerrar cada sesión.

**Fase:** 3 — Migrando: los 10 módulos de la tabla, completos, más Historial y Reportes (SPEC-27), la ventanilla (SPEC-28), Estadísticas (SPEC-29), y Salas con televisores (SPEC-30) y su diseño de pantalla (SPEC-31), Admisiones (SPEC-36), turnos con nombre y número de orden (SPEC-39), que reemplazan los grupos de TV y el PIN general; desde SPEC-38 el TV muestra consultorios y tiene varios aparatos. Módulos 1–8 completos (SPEC-13 a 18 verificadas; ventanilla fuera de alcance; el canal del televisor va con el módulo 9). Módulo 9 completo: SPEC-19 (cartelera), SPEC-20 (televisores) y SPEC-21 (grupos de TV) verificadas. Módulo 10 completo: SPEC-22 (voz: ajustes y texto) y SPEC-23 (audio con Piper) verificadas. Módulos 1, 2 y 3 (catálogos: SPEC-04, 05 y 06) verificados;
módulo 4: SPEC-07 (ajustes del negocio) verificada. Módulo 5 partido en
SPEC-08/09/10, las tres verificadas: módulo 5 completo (la llegada va con el
módulo 6).
**Producto:** definido (`PRODUCT.md`): turnero multi-negocio migrado del monolito.
**Decisiones globales (resueltas):** rutas nuevas REST en inglés (no se copia
el contrato del monolito, sí sus reglas), tiempo real por SSE, negocio
identificado por su cuenta: el personal entra solo con usuario y contraseña
(`username` único en toda la plataforma, D3 v3); televisores y médicos usarán
el código del negocio. Glosario obligatorio en `docs/MIGRACION.md`.
**Siguiente paso:** los 10 módulos de `docs/MIGRACION.md` están migrados.
SPEC-24 (logo del negocio en Cloudinary) verificada. SPEC-25 (médico
solo con PIN) descartada: el médico sigue entrando con el código del
negocio. SPEC-26 (galería de imágenes y videos para el fondo del TV) verificada.
SPEC-27 (Historial de turnos y Reportes) verificada. SPEC-28 (ventanilla)
verificada. SPEC-29 (Estadísticas) verificada. SPEC-30 (salas con
televisores, PIN por televisor) y SPEC-31 (diseño de la pantalla del TV)
verificadas: **ya no hay grupos de TV ni PIN general** (`/screen-groups`,
`GET /screens`, `POST /screens/pin` y `PUT /screens/:id/group` no existen).
Migración local hecha con `scripts/sql/spec30-salas.sql` (una base local
vieja con grupos la necesita antes de arrancar). SPEC-32 (integraciones por
API, webhook o WebSocket) **verificada**: `src/integrations`, panel
`/integrations`, API `/v1/integration/*`, WebSocket `/api/v1/integration/ws`,
manifiesto público `/v1/integration/spec` y OpenAPI propio; disparadores de
Postgres sobre `appointments` y `tickets` (se instalan solos al arrancar).
**SPEC-38** (TV por consultorios y varios aparatos por TV) **verificada**:
`show` room/offices/all, `PUT /rooms/:id/offices`, `offices.roomId`,
`screen_devices` (hasta 3, voz por aparato), `PATCH/DELETE /screen-devices/:id`,
`GET /screens/uncovered-offices`; prompt `docs/prompts/SPEC-38-frontend.md`.
Base local migrada con `scripts/sql/spec38-televisores.sql`; los TV de la base
quedaron sin aparatos (hay que volver a vincularlos). **SPEC-33** (personal
con el usuario de su sistema) **descartada** por la SPEC-54. **El túnel ya no es requisito para probar** (el dueño, 2026-12-22): los dos repos están
en este equipo; solo sirve cuando el compañero del frontend prueba desde su PC. **No hay specs aprobadas
pendientes**. **SPEC-49** (formatos de carga por negocio: el Excel de Kubapp entra solo y sin
documento; los demás los configura el administrador una vez, con vista previa; citas que
cambiaron de hora se mueven; buscar por nombre) **verificada**: `helpers/report-format.ts` e
`import-formats.service.ts` en `src/appointment-imports`, `POST /appointments/import/preview`,
`/appointment-import-formats`, `{ name }` en `POST /appointments/search`,
`appointments.patientDocument` puede ser `null`; fuera de dev, antes de desplegar,
`scripts/sql/spec49-formatos-de-carga.sql`; prompt `docs/prompts/SPEC-49-frontend.md`. **Falta**
conectar el frontend (lo hace el compañero). **SPEC-50** (la purga borra también el nombre en
los turnos, vengan o no de una cita) **verificada**: `purge()` y `countToPurge()` en
`src/appointment-imports`; sin columnas nuevas ni cambios en el frontend. **SPEC-45** (nombre del negocio en el televisor y «Turnos en curso»
sin el permiso de Reportes) **verificada**: `name` en `/brand`, `/screens/brand` y
`brand.changed` (también al renombrar el negocio), `GET /tickets/today`; prompt `docs/prompts/SPEC-45-frontend.md`. **SPEC-46** (flujos que se
contradicen: no se desactiva nada con pacientes en la sala, las ventanillas solo se
cambian en Admisiones; `isDesk` e `isAdmissions`) **verificada**; prompt
`docs/prompts/SPEC-46-frontend.md`. **SPEC-47** (el portero elige la admisión entre las
suyas; ventanilla fija o elegida al entrar) **verificada**; fuera de dev, antes de
desplegar, `scripts/sql/spec47-admisiones-del-portero.sql`; prompt
`docs/prompts/SPEC-47-frontend.md`. **SPEC-48** (Admisiones registra la llegada de la cita
al enviar al médico, `withAppointment`; `bookable` por médico; médico y consultorio al
buscar por documento) **verificada**; prompt `docs/prompts/SPEC-48-frontend.md`.
Unificar consultorios y red del hospital, descartadas (el dueño, 2026-12-22). **Hecho (2026-12-22): la API del 3010 y la base local ya
están en la versión nueva** (fase 2 de SPEC-42, SPEC-44 y SPEC-45); copia y vuelta
atrás en `docs/PASAR-A-LA-FASE-2.md`. **SPEC-44** (persona por ventanilla; desde la v2, lo que muestra un televisor se cambia siempre)
**verificada**: `offices.assignedUserId`, `userId` en `/rooms/:id/desks` y `/desks/:id`,
`assignedTo`; prompt
`docs/prompts/SPEC-44-frontend.md`. **SPEC-43** (nombre del consultorio en la pantalla) **verificada**:
`offices.screenName` es lo que ve y oye el paciente (cartelera, comprobante,
voz) en lugar del número; `officeOnScreen()` para el paciente,
`effectiveNumber()` y `name` para el personal y la carga; `POST /offices` con
`number`, `roomId` y `screenName`; `board.changed` al cambiarlo; prompt
`docs/prompts/SPEC-43-frontend.md`; fuera de dev, antes de desplegar,
`scripts/sql/spec43-nombre-en-pantalla.sql`. v2: la carga reconoce también por
su nombre un consultorio creado a mano (`manualOfficeNamed`). El **frontend está en
`D:\MVPs\DigiTurno\TurneTiFrontend`** (desde el 2026-12-22 lo trabaja **el compañero
en su PC**: aquí no se modifica salvo que el dueño lo pida; se entregan prompts) y ya funciona contra la fase 2 (probado en local, no por el túnel). **SPEC-42** (sin códigos, números de turno ni prefijos: siempre el
nombre) **en curso**: **fases 1 y 2 verificadas**, y la base local y el
3010 ya en la fase 2 (2026-12-22). Fuera de dev, en orden: contar con
`scripts/sql/spec42-usos-viejos.sql`, parar la API, `pg_dump`,
`scripts/sql/spec42-fase2.sql`, `scripts/sql/spec44-persona-por-ventanilla.sql`,
compilar y arrancar. La fase 2 quita `code`,
`number`, `label`, `nextCode` y `prefix`, exige nombre y apellido, corrige al leer
la columna y la pieza `code` guardadas, y agrega `POST /appointments/schedule/search`
y `/schedule/:professionalId/search`. Después del 2026-12-28: `businessCode`,
`business.code` y el logo por código. Prompts
`docs/prompts/SPEC-42-fase-1-frontend.md` y `SPEC-42-fase-2-frontend.md`. **SPEC-41** (ventanillas de admisiones y envío al consultorio)
**verificada**: un televisor muestra consultorios (`show`, con `none`),
admisiones (`showAdmissions`) o las dos cosas; los puestos se llaman
**ventanillas** (rutas `desks` sin cambio) y la pantalla `counter`, "Turnos
por servicio"; módulo sugerido (`suggested`, `roomId` opcional al registrar);
`user_referral_offices` (`referralOfficeIds`), `GET /admissions/destinations`,
`POST /admissions/tickets/:id/refer` y `/admissions/direct`
(`src/admissions/referrals.service.ts`), `tickets.referredFromId`,
`referred`/`fromAdmissions` en `GET /doctor/desk`; prompt
`docs/prompts/SPEC-41-frontend.md`. Fuera de dev, correr
`scripts/sql/spec41-ventanillas.sql` antes de desplegar. **SPEC-40** (adaptadores de agenda: Salud Plus como adaptador
propio) **verificada** con un servidor simulado (37/37): `adapter`
`generic`/`saludplus` en `/integration-connector`, `src/integrations/connector/adapters`
(token `POST /api/auth/token` reusado, `citas-rango` de 500, `detalle` solo de
citas nuevas, 300 por ciclo), enlace de médicos por nombre o a mano
(`PUT /integration-connector/professional-links`, `professionalLinks`),
ambiente `local` solo en dev con `SALUDPLUS_DEV_URL`; prompt
`docs/prompts/SPEC-40-frontend.md`. Falta probarla contra `api-pruebas` con
credenciales reales (el dueño las pone en el formulario). OpenAPI de Salud Plus: `https://api-pruebas.saludplus.co/scalar/openapi/<modulo>.json`
(`citas`, `saludplus`). **SPEC-39** (turnos con nombre y número de orden, en vez de `CPM-001`) **verificada**:
`tickets.number` y `queueRef` (fila del médico, servicio o sala, por día),
`number`/`label`/`personName` en pantallas con sesión, `publicName`/`place`/
`nextNumber` en el TV y `ticket.called`, ventanilla con `firstName`/`lastName`
obligatorios, pieza de voz `number`; prompt `docs/prompts/SPEC-39-frontend.md`.
Fuera de dev, correr `scripts/sql/spec39-numeros.sql` al desplegar.
**SPEC-52** (el backend al día con el frontend: textos, servicio completo en la cartelera y la
liviana del consultorio 1 en adelante) **implementada**; falta un llamado real en un televisor.
**Desde el 2026-12-23 el dueño cambia los dos proyectos juntos en su equipo** (carpeta
`Turnetix`, frontend y backend lado a lado): allí ya no se entrega un prompt, se aplica el cambio.
**SPEC-53** (cuatro voces para elegir con Supertonic, sin llaves, y el audio listo desde la
llegada) **implementada**; falta que el dueño apruebe las voces y medir en la VPS.
**SPEC-54** (un solo ingreso, con las cuentas de Turnetix; la contraseña propia se cambia en Usuarios
con la actual; y `icon` en la cartelera: diente o fonendoscopio) **implementada**. Fuera de dev, correr
`scripts/sql/spec54-un-solo-ingreso.sql` al desplegar.
**SPEC-55** (soporte técnico: tickets de todos los roles con archivos que se borran al cerrar, horario,
prioridad y avisos por Web Push) **implementada**; falta un aviso real en un celular (HTTPS). Fuera de
dev, `scripts/sql/spec55-soporte.sql` y `SUPPORT_FILES_DIR` fuera del código. **SPEC-56** (clientes con
sus sedes, planes, pagos, vencimientos, topes de televisores y «Mis sedes») **implementada**; falta que
el dueño la revise. Una sede es un negocio unido a un cliente (`organizations`). Los precios los manda el
panel (`/platform/plans`): `src/platform/helpers/first-plans.ts` solo se usa en una base sin planes, y
nunca salen a una institución ni a la página pública. Fuera de dev,
`scripts/sql/spec56-clientes-y-planes.sql` antes de desplegar.
**SPEC-57** (auditoría: archivos trucados, avalanchas, frenos que se saltaban, webhooks hacia la red
interna, consultorios sin sala y velocidad) **implementada** y atacada en una copia de la base; falta la
puerta real (nginx y HTTPS en la VPS). En producción: `STAGE=prod`, `TRUST_PROXY=1` y `JWT_SECRET` de 32
letras o más (sin él no arranca); guía en `docs/despliegue.md` del frontend.
**SPEC-58** (el dueño fija el horario del soporte y los días que cierra; los avisos de tickets se
reintentan, esperan una semana y suenan a toda hora) **implementada**: tabla `support_hours`,
`GET/PUT /platform/support/hours`. v2: fuera de servicio no entran tickets ni mensajes (409
`support_off_hours`), salvo con `acceptsOffHours` o prioridad. Fuera de dev,
`scripts/sql/spec58-horario-de-soporte.sql` antes de desplegar.
**SPEC-59** (chat del soporte: escribiendo, en línea y saludo automático) **implementada**: señales sin
guardar en `src/realtime/helpers/live-signals.ts`, `POST …/tickets/:id/typing`, `other` y `automatic`.
Fuera de dev, `scripts/sql/spec59-chat-del-soporte.sql` antes de desplegar.
**SPEC-60** (`GET /my-plan` completo y sin precios, y `business.institution` en los tickets)
**implementada**: solo campos nuevos, sin SQL.
**SPEC-61** (cada televisor tiene una sola lista con los consultorios y las ventanillas que muestra; un
consultorio ya no tiene sala) **implementada**: sin `show`, `showAdmissions` ni `PUT /rooms/:id/offices`;
`screenIds` opcional al crear. **En toda base, también en dev, antes de arrancar esta versión:** parar la API,
`pg_dump` y `scripts/sql/spec61-una-lista-por-televisor.sql`; al revés, los televisores quedan vacíos.
**SPEC-62** (piso → sala de espera → consultorios y ventanillas; el televisor muestra salas de su piso) **implementada**.
**En toda base, antes de arrancar esta versión:** parar la API, `pg_dump`, `spec61-…sql` si falta y
`scripts/sql/spec62-pisos-y-salas.sql`.
**SPEC-63** (funciones de las ventanillas, y cada ventanilla con su fila: el portero elige a cuál va la persona)
**implementada**. Antes de arrancarla, en toda base: parar la API, `pg_dump` y
`scripts/sql/spec63-funciones-de-ventanillas.sql`, después del de la SPEC-62.
**SPEC-64** (periodo gratuito de un cliente, opcional: `organizations.trialEndsOn` y estado `TRIAL`)
**implementada**. Fuera de dev, `scripts/sql/spec64-periodo-gratuito.sql` antes de arrancar.
**SPEC-65** (varias sedes y sus administradores, televisores incluidos en el plan, sin puesta en marcha) **implementada**,
La base local y el 3010 ya están en esa versión.
**En toda base, también en dev, antes de arrancar esta versión:** parar la API, `pg_dump` y
`scripts/sql/spec65-sedes-y-televisores.sql`; al revés, se pierden los televisores contratados.
**SPEC-66** (la publicidad no se cobra ni sale en los planes) **implementada**. En toda base que ya
exista, antes de arrancarla: parar la API, `pg_dump` y `scripts/sql/spec66-sin-cobro-de-publicidad.sql`, después del de
la SPEC-65. **Una base nueva** se crea con `scripts/sql/esquema-inicial.sql`, que se vuelve a sacar al cambiar una
entidad. Para la VPS: `deploy/` y, en el Frontend,
`docs/vps-demo-cliqcut.md` (`demo.cliqcut.com`). **En esa VPS ya corren el turnero de un solo cliente (PM2 `turnos`, nginx
`turnos`), Grafana y CliqCut: no se tocan.** Lo nuestro se llama siempre `turnetix…` y va en PM2.
`deploy/superadmin.sh` pone las credenciales del super administrador.
**SPEC-52 a 66 están en GitHub** (`main`), con la SPEC-24 v3 y la SPEC-44 v2, desde el 2026-12-26, a pedido del dueño.
La API del 3010 y la base local ya están en esa versión. Lo de
antes, en `D:\MVPs\DigiTurno\respaldos`: `antes-de-spec49-y-50-2026-12-22.dump` y `dist-spec48-2026-12-22/`.
SPEC-34 (conector que entra al sistema del negocio y trae la agenda)
**verificada** (D2 solo agenda, D3 uno por negocio): `src/integrations/connector`,
`/integration-connector` (GET/PUT/DELETE, `test`, `sync`), ciclo cada minuto,
evento `connector.changed`; prompt `docs/prompts/SPEC-34-frontend.md`. Falta
probarlo contra Salud Plus real (su documentación de API).
SPEC-35 (pantalla solo de publicidad) **verificada**: Turnos se puede
esconder, `layout.showHeader`, `adsOnly`; prompt para el frontend en
`docs/prompts/SPEC-35-frontend.md`.
SPEC-36 (admisiones: admisionista y portero, **quita el rol Operador**)
**verificada**: `src/admissions`, puestos en `/rooms/:id/desks` y `/desks/:id`,
roles `ADMISSIONS`/`PORTER`, `users.roomId`; prompt en
`docs/prompts/SPEC-36-frontend.md`. Una base vieja con `OPERATOR` necesita
`scripts/sql/spec36-roles.sql` **antes** de arrancar (la local ya está migrada).
SPEC-37 (entrar sin el código del negocio) **verificada**: el TV pide
`POST /screens/pairing` y muestra un código de 6 dígitos + QR; el admin lo
vincula con `POST /rooms/:id/screens/pair` o `POST /screens/:id/pair`; el
médico entra con `POST /doctor/session { pin: "AAA-999999" }` (único en la
plataforma, `format` `v1`/`v2`, `POST /professional-pins/upgrade`). Transición
hasta `LEGACY_ACCESS_UNTIL` (vacío = 2026-12-28): PIN viejo con código y
`POST /screens/link`; después 401/410. Prompt `docs/prompts/SPEC-37-frontend.md`.
En la base local, `prueba` ya tiene PIN `v2`; `hospital-chinu` sigue con `v1`.
Para la VPS: `npm run voz:instalar` y ffmpeg, con `docs/VOZ-VPS.md` (SPEC-53). El
barrido de fin de jornada (SPEC-16) está apagado en dev: `END_OF_DAY_SWEEP=1`.
**Televisores** (2026-12-23): guía en `docs/TELEVISORES.md`. **Primera opción del dueño: un TV
Box con Google TV y el APK**; segunda, la **cartelera liviana** en el navegador del televisor
(**SPEC-51, verificada**: `src/tv-lite`, `GET /api/tv`, ES5; ya abre en `DOMINIO/api/tv`);
tercera, `scripts/televisor/pantalla-fija.cmd` (Chrome fijo en un PC). El dominio definitivo
será `turnetix.com`; mientras, puede ser otro: no se escribe en el código. **Falta** que el
compañero aplique `docs/prompts/SPEC-51-frontend.md` (para que `DOMINIO/tv` dé la liviana a
los televisores) y `docs/prompts/TELEVISOR-frontend.md` con su parche del APK
(`docs/prompts/televisor/`), compilar el APK con el dominio real y probar en televisores de verdad.
El dueño entrega al frontend los prompts de SPEC-51 (cartelera liviana en `/tv`,
`docs/prompts/SPEC-51-frontend.md`), SPEC-49 (formatos de carga y citas sin
documento, `docs/prompts/SPEC-49-frontend.md`), SPEC-43 (nombre del consultorio en
la pantalla, `docs/prompts/SPEC-43-frontend.md`), SPEC-42 (fase 2: se quitan los
códigos, `docs/prompts/SPEC-42-fase-2-frontend.md`), SPEC-41 (ventanillas y envío al
consultorio, `docs/prompts/SPEC-41-frontend.md`), SPEC-39
(turnos con nombre y número, `docs/prompts/SPEC-39-frontend.md`), SPEC-38
(televisor por consultorios y aparatos, `docs/prompts/SPEC-38-frontend.md`), SPEC-34
(conector, `docs/prompts/SPEC-34-frontend.md`), SPEC-37
(entrar sin código, `docs/prompts/SPEC-37-frontend.md`), SPEC-36
(admisiones, `docs/prompts/SPEC-36-frontend.md`), SPEC-35, SPEC-32
(integraciones: panel y página pública de desarrolladores,
`docs/prompts/SPEC-32-frontend.md`), SPEC-30/31
(salas, televisores y diseño, `docs/prompts/SPEC-30-31-frontend.md`; reemplaza
los de SPEC-20/21 en lo del PIN general y los grupos), SPEC-29
(estadísticas, `docs/prompts/SPEC-29-frontend.md`), SPEC-28
(ventanilla, `docs/prompts/SPEC-28-frontend.md`), SPEC-27
(historial y reportes, `docs/prompts/SPEC-27-frontend.md`), SPEC-26
(galería, `docs/prompts/SPEC-26-frontend.md`), rutas viejas
(`docs/prompts/rutas-pin-y-consultorios-frontend.md`), SPEC-24
(logo, `docs/prompts/SPEC-24-frontend.md`), SPEC-23
(audio de la voz, `docs/prompts/SPEC-23-frontend.md`), SPEC-22
(voz del llamado, `docs/prompts/SPEC-22-frontend.md`), SPEC-21
(grupos de TV, `docs/prompts/SPEC-21-frontend.md`), SPEC-20
(televisores, `docs/prompts/SPEC-20-frontend.md`), SPEC-19
(cartelera, `docs/prompts/SPEC-19-frontend.md`), SPEC-18
(tiempo real, `docs/prompts/SPEC-18-frontend.md`), SPEC-17
(equipos bloqueados, `docs/prompts/SPEC-17-frontend.md`), SPEC-15
(consultorio, `docs/prompts/SPEC-15-frontend.md`), SPEC-14
(PIN), SPEC-13 (llegada), SPEC-12 (pantalla Citas) y SPEC-10. El frontend
aún llama rutas del monolito (`/api/profesionales/pines`,
`/api/turnos/modulos`): van a `/professional-pins` y `/offices?all=true`.
**Respuestas:** siempre en español (pedido del dueño, 2026-12-06).
**Para entrar en local** (`POST /api/auth/login` con `{ username, password }`):
`admin` → negocio `hospital-chinu` (creado a mano el 2026-12-05 para el
frontend); `admin.prueba` → negocio `prueba` (del seed); los dos con la
contraseña `SEED_BUSINESS_ADMIN_PASSWORD`. Super admin `superadmin`.
Contraseñas en `.env` (`SEED_*`). `hospital-chinu` vive solo en la base local:
si se borra la base, hay que crearlo otra vez con `POST /api/businesses`.
**Entorno:** API en el puerto **3010** (el 3000 lo usan otros proyectos).
Voz del servidor en local: Piper en `D:\MVPs\DigiTurno\piper\` (fuera del
repo), `.env` con `PIPER_BIN`/`PIPER_MODEL`; sin ffmpeg (audio WAV).
Cloudinary: claves en `.env` (`CLOUDINARY_*`); carpeta por negocio con
`imagenes/` y `videos/`. Postgres en Docker (`DigiTurnoDB`). Túnel para el frontend: `npm run tunel`.
Simular llamados en la cartelera (solo dev, por la API real, en vivo al TV):
`npm run simular:llamados -- [--usuario admin.prueba] [--cantidad 10] [--pausa 4]`
(`scripts/simular-llamados.mjs`: llegada → PIN → sesión del médico → llamar).

### Specs

| Spec | Título | Estado | Notas |
| --- | --- | --- | --- |
| [SPEC-01](docs/specs/SPEC-01-base-del-proyecto.md) | Base del proyecto (config, BD, validación, auth, common) | verificada | v2: puerto 3010 y `CORS_ORIGINS=*` para ngrok. Su `User` lo reemplaza SPEC-02 |
| [SPEC-02](docs/specs/SPEC-02-negocios-y-cuentas.md) | Negocios y cuentas (multi-negocio, login por usuario, roles, secciones) | verificada | v3: login solo usuario + contraseña, `username` único global. 38/38 comprobaciones. Ver "Resultado" |
| [SPEC-03](docs/specs/SPEC-03-auditoria-y-seguridad.md) | Auditoría y seguridad (registro de eventos, frenos, cifrado) | verificada | Módulo 2. 23 unitarias + 7 en vivo. El frontend solo ve 429 con `Retry-After` |
| [SPEC-04](docs/specs/SPEC-04-servicios-y-consultorios.md) | Catálogo: servicios y consultorios | verificada | Módulo 3, parte 1/3. 24/24 en vivo. Reglas que dependen de turnos/citas/profesionales quedan como métodos con nombre |
| [SPEC-05](docs/specs/SPEC-05-programas-y-especialidades.md) | Catálogo: programas y especialidades | verificada | Módulo 3, parte 2/3. 63/63 en vivo. Solo el catálogo; asignarlos al médico va en SPEC-06 |
| [SPEC-06](docs/specs/SPEC-06-profesionales.md) | Catálogo: profesionales | verificada | Módulo 3, parte 3/3. 75/75 en vivo. Ficha y programas/especialidades del médico. Temporal y cupo, con el módulo 5 |
| [SPEC-07](docs/specs/SPEC-07-ajustes-del-negocio.md) | Ajustes del negocio | verificada | Módulo 4, parte 1. 41/41 en vivo. Sonido, jornadas, cierre automático, nombres de secciones. Televisor, voz y logo, con sus módulos |
| [SPEC-08](docs/specs/SPEC-08-citas.md) | Citas: agendar, mover, cancelar y buscar | verificada | Módulo 5, parte 1/3. v2, 64/64 en vivo. Parrilla, temporal y cupo en SPEC-09; carga y purga en SPEC-10; llegada con el módulo 6 |
| [SPEC-09](docs/specs/SPEC-09-parrilla-consultorio-temporal-y-cupo.md) | Parrilla del día, consultorio temporal y cupo | verificada | Módulo 5, parte 2/3. 72/72 en vivo. Parrilla, jornadas de hoy, temporal, definitivo, cupo (409 + `onConflict`), cambio de servicio con citas |
| [SPEC-10](docs/specs/SPEC-10-carga-diaria-y-purga.md) | Carga diaria del reporte, jornada habitual, alias y purga | verificada | Módulo 5, parte 3/3. v2, 55/55 en vivo + 24 unitarias. XML/XLSX de Salud Plus, catálogo desde el reporte, alias, unir médico manual, recalcular jornadas, purga |
| [SPEC-11](docs/specs/SPEC-11-fechas-con-zona-horaria.md) | Fechas de registro con zona horaria | verificada | Transversal. 18 columnas `createdAt`/`updatedAt` a `timestamptz`. Número 11: 09 y 10 reservadas para el módulo 5 |
| [SPEC-12](docs/specs/SPEC-12-agenda-en-tarjetas-busqueda-y-paginas.md) | Agenda del día en tarjetas: un solo buscador y citas de 10 en 10 | verificada | Módulo 5, lectura. v2, 28/28 en vivo. **Cambia** `GET /appointments/schedule` (tarjetas, `q`, `shift`) + `GET /appointments/schedule/:professionalId` (páginas) |
| [SPEC-13](docs/specs/SPEC-13-llegada-y-turno.md) | Llegada del paciente y turno en la fila del médico | verificada | Módulo 6, parte 1/3. 26/26 en vivo. Tabla `tickets`, código diario, puesto en la fila, comprobante, ganchos del módulo 5. Sin prioridad (D1); `POST /appointments/:id/arrival` (D2) |
| [SPEC-14](docs/specs/SPEC-14-entrada-del-medico-con-pin.md) | Entrada del médico con PIN y su sesión | verificada | Módulo 7, parte 1. 43 en vivo + 9 unitarias. PIN por médico (sortear, escribir, activar, borrar), entrada con código del negocio + PIN, una sesión por médico, 3 h sin uso, frenos. Bearer (D1), `X-Device-Id` (D2), freno por negocio + global (D3) |
| [SPEC-15](docs/specs/SPEC-15-pantalla-del-consultorio.md) | Pantalla del consultorio: su fila, su agenda y los llamados | verificada | Módulos 6 (parte 2/3) y 7 (parte 2). v2, 69/69 en vivo + 24 unitarias. `src/doctor-desk`: `GET /doctor/desk`, `/doctor/tickets/next` y `:id/{call,repeat,recall,attended,absent,confirm-close}`. D1 sin tabla del llamado anterior, D2 esas rutas, D3 cola sin red fuera |
| [SPEC-16](docs/specs/SPEC-16-fin-de-jornada.md) | Fin de jornada: cerrar solos los turnos que quedaron abiertos | verificada | Módulo 6, parte 3/3. 12/12 en vivo + 7 unitarias. `src/jobs/end-of-day` con `@nestjs/schedule@^6` (D1), cada minuto, todos los negocios, 7 días, `closedBy = system:end-of-day`. Interruptor `END_OF_DAY_SWEEP` (D2: prod o `=1`) |
| [SPEC-17](docs/specs/SPEC-17-equipos-bloqueados-y-cierres-sin-registrar.md) | Equipos bloqueados por PIN y cierres que no llegaron | verificada | Módulo 7, parte 3, + aviso de cierres sin red. v2, 61/61 en vivo + 19 unitarias. `src/blocked-devices` (global), `GET /blocked-devices`, `/history`, `POST :id/unlock`; `GET/DELETE /tickets/unrecorded-closes`; `pendingCloses` en `next`. D1 memoria, D2 sin geoip, D3 aquí |
| [SPEC-18](docs/specs/SPEC-18-tiempo-real.md) | Tiempo real: avisos en vivo para el personal y el consultorio | verificada | Módulo 8. v2, 33/33 en vivo + 11 unitarias. `src/realtime` (global): `GET /realtime/stream` y `/doctor/stream` (`@Sse`, Bearer). `ticket.called`, `office.freed`, `queue.changed`, `board.changed`, `settings.changed`, `day.changed`; reanudación con `Last-Event-ID`, reciclado 4–6 min, aforo 503. D1 Bearer + fetch, D2 sin paciente, D3 `@Sse` |
| [SPEC-19](docs/specs/SPEC-19-cartelera.md) | La cartelera de la sala: qué se ve y cómo se configura | verificada | Módulo 9, parte 1/3. v2, 49/49 en vivo + 18 unitarias. `src/board`: `GET /tickets/board` (casillas del día, caché 1,5 s que tira el canal), `GET/PUT /settings/board` (columnas, abreviaturas, fondo); datos del paciente solo si una columna activa los pide, también en `ticket.called`. D1 fábrica/liso/URL, D2 programa y especialidad sí, D3 cuatro secciones |
| [SPEC-20](docs/specs/SPEC-20-televisores.md) | Televisores: vincular con PIN, su cartelera y su canal en vivo | verificada | Módulo 9, parte 2/3. 52/52 en vivo + 10 unitarias. `src/screens`: `screens`, `screen_pins`; `POST /screens/link` (código del negocio + PIN de 3 dígitos, freno puerta `screen` 4/equipo y 20/negocio), `/screens/board`, `/screens/stream` (tope 2, `screen.unlinked`), panel `/screens`, `/screens/app-version`. D1 Bearer, D2 3 dígitos, D3 versión por entorno |
| [SPEC-21](docs/specs/SPEC-21-grupos-de-tv.md) | Grupos de TV: cada televisor muestra solo lo suyo | verificada | **Reemplazada por SPEC-30** (sus reglas de cobertura siguen, por TV). Módulo 9, parte 3/3. 88/88 en vivo + 14 unitarias. `src/screen-groups`: `/screen-groups` (CRUD, PIN, `general-pin`, `presentation`, `uncovered-doctors`), `PUT /screens/:id/group`; foto y `ticket.called` filtrados (`adapt` por conexión). D1 PIN general cedido, D2 rotulado por TV, D3 `screens.groupId` |
| [SPEC-22](docs/specs/SPEC-22-voz-del-llamado.md) | Voz del llamado: qué se dice y cómo llega a la sala | verificada | Módulo 10, parte 1/2. v2, 47/47 en vivo + 12 unitarias. `GET/PUT /settings/voice`, `preview`, `test`; texto armado en el servidor en `ticket.called.voice`, `voice.test`, `voiceId` en la foto. D1 partir (Piper en SPEC-23), D2 frase general + por servicio, D3 la prueba a todos los canales |
| [SPEC-23](docs/specs/SPEC-23-audio-de-la-voz-con-piper.md) | Audio de la voz: el servidor genera lo que dice la sala (Piper) | verificada | Módulo 10, parte 2/2. v2, 27/27 con Piper + 5/5 sin Piper + 20 unitarias. `src/voice`: `GET /screens/voice/:id`, `/tickets/board/voice/:id`, `POST /settings/voice/listen`, `serverVoice`; registro y caché en memoria por negocio, cola con prioridad, precalentar fila/siguiente/prueba, 503 sin Piper. Modelo fijado a `v1.0.0`. Instalación: `docs/VOZ-VPS.md` |
| [SPEC-24](docs/specs/SPEC-24-logo-del-negocio.md) | Logo del negocio: subirlo en Ajustes y verlo en todas las pantallas | verificada | v2, 41/41 en vivo con Cloudinary real + 6 unitarias. `src/media` (Cloudinary global, carpetas `<Nombre del negocio>/imagenes`, `/videos` y, desde la v3 del 2026-12-25, `/logo`; la v3 está sin probar con Cloudinary real), `src/brand`: `GET /brand`, `PUT/DELETE /brand/logo` (multipart, PNG/JPG/WEBP ≤ 5 MB), `GET /brand/logo/:code` pública (302), `/screens/brand`, `brand.changed`. D1 Cloudinary por negocio, D2 pública, D3 sin tamaños |
| [SPEC-25](docs/specs/SPEC-25-entrada-del-medico-solo-con-pin.md) | Entrada del médico solo con su PIN (sin código del negocio) | descartada | El dueño la descartó (2026-12-09): se queda el código del negocio. Proponía: PIN único en toda la plataforma, `POST /doctor/session { pin }` con `business` en la respuesta, `lock` sin código, migrar huellas al arrancar. Faltan D1 (escribir PIN a mano), D2 (freno por IP / 8 dígitos), D3 (`businessCode` viejo) |
| [SPEC-26](docs/specs/SPEC-26-galeria-de-imagenes-y-videos.md) | Galería del negocio: imágenes y videos para el fondo del televisor | verificada | v2, 38/38 en vivo con Cloudinary + 6 unitarias. `src/media`: `GET/POST /media`, `DELETE /media/:id` (`<Nombre>/imagenes` y `/videos`, subida por la API a disco temporal), `backgroundKind` en ajustes y foto de la cartelera. D1 por la API, D2 video 50 MB / 3 min, D3 20 imágenes y 5 videos |
| [SPEC-27](docs/specs/SPEC-27-historial-y-reportes.md) | Historial de turnos y Reportes: lo que pasó en días anteriores | verificada | 55/55 en vivo + 15 unitarias. `src/history`: `GET /history` (citas y médicos por día); `src/reports`: `GET /reports/tickets` (filas, `summary`, `byProfessional` con conteos SQL). Periodo ≤ 92 días, 10 000 filas, freno `history` con `Retry-After`, `HISTORICO_CONSULTADO` con varios días. D1 PDF en el navegador, D2 resúmenes en el servidor, D3 rellamados de `TURNO_RECUPERADO` |
| [SPEC-28](docs/specs/SPEC-28-ventanilla.md) | Ventanilla: turnos sin cita y el funcionario que los llama | verificada | v2, 43/43 en vivo + SSE + 7 unitarias. `src/counter`: `GET /walk-in-tickets/services`, `POST /walk-in-tickets` (sección `walk-in`); `GET /counter/options`, `GET /counter`, `POST /counter/next`, `tickets/:id/{repeat,attended,absent}` (sección `counter`). D1 dos secciones, D2 anónimo, D3 solo ventanilla y código |
| [SPEC-29](docs/specs/SPEC-29-estadisticas.md) | Estadísticas: cómo está funcionando la atención | verificada | 56/56 en vivo (recálculo independiente) + 7 unitarias; 341 en total. `src/statistics`: `GET /statistics` (agregados SQL, sin datos de paciente, sin auditoría), sección `statistics`, freno 60/600. D1 periodo ≤ 92 días, D2 atención sin cierres sin confirmar, D3 `byHour` |
| [SPEC-30](docs/specs/SPEC-30-salas-y-televisores.md) | Salas y televisores: cada sala con sus televisores, cada televisor con su PIN | verificada | Reemplaza grupos (SPEC-21) y PIN general (SPEC-20). 118/118 en vivo con SPEC-31 + unitarias; 351 en total. `src/rooms` (`/rooms`, orden, `/rooms/:id/screens`), `src/screens` (`PATCH`, `pin`, `unlink`, `DELETE`, `uncovered-doctors`), `src/screen-filter` (filtro por TV), `screen.changed`. D1 piso texto, D2 PIN 3 dígitos por TV que reemplaza aparato, D3 qué muestra por TV |
| [SPEC-31](docs/specs/SPEC-31-diseno-de-la-pantalla-del-televisor.md) | Diseño de la pantalla del televisor: turnos, video e imágenes donde se quiera | verificada | Cuadrícula 12 × 12 bajo encabezado fijo; `PUT /screens/:id/display` y `/rooms/:id/display` (`layout`, `media` de la galería), `screen` en `/screens/board`. D4 por TV + aplicar a la sala, D5 de fábrica turnos 8 + video 4 |
| [SPEC-32](docs/specs/SPEC-32-integraciones.md) | Integraciones: conectar con el sistema del negocio por API, webhook o WebSocket | verificada | v3, 111/111 en vivo (webhook y WS reales) + 8 unitarias; 359 en total. Cita como la carga del reporte (sin parrilla ni cupo, adopta la existente), disparadores de Postgres → eventos. Un núcleo (sobre `{id,type,data}`, comandos y eventos) y tres transportes; conexiones con llave y permisos; 17 rutas + manifiesto y OpenAPI públicos. D1 tres vías, D2 `ws` estándar, D3 cita y día, D4 catálogo sin borrar, D5 el paciente nunca sale, D6 → SPEC-34 |
| [SPEC-33](docs/specs/SPEC-33-entrar-con-el-usuario-del-sistema-del-negocio.md) | Entrar con el usuario y la contraseña del sistema del negocio | descartada | Por la SPEC-54: solo se entra con cuentas de Turnetix. Se quitaron `src/identity-providers`, `/identity-provider`, `users.authSource` y `users.externalUsername` |
| [SPEC-34](docs/specs/SPEC-34-conector-con-el-sistema-del-negocio.md) | Conector: DigiTurno entra al sistema del negocio con sus credenciales y trae la agenda | verificada | v2, 38/38 en vivo (servidor de agenda simulado) + 13 unitarias; 402 en total. `src/integrations/connector`: `GET/PUT/DELETE /integration-connector`, `POST test` y `sync`; credenciales none/basic/bearer/header/login/oauth2 cifradas, petición con marcadores y paginación, mapeo por rutas JSON, `replaceDayItems` del núcleo, protección del 50 %, `connector.changed`. D1 JSON, D2 solo agenda, D3 uno por negocio. Prompt: `docs/prompts/SPEC-34-frontend.md` |
| [SPEC-35](docs/specs/SPEC-35-pantalla-solo-publicidad.md) | Pantalla solo de publicidad: un televisor con solo video o imágenes | verificada | Extiende SPEC-31: Turnos se puede esconder (al menos una sección visible), `layout.showHeader`, `adsOnly` en `/rooms` y la foto (`slots: []`), sin `ticket.called` ni voz. v2, 21/21 en vivo (SSE real) + 3 unitarias; 361 en total. D1 sin llamados ni voz (audio 404), D2 encabezado opcional, D3 no cuenta en `uncovered-doctors`. Prompt: `docs/prompts/SPEC-35-frontend.md` |
| [SPEC-36](docs/specs/SPEC-36-admisiones-admisionista-y-portero.md) | Admisiones: la admisionista y el portero | verificada | **Quita el rol `OPERATOR`** (D1, D7: operadores → admisionista): roles `ADMISSIONS` y `PORTER`, `users.roomId`; puestos = consultorios del servicio Admisiones con `roomId`; fila por sala (D2), solo nombre y apellido (D3), TV de la sala con nombre y voz (D5, D6); portero solo registra, registrar opcional para la admisionista; D8 orden de llegada salvo llave `action:admissions-free-order`. v3, 65/65 en vivo (SSE real) + 18 unitarias; 379 en total. Prompt: `docs/prompts/SPEC-36-frontend.md` |
| [SPEC-37](docs/specs/SPEC-37-entrar-sin-codigo-del-negocio.md) | Entrar sin el código del negocio: el TV muestra su código y el médico entra con su PIN | verificada | v2, 44/44 en vivo + 10 unitarias; 389 en total. `src/screens` (`screen_pairings`, `POST /screens/pairing`, `GET /screens/pairing/:id` con `X-Pairing-Secret`, `POST /rooms/:id/screens/pair`, `POST /screens/:id/pair`), PIN `AAA-999999` (`format`, índice único global, `upgrade`, `PUT` → 410), freno por IP. Transición `LEGACY_ACCESS_UNTIL`. Prompt: `docs/prompts/SPEC-37-frontend.md` |
| [SPEC-38](docs/specs/SPEC-38-televisor-por-consultorios-y-varios-aparatos.md) | El televisor muestra consultorios, y un televisor puede estar en varios aparatos | verificada | v2, 50/50 en vivo (SSE real) + 400 unitarias. Reemplaza la cobertura por servicio/programa/especialidad (D1): `show` `room` (de fábrica) / `offices` / `all`, `offices.roomId` para todo consultorio (D3 una sala), `PUT /rooms/:id/offices`, `GET /screens/uncovered-offices`. `screen_devices`: token por aparato, vincular agrega (D4 hasta 3), voz por aparato (D5), `PATCH/DELETE /screen-devices/:id`. D2 sin migración. Prompt: `docs/prompts/SPEC-38-frontend.md` |
| [SPEC-39](docs/specs/SPEC-39-turnos-con-nombre-y-numero-de-orden.md) | Turnos con el nombre de la persona y un número de orden simple | verificada | 39/39 en vivo + 421 unitarias. `tickets.number` por fila y día (D1, `queueRef`); TV con "Ana P.", "Turno 12" y `place` (D2); ventanilla con nombre y apellido obligatorios (D3); voz "Ana Pérez, turno 12, ventanilla 1" (D4, pieza `number`, `code` se dice igual). `code` sigue interno. SQL `scripts/sql/spec39-numeros.sql`. Prompt: `docs/prompts/SPEC-39-frontend.md` |
| [SPEC-40](docs/specs/SPEC-40-adaptadores-de-agenda-y-salud-plus.md) | Adaptadores de agenda: Salud Plus como adaptador propio | verificada | v2, 37/37 en vivo (simulador de Salud Plus) + 430 unitarias. Motor + adaptadores (`generic` = SPEC-34, `saludplus`): token reusado y renovado ante 401, `citas-rango` paginado, `detalle` solo de citas nuevas (D1, 4 a la vez, 300/ciclo, memoria por día), médico por `professionalLinks` o nombre único (D2) + `PUT professional-links`, Admisionada = programada (D3), sin consultorio (D4). Falta `api-pruebas` real. Prompt: `docs/prompts/SPEC-40-frontend.md` |
| [SPEC-41](docs/specs/SPEC-41-ventanillas-de-admisiones-y-envio-al-consultorio.md) | Ventanillas de admisiones y envío de la persona al consultorio | verificada | v3, 87/87 en vivo (SSE real) + 441 unitarias. D1 un TV muestra consultorios, admisiones o ambas (`show: none`, `showAdmissions`); "puesto" → "ventanilla"; módulo sugerido; consultorios por admisionista; `refer` cierra admisión y crea el turno del médico en una transacción (D2 lugar = hora del envío), `direct` sin portero. D3 `counter` = "Turnos por servicio", D4 sin médico no se elige. Prompt: `docs/prompts/SPEC-41-frontend.md` |
| [SPEC-42](docs/specs/SPEC-42-sin-codigos-ni-numeros-de-turno.md) | Sin códigos ni números de turno: siempre por el nombre | en curso | v2. **Fases 1 y 2 verificadas**: 78/78 y 89/89 en vivo (la 2, en una copia de la base) + 445 unitarias. Fase 1: agrega `ticketId`, `patientName` siempre, prefijo opcional (interno, `prefixAuto`), `already_waiting` en ventanilla, mensajes con el nombre, orden por llegada e `id`, logo por `id`. Fase 2: los quita, `POST` para buscar en la agenda. La base local y el 3010, en la fase 2 desde el 2026-12-22; después del 2026-12-28, el código del negocio. Prompt: `docs/prompts/SPEC-42-fase-2-frontend.md` |
| [SPEC-43](docs/specs/SPEC-43-nombre-del-consultorio-en-la-pantalla.md) | Nombre del consultorio en la pantalla | verificada | v2, 60/60 en vivo (agenda XML, SSE y audio reales) + 451 unitarias. `offices.screenName` manda sobre el número en cartelera, `ticket.called`, comprobante y voz (`officeSaidAs` manda sobre él); el personal y la carga siguen con `name`. `POST /offices` completo en una petición; `board.changed`. v2: la carga reconoce por nombre el creado a mano, aunque tenga otro número o servicio. Prompt: `docs/prompts/SPEC-43-frontend.md` |
| [SPEC-44](docs/specs/SPEC-44-persona-por-ventanilla-y-televisor-fijo.md) | Persona por ventanilla, y el televisor no cambia de tipo | verificada | 41/41 en vivo + 445 unitarias. Una admisionista por ventanilla (`assignedTo`), solo usa la suya (403); asignar fija `users.roomId`. v2 (2026-12-25): se quita el candado, lo que muestra un TV se cambia siempre. Prompt: `docs/prompts/SPEC-44-frontend.md` |
| [SPEC-45](docs/specs/SPEC-45-lo-que-le-falta-al-frontend.md) | Lo que al frontend le falta del backend | verificada | 32/32 en vivo + 447 unitarias. `name` en `/brand`, `/screens/brand` y `brand.changed`; `GET /tickets/today` para la sección `tickets`. Sin columnas nuevas. Unificar consultorios y red del hospital, descartadas por el dueño |
| [SPEC-46](docs/specs/SPEC-46-flujos-que-se-contradicen.md) | Flujos que se contradicen | verificada | 57/57 en vivo + 451 unitarias. Con pacientes hoy no se desactiva consultorio, servicio ni médico (`src/tickets/helpers/out-of-use.ts`); ventanillas solo por `/desks`; última ventanilla y admisionista atendiendo, 409; un TV no acepta ventanillas en `officeIds`. Sin columnas nuevas. Prompt: `docs/prompts/SPEC-46-frontend.md` |
| [SPEC-47](docs/specs/SPEC-47-del-portero-al-consultorio.md) | Del portero al consultorio | verificada | 52/52 en vivo (SSE real) + 453 unitarias. Admisiones por portero (`admissionRoomIds`, vacía = todas) y elección obligatoria con varias (400; reemplaza el envío solo a la menos llena de SPEC-41); ventanilla desde la cuenta (`deskId`, `null` = la elige al entrar); `openBy`. D1 una fila por admisión: llama la primera que se libere. Tabla `user_admission_rooms`. Prompt: `docs/prompts/SPEC-47-frontend.md` |
| [SPEC-48](docs/specs/SPEC-48-llegada-de-la-cita-desde-admisiones.md) | La llegada de una cita se registra también desde Admisiones | verificada | 27/27 en vivo + 454 unitarias. `withAppointment` en `refer` y `direct` (409 `has_appointment` pregunta en vez de mandar a Citas); cambiar de destino devuelve la cita a programada; `bookable` en `target-professionals`; `professionalName`, `serviceName` y `office` en `POST /appointments/search`. Una sola palabra por cosa en los mensajes. Sin columnas nuevas. Prompt: `docs/prompts/SPEC-48-frontend.md` |
| [SPEC-49](docs/specs/SPEC-49-formatos-de-carga-por-negocio.md) | Formatos de carga por negocio (Kubapp y los que vengan) | verificada | v2, 121/121 en vivo (archivo real: 168 citas, 0 rechazos) + 474 unitarias. Kubapp de fábrica y formatos guardados por negocio (409 `unknown-format` + vista previa). Fuera de Salud Plus se ignoran especialidad y consultorio: manda la ficha del médico, y cambiarle el servicio pasa sus citas. D1 citas sin documento (`patientKey`, buscar por nombre), D2 mover la que cambió de hora. El `*` de la hora se descarta. Prompt: `docs/prompts/SPEC-49-frontend.md` |
| [SPEC-50](docs/specs/SPEC-50-la-purga-alcanza-los-turnos.md) | La purga borra también el nombre en los turnos | verificada | 29/29 en vivo + 475 unitarias. Completa SPEC-10 (regla 28), como el monolito: todos los turnos anteriores a la fecha (cita, ventanilla, Admisiones, enviados), también los de citas ya purgadas; `tickets` cuenta de verdad y `days` suma los días que solo tienen turnos. Todo o nada, sin eventos. Sin columnas nuevas ni cambios en el frontend |
| [SPEC-51](docs/specs/SPEC-51-cartelera-liviana.md) | Cartelera liviana: la pantalla de turnos en el navegador de cualquier televisor | verificada | En vivo con el motor de Internet Explorer 11, un Chrome sin funciones modernas y detrás del frontend + 493 unitarias. `src/tv-lite`: `GET /api/tv`, `app.js` y `app.css` (ES5, direcciones relativas); mismo código, mismas rutas del televisor; «Pulse OK» activa el sonido; sin canal, la foto cada 4 s. `utcOffset` en la foto de la cartelera. Falta un televisor real. Prompt: `docs/prompts/SPEC-51-frontend.md` |
| [SPEC-52](docs/specs/SPEC-52-backend-y-frontend-al-dia.md) | El backend al día con el frontend: textos, cartelera y versión liviana | implementada | `serviceName` siempre completo; `program` y `specialty` con su abreviatura; `presentation` y `show` se guardan pero ya no cambian nada; columnas de fábrica `patient` y `office`; la liviana va por el número de la puerta, 1 columna hasta 5 y 2 desde 6, nombres largos en dos renglones; «sala» y «ventanillas» en los mensajes. Sin rutas, campos ni columnas nuevas. Falta un llamado real en un televisor |
| [SPEC-53](docs/specs/SPEC-53-voces-para-elegir-y-audio-listo.md) | Cuatro voces para elegir y el audio listo desde la llegada | implementada | Supertonic 3 en un proceso aparte (`voz/`, `npm run voz:instalar`), sin llaves; voces en `voz/voces.json` y limpieza del audio; Piper queda de respaldo. `speaker` y `serverVoice.speakers`. Se prepara el audio de todos los que esperan: al llamar, 12 a 21 ms. Sin columnas nuevas. Falta la aprobación de las voces y la VPS |
| [SPEC-54](docs/specs/SPEC-54-un-solo-ingreso-y-dibujo-del-lugar.md) | Un solo ingreso, la contraseña propia en Usuarios y el dibujo del lugar | implementada | Descarta la SPEC-33. `PATCH /users/:id` pide `currentPassword` para la contraseña propia; `slots[].icon` (`tooth`, `stethoscope`, `null` en ventanillas) en la cartelera y la liviana. 3 rutas menos. Fuera de dev: `scripts/sql/spec54-un-solo-ingreso.sql`. Falta verlo en un televisor |
| [SPEC-55](docs/specs/SPEC-55-soporte-tecnico.md) | Soporte técnico: tickets, y avisos al dueño en la web y en el celular | implementada | `src/support` y `src/push`: `/support`, `/doctor/support`, `/platform/support` (SSE propio) y `/platform/push`. Solo cierra el super administrador; al cerrar se borran los archivos del disco, el texto queda. El horario, en la SPEC-58; con prioridad sigue fuera de horario. Web Push sin librerías ni terceros. Fuera de dev: `scripts/sql/spec55-soporte.sql`. Falta un celular real |
| [SPEC-56](docs/specs/SPEC-56-clientes-planes-pagos-y-sedes.md) | Clientes, planes, pagos y sedes | implementada | `src/platform` y `src/plan-limits`: `/platform/{overview,clients,sites,payments,plans,billing-settings,users}`, `/my-sites` y `/my-plan`. Suspender es una orden del dueño (`business_inactive`); vencido el plazo no se crean usuarios, consultorios ni televisores (`plan_restricted`). Al arrancar, cada negocio viejo pasa a su propio cliente. Fuera de dev: `scripts/sql/spec56-clientes-y-planes.sql` |
| [SPEC-57](docs/specs/SPEC-57-auditoria-completa.md) | Auditoría completa: lo que podía tumbar o engañar a la API | implementada | 243 rutas × 10 identidades, 14 493 entradas raras sin 500 y los ataques sin caídas, en una copia de la base; 604 unitarias. Reportes en un hilo aparte con topes, frenos por red (`networkOf`) y con intentos simultáneos (`in-flight`), `outgoing-request` para webhooks y conectores, `clean-input.pipe`, sala única para consultorios nuevos, `startup.ts`. Sin tablas, columnas ni rutas nuevas. Falta la VPS |
| [SPEC-58](docs/specs/SPEC-58-horario-de-soporte-configurable.md) | El dueño fija el horario del soporte y ningún ticket se queda sin aviso | implementada | `support_hours` (una fila) y `GET/PUT /platform/support/hours`: semana con hasta 3 tramos por día, festivos y días especiales; `closure` y `upcoming` en `schedule`. Avisos con 3 intentos, espera de 7 días y sonido a toda hora (`ringOffHours`). Probada con un Chrome real: el aviso sale en menos de 1 s. v2: cerrado fuera de servicio (`receiving`, 409 `support_off_hours`), con `acceptsOffHours` para recibir. Falta un celular real |
| [SPEC-59](docs/specs/SPEC-59-chat-del-soporte-en-vivo.md) | El chat del soporte en vivo: escribiendo, en línea y saludo | implementada | `support.typing` y `support.presence` por los canales SSE que ya había, sin número ni repetición; `POST …/tickets/:id/typing` en las tres puertas; `other: { person, online }` en el detalle; 10 s de espera antes de salir de línea. Saludo por la hora al abrir y con el primer mensaje de cada día (`isAutomatic`), que no cuenta como respuesta. 31 comprobaciones en una copia + 629 unitarias. Fuera de dev: `scripts/sql/spec59-chat-del-soporte.sql` |
| [SPEC-60](docs/specs/SPEC-60-plan-visible-y-origen-del-ticket.md) | La institución ve su plan completo y el ticket dice de qué institución viene | implementada | `GET /my-plan` con lo que incluye el plan (`base` si contiene a otro), vigencia, `awaitingFirstPayment` y uso por sede; nunca precios. `business.institution` en los tickets, en la búsqueda y en los avisos. Sin tablas, columnas ni rutas nuevas. Probada en una copia + 635 unitarias |
| [SPEC-61](docs/specs/SPEC-61-una-sola-lista-por-televisor.md) | Una sola lista por televisor: consultorios y ventanillas | implementada | `screen_offices` es lo único que decide qué muestra un TV; puede quedar vacía. Cambia las SPEC-38, 41, 46 y 57. `screenIds` opcional en `POST /offices` y `/rooms/:id/desks` (sin él, el único TV de turnos); `uncovered-offices` con ventanillas (`isDesk`, `roomName`). Migración sin diferencias en una copia y en la base local + 25 comprobaciones de la API + 637 unitarias. SQL obligatorio antes de arrancar: `scripts/sql/spec61-una-lista-por-televisor.sql` |
| [SPEC-62](docs/specs/SPEC-62-pisos-salas-de-espera-y-televisores.md) | Pisos, salas de espera y televisores | implementada | Reemplaza el modelo de la SPEC-61. `rooms.floor` es un número; consultorio y ventanilla exigen sala; el televisor es de un piso (`floor`) y muestra salas de ese piso (`roomIds`, tabla `screen_rooms`). `GET /rooms` da `rooms`, `screens` y `withoutRoom`. Piso y sala en el comprobante y en Reportes (filtros). SQL obligatorio antes de arrancar: `scripts/sql/spec62-pisos-y-salas.sql` |
| [SPEC-63](docs/specs/SPEC-63-funciones-y-fila-por-ventanilla.md) | Funciones de las ventanillas y una fila por ventanilla | implementada | Catálogo `/desk-functions` y `functionIds` en las ventanillas (tablas `desk_functions` y `office_functions`). `tickets.deskId`: a cuál va; null = cualquiera de su sala. Cambia «una fila por sala» de las SPEC-36 y 47: cada ventanilla llama solo a los suyos. El televisor dice la función si es una sola. 57 comprobaciones de la API en una copia + 640 unitarias. SQL obligatorio antes de arrancar: `scripts/sql/spec63-funciones-de-ventanillas.sql` |
| [SPEC-64](docs/specs/SPEC-64-periodo-gratuito.md) | Periodo gratuito de un cliente | implementada | `trialEndsOn` al crear y editar un cliente, `isTrial` y estado `TRIAL`. Termina con el primer pago, que cuenta desde que acaba lo gratis; después corre la gracia de siempre. 26 comprobaciones de la API en una copia + 646 unitarias. SQL fuera de dev: `scripts/sql/spec64-periodo-gratuito.sql` |
| [SPEC-65](docs/specs/SPEC-65-sedes-administradores-y-televisores-incluidos.md) | Varias sedes, quién administra cada una y televisores incluidos en el plan | implementada | v4. El dueño tiene su propio rol, `OWNER`: no administra sedes, solo entra a `/my-plan`; al crear un cliente van `owner` y `admins`, y cada sede tiene su administrador. Tabla `user_sites`; `plans.includedScreens` (sede principal), `plans.siteIncludedScreens` (cada adicional: 2, dentro de su precio) y `businesses.extraScreens` reemplazan a `maxScreens` y `contractedScreens`; la sede principal no se apaga; se quita la puesta en marcha; un cliente se crea con todas sus sedes y administradores. 75 comprobaciones de la API en una copia (v3) y 21 (v4) + 654 unitarias. SQL obligatorio antes de arrancar: `scripts/sql/spec65-sedes-y-televisores.sql` |
| [SPEC-66](docs/specs/SPEC-66-sin-cobro-de-publicidad.md) | La publicidad no se cobra, y la base para un servidor nuevo | implementada | Sin `adsPrice` ni `hasAds`. `scripts/sql/esquema-inicial.sql`, `deploy/` (servicio, actualizar, respaldar). Probada una instalación desde cero con `STAGE=prod` y un usuario de base sin privilegios + 654 unitarias. Falta la VPS. SQL obligatorio antes de arrancar: `scripts/sql/spec66-sin-cobro-de-publicidad.sql` |

### Bitácora (solo las últimas 5 sesiones; lo viejo se borra)

- **2026-12-26** — La publicidad no se cobra (SPEC-66, pedido del dueño), con la SPEC-80 del Frontend, y todo listo para
  instalar en una VPS. Base local migrada; copia previa en `Turnetix/respaldos/antes-de-spec66-2026-12-26.dump`. En
  GitHub.

- **2026-12-26** — Varias sedes con sus administradores, televisores incluidos en el plan y sin puesta en marcha
  (SPEC-65, aprobada por el dueño), con la SPEC-79 del frontend. Base local migrada sin perder datos; copia previa en
  `Turnetix/respaldos/antes-de-spec65-final-2026-12-26.dump`. v3, corregida por el dueño: la sede adicional es un paquete
  propio, de $250.000 con 2 televisores en el Esencial; copia previa en `antes-de-spec65-v3-2026-12-26.dump`.
  v4, corregida por el dueño: el dueño de la institución no administra nada (rol `OWNER`); la sede principal tiene su
  administrador, y cada adicional la lleva esa persona u otra. Copia previa en `antes-de-spec65-v4-2026-12-26.dump`.
  En GitHub.

- **2026-12-26** — Periodo gratuito de un cliente (SPEC-64, pedido del dueño), con la SPEC-78 del frontend. Copia
  previa de la base en `Turnetix/respaldos/antes-de-spec64-2026-12-26.dump`. 646 unitarias y 26 comprobaciones de la
  API en una copia. En GitHub.

- **2026-12-25** — Funciones de las ventanillas y una fila por ventanilla (SPEC-63, pedido del dueño), con la SPEC-75
  del frontend. Base local migrada; copia previa en `Turnetix/respaldos/antes-de-spec63-2026-12-25.dump`. 640
  unitarias y 57 comprobaciones de la API en una copia. En GitHub.

- **2026-12-25** — Piso, sala de espera, consultorios y ventanillas (SPEC-62, aprobada por el dueño), con la
  SPEC-74 del frontend. Base local migrada sin cambios en lo que muestra cada televisor; copia previa en
  `Turnetix/respaldos/antes-de-spec62-2026-12-25.dump`. 637 unitarias y 100 comprobaciones de la API. En GitHub.

---

## Metodología: Spec-Driven Development

**No se escribe código sin una spec aprobada.** El flujo de cada
funcionalidad es:

```
borrador ──► aprobada ──► en curso ──► implementada ──► verificada
   │             │            │
   └──► descartada   └──► bloqueada (dice por qué y qué la desbloquea)
```

| Estado | Significa | Quién lo mueve |
| --- | --- | --- |
| `borrador` | Spec escrita, falta decisión del dueño | Agente |
| `aprobada` | El dueño dijo sí. Se puede implementar | **Solo el dueño** |
| `en curso` | Hay código a medias. La spec lista qué falta | Agente |
| `bloqueada` | No puede avanzar; la spec dice por qué | Agente |
| `implementada` | Código completo, compila y pasa lint/tests | Agente |
| `verificada` | Criterios de aceptación probados contra la API real | Agente + dueño |
| `descartada` | No se hace. Se conserva el archivo y el motivo | Dueño |

Reglas:

1. **Una spec por funcionalidad**, en `docs/specs/SPEC-NN-titulo-en-kebab.md`,
   numeración consecutiva, nunca se reutiliza un número. Usa
   `docs/specs/_PLANTILLA.md`.
2. La línea `Estado:` de la spec y la tabla de arriba **siempre coinciden**.
   Al cambiar una, cambia la otra.
3. Una spec `en curso` tiene la sección **"Progreso"** con checkboxes. Es lo que
   permite retomar tras borrar la conversación: marca cada paso al terminarlo,
   no al final.
4. Si al implementar la spec resulta incorrecta, **se corrige la spec primero**
   (y se anota la versión: v2, v3…), luego el código.
5. Decisiones abiertas van en la spec como `> Decisión pendiente: …`. No se
   implementa lo que depende de una decisión pendiente.

### Al empezar una sesión

1. Lee este archivo.
2. Abre solo la(s) spec(s) `en curso` o la que el dueño indique.
3. Continúa desde el primer checkbox sin marcar de "Progreso".

### Al terminar una sesión

1. Marca los checkboxes hechos en la spec y su `Estado:`.
2. Actualiza **Estado** aquí: fase, tabla de specs, siguiente paso.
3. Añade una línea a la bitácora (fecha, qué se hizo, qué quedó pendiente).
   Deja solo las 5 últimas.

---

## Cómo se migra un módulo

1. Toca el siguiente módulo de la tabla de `docs/MIGRACION.md`.
2. Lee en el monolito su `lib/<dominio>/`, sus rutas `app/api/...` y **sus
   pruebas** `tests/*.test.mjs`: ahí están las reglas y los casos borde.
3. Escribe la spec con el modelo **multi-negocio**: `negocioId` en cada
   entidad, unicidades por negocio, el negocio siempre del token.
4. Tras aprobarla, implementa y verifica. Marca el módulo en `docs/MIGRACION.md`.
5. **Se conecta enseguida con el frontend** (decisión del dueño, 2026-12-05):
   cada spec lleva una sección "Para el frontend" con las rutas y cambios que
   le tocan. Al verificar el módulo, se le entrega al dueño un prompt listo
   para el Claude del desarrollador frontend (contrato, ejemplos, errores,
   prueba final), y el dueño confirma que el frontend lo probó por el túnel
   (`docs/NGROK.md`). Para depurar lo que manda el frontend: la consola de
   ngrok (`http://127.0.0.1:4040/api/requests/http`).

## Cómo se escribe el código

Guía de estructura: el backend de referencia `D:\Vibetel\vibetel-backend`.
Guía de sintaxis/CLI: `D:\MVPs\DigiTurno\nest-cheatsheet.pdf`.
Ante la duda, **mira cómo lo hace Vibetel** y cópialo, salvo lo marcado en
"Lo que NO se copia de Vibetel".

### Estructura

```
src/
  main.ts                 prefijo 'api', ValidationPipe global, Swagger, CORS
  app.module.ts           ConfigModule global, TypeORM, módulos de dominio
  common/                 lo transversal, sin dominio
    adapters/             envoltorios de libs externas (axios, socket.io…)
    decorators/  dtos/  filters/  guards/  interceptors/  pipes/
    dtos/pagination.dto.ts
  auth/                   (o user/) login, JWT, roles
    decorators/           auth.decorator.ts, get-user.decorator.ts, role-protected.decorator.ts
    guards/               user-role.guard.ts
    interfaces/           jwt-payload.interface.ts, valid-roles.ts
    strategies/           jwt.strategy.ts
  <dominio>/              uno por recurso, en kebab-case y en inglés
    dto/                  create-<x>.dto.ts, update-<x>.dto.ts (PartialType)
    entities/             <x>.entity.ts
    interfaces/           enums de estado/tipo: <x>-status.ts
    helpers/              funciones puras del dominio
    <dominio>.controller.ts
    <dominio>.service.ts
    <dominio>.module.ts
  jobs/                   tareas programadas (@nestjs/schedule), una carpeta por job
  seed/                   SeedModule + data/*.seed.ts
```

Generar siempre con el CLI: `nest g resource <nombre> --no-spec` (o
`nest g mo|co|s|gu|d|in|pi <path/nombre>`). Usa `-d` para ver antes qué crea.

### Patrones obligatorios

- **Controller delgado**: recibe, valida (pipes/DTO), delega. Sin lógica de
  negocio ni acceso a repositorios.
- **Service con la lógica**: inyecta `@InjectRepository(Entidad)` y otros
  services. Los errores con excepciones de Nest (`NotFoundException`,
  `BadRequestException`, `ForbiddenException`…). Mensajes al usuario en español.
- **Errores de BD** centralizados en un `handleDBErrors(error): never` por
  service (o en `common/`): `23505` → `BadRequestException(error.detail)`; el
  resto se registra con `Logger` y lanza `InternalServerErrorException`.
- **DTOs con class-validator** y mensajes en español. `Update*Dto extends
  PartialType(Create*Dto)` de `@nestjs/mapped-types` (o `@nestjs/swagger` si
  se documenta). Query numéricos con `@Type(() => Number)`.
- **IDs**: `@PrimaryGeneratedColumn('uuid')` y `@Param('id', ParseUUIDPipe)`.
- **Entidades**: `@Entity('<plural_snake>')`, `@CreateDateColumn`,
  `@UpdateDateColumn`, columnas sensibles con `select: false` (password).
- **Fechas siempre con zona** (SPEC-11): toda columna de fecha y hora es
  `timestamptz`, también `@CreateDateColumn({ type: 'timestamptz' })` y
  `@UpdateDateColumn({ type: 'timestamptz' })`. Sin zona, el driver las lee
  corridas. Cambiar el tipo de una columna con datos: primero el SQL
  (`ALTER … USING`), después la entidad; con `synchronize`, al revés se pierden.
- **Enums** de estado en `<dominio>/interfaces/<x>-status.ts` y en la columna
  `type: 'enum'`.
- **Auth**: `@Auth(UserRole.SUPER_ADMIN, …)` (por rol) o
  `@RequireSection('users')` (por sección del catálogo `auth/interfaces/sections.ts`;
  lo normal en rutas de negocio). Ambos componen `RoleProtected` +
  `UseGuards(AuthGuard(), UserRoleGuard)`. Usuario actual con `@GetUser()` o
  `@GetUser('id')`. Rutas públicas no llevan `@Auth`.
- **Multi-negocio**: el negocio sale SIEMPRE de `@GetUser('businessId')`, nunca
  del cuerpo ni de la URL. Toda consulta filtra por él; un id de otro negocio
  responde **404** (no 403). Ejemplo completo: `src/users/users.service.ts`.
- **Módulos**: cada uno registra sus entidades con
  `TypeOrmModule.forFeature([...])` y exporta `TypeOrmModule` y su service si
  otro módulo los usa. Importa `AuthModule` para poder usar `@Auth`.
- **Config**: nada de `process.env` suelto en services; inyecta
  `ConfigService`. Toda variable nueva va también en `.env.template`.
- **Paginación**: `PaginationDto` (`limit`, `offset`) de `common/dtos`.
- **Swagger**: `@ApiTags` por controller; `addBearerAuth()` en `main.ts`.

### Lo que NO se copia de Vibetel

- `synchronize: true` fijo → aquí solo cuando `STAGE=dev`. En otro ambiente se
  usan migraciones.
- `console.log` en services → usar `new Logger(NombreService.name)`.
- Módulos importados dos veces en `AppModule`, DTOs duplicados
  (`create-reservation.dto copy.ts`), archivos sin uso.
- Errores genéricos tipo "Please check server logs" sin registrar el error.
- Versiones: Vibetel usa Nest 10; este repo es **Nest 11**. Las libs
  `@nestjs/*` más nuevas ya piden Nest 12: instala con versión mayor explícita
  (`@nestjs/swagger@^11`, `@nestjs/config@^4`…). TypeORM está en 1.x.

### Antes de marcar algo como `implementada`

1. `npm run build` sin errores.
2. `npm run lint` sin errores.
3. Las rutas nuevas probadas contra la base real (no basta un 401 sin token).
4. Todos los campos del DTO se guardan: un campo ignorado en silencio es peor
   que un 400.

---

## Cosas que NO se hacen sin preguntar

- Implementar sin spec `aprobada`.
- Cambiar una spec `aprobada` en algo que altere el alcance o el contrato.
- Borrar datos o tablas, o correr migraciones contra una base que no sea local.
- Añadir dependencias grandes (colas, otro ORM, otro proveedor de auth).
- Commits y push: solo cuando el dueño lo pida.
