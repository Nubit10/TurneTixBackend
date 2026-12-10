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

**Fase:** 3 — Migrando: los 10 módulos de la tabla, completos, más Historial y Reportes (SPEC-27). Módulos 1–8 completos (SPEC-13 a 18 verificadas; ventanilla fuera de alcance; el canal del televisor va con el módulo 9). Módulo 9 completo: SPEC-19 (cartelera), SPEC-20 (televisores) y SPEC-21 (grupos de TV) verificadas. Módulo 10 completo: SPEC-22 (voz: ajustes y texto) y SPEC-23 (audio con Piper) verificadas. Módulos 1, 2 y 3 (catálogos: SPEC-04, 05 y 06) verificados;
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
SPEC-27 (Historial de turnos y Reportes) verificada. El dueño decide qué
sigue (fuera de la migración: histórico, estadísticas, ventanilla,
demostración, integración por API).
Para la VPS: instalar Piper y el modelo `v1.0.0` con `docs/VOZ-VPS.md`. El
barrido de fin de jornada (SPEC-16) está apagado en dev: `END_OF_DAY_SWEEP=1`.
El dueño entrega al frontend los prompts de SPEC-27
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
| [SPEC-21](docs/specs/SPEC-21-grupos-de-tv.md) | Grupos de TV: cada televisor muestra solo lo suyo | verificada | Módulo 9, parte 3/3. 88/88 en vivo + 14 unitarias. `src/screen-groups`: `/screen-groups` (CRUD, PIN, `general-pin`, `presentation`, `uncovered-doctors`), `PUT /screens/:id/group`; foto y `ticket.called` filtrados (`adapt` por conexión). D1 PIN general cedido, D2 rotulado por TV, D3 `screens.groupId` |
| [SPEC-22](docs/specs/SPEC-22-voz-del-llamado.md) | Voz del llamado: qué se dice y cómo llega a la sala | verificada | Módulo 10, parte 1/2. v2, 47/47 en vivo + 12 unitarias. `GET/PUT /settings/voice`, `preview`, `test`; texto armado en el servidor en `ticket.called.voice`, `voice.test`, `voiceId` en la foto. D1 partir (Piper en SPEC-23), D2 frase general + por servicio, D3 la prueba a todos los canales |
| [SPEC-23](docs/specs/SPEC-23-audio-de-la-voz-con-piper.md) | Audio de la voz: el servidor genera lo que dice la sala (Piper) | verificada | Módulo 10, parte 2/2. v2, 27/27 con Piper + 5/5 sin Piper + 20 unitarias. `src/voice`: `GET /screens/voice/:id`, `/tickets/board/voice/:id`, `POST /settings/voice/listen`, `serverVoice`; registro y caché en memoria por negocio, cola con prioridad, precalentar fila/siguiente/prueba, 503 sin Piper. Modelo fijado a `v1.0.0`. Instalación: `docs/VOZ-VPS.md` |
| [SPEC-24](docs/specs/SPEC-24-logo-del-negocio.md) | Logo del negocio: subirlo en Ajustes y verlo en todas las pantallas | verificada | v2, 41/41 en vivo con Cloudinary real + 6 unitarias. `src/media` (Cloudinary global, carpeta `<Nombre del negocio>/imagenes` y `/videos`), `src/brand`: `GET /brand`, `PUT/DELETE /brand/logo` (multipart, PNG/JPG/WEBP ≤ 5 MB), `GET /brand/logo/:code` pública (302), `/screens/brand`, `brand.changed`. D1 Cloudinary por negocio, D2 pública, D3 sin tamaños |
| [SPEC-25](docs/specs/SPEC-25-entrada-del-medico-solo-con-pin.md) | Entrada del médico solo con su PIN (sin código del negocio) | descartada | El dueño la descartó (2026-12-09): se queda el código del negocio. Proponía: PIN único en toda la plataforma, `POST /doctor/session { pin }` con `business` en la respuesta, `lock` sin código, migrar huellas al arrancar. Faltan D1 (escribir PIN a mano), D2 (freno por IP / 8 dígitos), D3 (`businessCode` viejo) |
| [SPEC-26](docs/specs/SPEC-26-galeria-de-imagenes-y-videos.md) | Galería del negocio: imágenes y videos para el fondo del televisor | verificada | v2, 38/38 en vivo con Cloudinary + 6 unitarias. `src/media`: `GET/POST /media`, `DELETE /media/:id` (`<Nombre>/imagenes` y `/videos`, subida por la API a disco temporal), `backgroundKind` en ajustes y foto de la cartelera. D1 por la API, D2 video 50 MB / 3 min, D3 20 imágenes y 5 videos |
| [SPEC-27](docs/specs/SPEC-27-historial-y-reportes.md) | Historial de turnos y Reportes: lo que pasó en días anteriores | verificada | 55/55 en vivo + 15 unitarias. `src/history`: `GET /history` (citas y médicos por día); `src/reports`: `GET /reports/tickets` (filas, `summary`, `byProfessional` con conteos SQL). Periodo ≤ 92 días, 10 000 filas, freno `history` con `Retry-After`, `HISTORICO_CONSULTADO` con varios días. D1 PDF en el navegador, D2 resúmenes en el servidor, D3 rellamados de `TURNO_RECUPERADO` |

### Bitácora (solo las últimas 5 sesiones; lo viejo se borra)

- **2026-12-09** — Script `npm run simular:llamados` (sin spec: herramienta de
  dev pedida por el dueño): 10 llamados en `prueba` por la API real, la
  cartelera quedó con 11 casillas llamadas. El dueño eligió Historial y
  Reportes: SPEC-27 aprobada (D1–D3 como se recomendaron), implementada
  (`src/history`, `src/reports`, secciones `history`/`reports`, freno con
  `Retry-After`) y verificada (55/55 en vivo + 15 unitarias; 327 en total).
  Prompt en `docs/prompts/SPEC-27-frontend.md`. API reiniciada. Sin commit.

- **2026-12-09** — Prompt `docs/prompts/rutas-pin-y-consultorios-frontend.md`
  (rutas del monolito → nuevas). SPEC-26 (galería de imágenes y videos para
  el fondo del TV) escrita, aprobada (D1 API, D2 50 MB/3 min, D3 20 imágenes
  y 5 videos), implementada y verificada con Cloudinary (38/38 + 6
  unitarias; regresión SPEC-19 49/49). Prompt en
  `docs/prompts/SPEC-26-frontend.md`. API reiniciada. Sin commit.

- **2026-12-09** — El dueño pidió que el médico entre sin el código del
  negocio; SPEC-25 escrita (PIN único en la plataforma) y descartada el
  mismo día: se queda el código. Sin código ni commit.

- **2026-12-09** — SPEC-24 aprobada (D1 Cloudinary con carpeta por
  negocio `imagenes`/`videos`, D2 pública, D3 sin tamaños), implementada
  (`src/media`, `src/brand`, `brand.changed`) y verificada con Cloudinary
  real (41/41 + sin claves 503 + 6 unitarias; 306 pruebas). Lo subido en
  pruebas, borrado. Prompt en `docs/prompts/SPEC-24-frontend.md`. API
  reiniciada. Sin commit.

- **2026-12-09** — El frontend reportó 404 en PIN y Consultorios: pedía
  rutas del monolito (`/api/profesionales/pines`, `/api/turnos/modulos`); se
  le indicaron las nuevas. SPEC-24 (logo del negocio, `/api/marca` del
  monolito) escrita en borrador; faltan D1–D3. Regresión SPEC-08 64/64 y
  SPEC-09 60/60 (las 13 de la parrilla vieja, cubiertas por SPEC-12). Sin
  código ni commit.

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
