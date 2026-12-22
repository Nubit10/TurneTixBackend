# SPEC-10 — Carga diaria del reporte, jornada habitual, alias y purga

Estado: verificada (2026-12-08, v2; aprobada el 2026-12-07 con D1 y D2: solo Salud Plus, se añade `exceljs`. v2: cuatro ajustes al monolito, ver "Cambios v2"). Alcance: módulo 5, parte 3/3. Subir el
reporte de citas (XML o Excel), dar de alta el catálogo que trae, alias de
consultorio, recalcular la jornada habitual y anonimizar los datos de
pacientes viejos. No toca la llegada ni los turnos (módulo 6).

Monolito: `lib/citas/{importar-reporte,reporte-hospital,plan-de-carga,
servicio-del-reporte,medico-creado-a-mano,dia-pasado,jornadas,purga,
resultado-de-carga,rastro-importacion}.ts`, `lib/turnos/unificar-consultorios.ts`,
rutas `app/api/turnos/citas/{importar,purga}` y
`app/api/turnos/profesionales/jornadas` (POST). Pruebas: `carga-*`,
`plan-de-carga`, `servicio-del-reporte`, `fila-reporte`, `fechas-del-reporte`,
`tope-del-excel`, `jornadas-automaticas`, `jornada-fija`, `purga-datos`,
`resultado-de-carga`.

## Problema

Cada mañana el hospital saca de su sistema clínico (Salud Plus) el reporte
con las citas del día y lo sube. Hoy en Nest solo existen las citas a mano
(SPEC-08): sin la carga, la agenda del día está vacía y hay que digitar
cientos de pacientes. El reporte además trae médicos y consultorios que nadie
registró a mano: el catálogo sale de él.

Con el tiempo la base acumula nombres y documentos de pacientes que ya no
hacen falta (la historia clínica vive en Salud Plus). Hay que poder
anonimizarlos sin perder lo que sí se necesita mirar hacia atrás
(inasistencia, jornadas).

## Solución

```
POST /appointments/import (multipart: file)
  └─ leer (XML o XLSX, por contenido) → filas válidas + rechazos
  └─ ¿días pasados sin confirmar? → 409 { requiresConfirmation: 'past-day', dates }
  └─ catálogo: servicios → consultorios (alias) → médicos (unir con manuales)
  └─ una transacción: crear / actualizar / omitir cada fila (decideRow)
  └─ recalcular la jornada de los médicos del archivo en esos días
  └─ 201 resumen + frase lista para el operador
POST /professionals/shifts/recalculate { from?, to? }  → jornada habitual
GET  /appointments/purge?before=   → cuánto se anonimizaría (no escribe)
POST /appointments/purge { before, confirmation } → anonimiza
```

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Monolito | Notas |
| --- | --- | --- | --- | --- |
| `AppointmentImport` (`appointment_imports`) | `id` | uuid | `id` | |
| | `businessId` | uuid, FK `CASCADE` | — | del token |
| | `fileName` | text ≤ 200 | `archivo` | el nombre que mandó el navegador, recortado |
| | `uploadedBy` | uuid, nullable | `subidaPor` | sin FK (rastro) |
| | `date` | text `AAAA-MM-DD`, nullable | `fecha` | null si el archivo traía varios días |
| | `rowsRead` | int | `filasLeidas` | |
| | `created` / `updated` / `skipped` | int | `creadas`/`actualizadas`/`omitidas` | |
| | `errors` | jsonb `[{ row, reason }]` | `errores` | **sin** nombre ni documento del paciente |
| | `createdAt` | timestamptz | `subidaEn` | |
| `OfficeAlias` (`office_aliases`) | `id` | uuid | — | |
| | `businessId` | uuid, FK `CASCADE` | — | |
| | `externalKey` | text | `claveExterna` (PK) | única por negocio |
| | `officeId` | uuid, FK `CASCADE` | `moduloId` | |
| | `createdAt` | timestamptz | `creadoEn` | |
| `Appointment` | `importId` | uuid, nullable | `cargaId` | ahora con FK a `appointment_imports`, `SET NULL` |

Índices: `appointment_imports (businessId, createdAt)`;
`office_aliases` único (`businessId`, `externalKey`) e índice (`officeId`).
Sin columnas nuevas en servicios, consultorios ni profesionales: `externalKey`,
`fixedShift` y `fixedOffice` ya existen (SPEC-04 y 06).

### Contrato de API

| Verbo | Ruta | Permiso | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/appointments/import` | sección `appointments` **o** `agenda` | multipart: `file` (obligatorio), `confirmPastDays` (`'true'` opcional) | 201 `ImportSummary` | 400, 409 día pasado, 413 (> 10 MB), 429, 503 |
| POST | `/api/professionals/shifts/recalculate` | sección `professionals` | `{ from?, to? }` `AAAA-MM-DD` (las dos o ninguna) | 200 `{ from, to, daysLooked, professionalsReviewed, adjustments: [{ id, name, before, after }] }` | 400 |
| GET | `/api/appointments/purge` | rol `ADMIN` | `?before=AAAA-MM-DD` opcional (por defecto hoy − 6 meses) | 200 `{ before, days, appointments, tickets }` | 400, 429 |
| POST | `/api/appointments/purge` | rol `ADMIN` | `{ before, confirmation }` | 200 `{ before, days, appointments, tickets }` (lo que de verdad tocó) | 400, 429 |

`ImportSummary`:

```jsonc
{
  "importId": "uuid",
  "dates": ["2026-12-08"],            // días del archivo, ordenados
  "rowsRead": 312,
  "created": 290, "updated": 4, "skipped": 10,
  "skippedBy": { "repeatedInFile": 6, "unchanged": 3, "patientArrived": 1 },
  "professionals": 14,                // médicos distintos con citas en el archivo
  "errors": [{ "row": 45, "patient": "JUAN PEREZ", "reason": "Falta la hora de la cita." }],
  "hidden": { "appointments": 8, "professionals": ["ANA GOMEZ"] },
  "notIncluded": 3,                   // programadas de esos días que el archivo ya no trae (no se cancelan)
  "catalog": { "services": [], "offices": ["CONS 07 - CONSULTA EXTERNA"], "professionals": ["LUIS DIAZ"], "aliases": ["CONS 7 CONSULTA EXTERNA"] },
  "joined":   [{ "report": "DRA. MARIA GOMEZ", "manual": "María Gómez" }],
  "similar":  [{ "report": "MARIA GOMEZ RUIZ", "manual": "María Gómez", "manualInactive": false }],
  "fixedOfficeKept": [{ "professional": "X", "reported": "CONS 03", "fixed": "CONS 01" }],
  "notMoved": ["Y"],
  "shiftsAdjusted": [{ "professional": "Z", "before": "FULL_DAY", "after": "MORNING" }],
  "result": {                         // la frase para el operador, ya armada
    "tone": "success | with-problems | nothing",
    "title": "Agenda cargada",
    "message": "Agenda del lunes 8 de diciembre cargada: 294 pacientes con 14 médicos.",
    "hiddenNotice": "8 citas se guardaron pero no se ven porque … Aparecerán cuando el administrador lo active." ,
    "notices": ["…consultorio fijo…", "…se unió y aparece una sola vez…"]
  }
}
```

`errors[].patient` va **solo en la respuesta**; en `appointment_imports.errors`
se guarda `{ row, reason }`.

409 de día pasado (no escribe nada; la pantalla reenvía el mismo archivo con
`confirmPastDays=true`):

```json
{ "statusCode": 409, "error": "Conflict",
  "message": "El archivo es de un día que ya pasó. Confirma que quieres cargarlo.",
  "requiresConfirmation": "past-day", "dates": ["2026-12-01"] }
```

### Reglas de negocio

**Lectura del archivo** (`reporte-hospital.ts`)

1. El formato se decide por el **contenido**, no por la extensión: empieza
   con `PK` → XLSX; si no, se lee como XML. Un `.xls` viejo (cabecera OLE
   `D0 CF 11 E0`) → 400 "El archivo es un Excel antiguo (.xls). Guárdalo como
   .xlsx o descarga el XML."
2. Topes: archivo 10 MB → 413 "El archivo pesa más de 10 MB. Súbelo por
   días." XLSX de más de 2 MB → 400 (se rechaza **sin abrirlo**); más de
   20 000 citas → 400. Sin archivo o vacío → 400. Un archivo sin ninguna
   cita válida deja igual su rastro en `appointment_imports` (con los
   motivos) y responde 400 con el primero.
3. XML: cada `<Detalles …/>` con los atributos `fecha_inicio`, `hora_inicio`,
   `tipo_documento`, `numero_documento1`, `nombre_paciente`, `cusp`/`cups`,
   `NombreProcedimiento`, `descripcion_consultorio`, `nombre_profesional`
   (entidades `&#x..;` decodificadas). Sin ningún `<Detalles>` → 400 "El
   archivo no es el reporte de citas."
4. XLSX: el encabezado **se busca** (no está en la primera fila); columnas por
   nombre con los alias del monolito ("Fecha creación" no gana a "Fecha"). Si
   faltan obligatorias → 400 que dice cuáles. Sin encabezado reconocible →
   400, no se carga a medias. La fila de un rechazo es la de la hoja.
5. Fecha `DD/MM/AAAA` o `AAAA-MM-DD`, comprobada contra el calendario (31/02
   y 29/02 no bisiesto se rechazan con el orden esperado en el motivo); celda
   de fecha de Excel se toma tal cual, sin correrla de día. Hora `H:MM`, `HH:MM` o
   `HH:MM:SS` (o celda de hora de Excel); "7:00 a. m." se rechaza con su
   motivo, como en el monolito. La cita se guarda en la
   zona del negocio (`instantOf`).
6. Documento solo con dígitos (`normalizeDocument`); médico con espacios de
   sobra = un solo médico (clave `keyOf`: sin tildes, mayúsculas, espacios
   colapsados).
7. Una fila incompleta **no tumba la carga**: va a `errors` con su motivo y
   el resto entra.
8. Servicio de la fila (`servicioDeLaCita`): si el nombre del consultorio
   dice el servicio, manda él; si no, el procedimiento; si nada,
   "Consulta externa" (prefijo `C`). Odontología, prefijo `O`.

**Día pasado** (`dia-pasado.ts`)

9. Si algún día del archivo es anterior a hoy (zona del negocio) y no vino
   `confirmPastDays=true` → 409 de arriba, **antes de escribir nada**.

**Catálogo que da de alta la carga** (todo dentro del negocio del token)

10. Servicio: manda `externalKey`. Si nadie la tiene, se **adopta** el primero
    que se llame igual sin clave (sin mayúsculas/tildes/espacios; entre varios,
    el activo y luego el del mismo prefijo). Si no hay ninguno, se crea
    `BY_PROFESSIONAL` con el prefijo propuesto o, si está ocupado, la primera
    letra libre A–Z (ninguna libre → 400 "No quedan prefijos de turno
    libres…"). Un servicio desactivado no se reemplaza por otro.
11. Consultorio, en orden: **alias** (`office_aliases.externalKey`) →
    consultorio con esa `externalKey` → **el mismo consultorio físico**
    (mismo servicio y mismo `effectiveNumber`; el activo antes que el
    desactivado) y entonces se guarda la forma nueva como alias → si no,
    se crea con el nombre del reporte, su `externalKey`, el servicio y activo.
    Otro número es otro consultorio. Volver a cargar el alias no crea nada.
    Si otra carga guarda el mismo alias a la vez, no falla (se ignora el
    choque del índice único). La carga **nunca** pisa el `number` puesto a mano.
    **SPEC-43 (v2):** antes del consultorio físico, el creado a mano (sin
    `externalKey`) que se llama igual.
12. Nombres libres: si el nombre de un servicio o consultorio nuevo ya existe
    (comparado como en SPEC-04), se usa `"<nombre> (importado)"`,
    `"(importado 2)"`… Lo mismo con médicos.
13. Médico, en orden: el que tenga esa `externalKey` → un médico **creado a
    mano** (`externalKey` null) **activo** con el nombre igual (sin tildes,
    mayúsculas, puntos, espacios de más ni el "Dr./Dra." delante) y único →
    se **une**: el manual gana la clave y conserva todo lo suyo (programas,
    especialidades, cuenta, servicio); su consultorio sigue la regla 14 como
    el de cualquier médico que ya existía → si no, se crea (activo, `FULL_DAY`,
    servicio y consultorio de la fila). Dos manuales iguales, uno parecido
    (todas las palabras del corto en el largo, al menos dos) o uno igual pero
    **desactivado**: no se une, se crea aparte y se avisa en `similar`. Si otra
    carga ganó la carrera (ya puso la clave), se usa ese sin error.
14. A un médico que ya existía la carga **no** le cambia el servicio. Sí le
    cambia el consultorio habitual al del reporte, salvo: `fixedOffice` → se
    queda y se anota en `fixedOfficeKept`; destino fuera de uso
    (`whyOfficeOutOfUse`) **y** pacientes en sala hoy → se queda y se anota en
    `notMoved`. "Pacientes en sala" son turnos del módulo 6: hasta entonces es
    un método con nombre que devuelve 0. Los temporales (SPEC-09) siguen
    mandando sobre el habitual. La carga **no** aplica el cupo de dos médicos
    por consultorio: el reporte del hospital manda.

**Las citas** (`plan-de-carga.ts`), en **una** transacción

15. Clave de la cita: (día, documento normalizado, médico del reporte, hora).
    Emparejamiento en dos pasadas: primero las filas exactas por
    `reportProfessionalId`; luego, las que no casaron buscan entre las citas
    **reasignadas** (SPEC-08) por (día, documento, hora) que ninguna exacta
    reclamó, una fila por reasignada.
16. `decideRow`: repetida en el mismo archivo → omitir (`repeatedInFile`);
    sin cita guardada → crear (`origin = IMPORT`, `importId`,
    `reportProfessionalId`); cita no `SCHEDULED` (llegó, atendida o
    cancelada aquí) → omitir (`patientArrived`), **no se resucita**; iguales
    → omitir (`unchanged`); si no, se actualizan **solo** los campos que
    cambian (nombre, tipo de documento, procedimiento, cups y servicio, salvo
    en una reasignada, a la que no se le revierte).
17. **Sin** validación de cupo de horas ni de jornada: el reporte puede apilar
    pacientes en la misma hora (por eso el índice de cupo es solo `MANUAL`).
    El índice único del día sigue protegiendo de duplicados.
18. Las citas de un médico, consultorio o servicio desactivado **se guardan
    igual** con estas reglas y quedan ocultas al leer (SPEC-08, `attends`);
    aparecen al activarlo sin volver a subir el archivo. Se cuentan en
    `hidden`, no en `notIncluded`.
19. Las citas programadas de esos días que el archivo ya no trae **no se
    cancelan**: solo se cuentan (`notIncluded`, sin las de quien no atiende).
20. Subir el mismo archivo dos veces no cambia nada la segunda vez.

**Después de guardar**

21. Se recalcula la jornada habitual (regla 23) **solo** de los médicos del
    archivo y **solo** con los días del archivo; va en `shiftsAdjusted`.
22. Evento `CITAS_IMPORTADAS` con el detalle de `rastro-importacion.ts`
    (cifras, fechas, catálogo creado, jornadas antes→después, ocultas,
    no movidos, consultorio fijo, unidos, parecidos). Sin datos de pacientes.
    Freno de consultas pesadas `import` (SPEC-03): 429 / 503.

**Jornada habitual** (`jornadas.ts`)

23. Por médico y por día con citas no canceladas: la jornada del día sale de
    sus horas (`shiftFromTimes` con las horas de los ajustes). La habitual es
    la que **más días** se repite; empate → `FULL_DAY`. Sin citas en el
    periodo → no se toca. `fixedShift` → no se toca (sigue `FULL_DAY`).
24. `POST /professionals/shifts/recalculate`: sin cuerpo, los últimos 30 días
    hasta hoy. Una sola fecha → 400 "Indica las dos fechas del periodo, o
    ninguna."; al revés → 400; más de 366 días → 400. Evento
    `JORNADAS_RECALCULADAS` con periodo y "nombre: antes → después".

**Purga** (`purga.ts`)

25. Se anonimiza lo **anterior** a `before`: `patientName = 'Paciente
    anonimizado'`, `patientDocument = 'ANON-' || id` (el id evita chocar con
    el índice único del día), `documentType`, `procedure` y `cups` a null. Se
    conserva todo lo demás (fecha, hora, médico, estado): de ahí salen la
    inasistencia y las jornadas.
26. `before` válido y **pasado**: hoy → 400 "Hoy no se purga: es la agenda que
    se está atendiendo ahora mismo."; futuro → 400. Por defecto en el GET:
    hoy − 6 meses (por meses, no días). Cualquier día pasado vale, como en el
    monolito (su "mínimo un mes" es solo del valor por defecto).
27. POST: `confirmation` (trim) tiene que ser igual a `before` → si no, 400
    "La fecha escrita no coincide con la del límite."
28. Las ya anonimizadas (`ANON-…`) se saltan: repetir la purga no cuenta ni
    toca nada. Se hace con **un** `UPDATE` por conjunto en una transacción (en
    Postgres no hacen falta los bloques de 500 del monolito). `tickets`
    responde 0 hasta el módulo 6, que agregará sus turnos a la misma purga.
29. Freno `purge_preview` (GET) y `purge` (POST). Evento
    `CITAS_DATOS_PURGADOS` con `before`, días y cifras. Es manual: nunca
    efecto secundario de la carga.

> Decisión pendiente D1 — **Formato del reporte.** El reporte es el de Salud
> Plus del hospital; el producto es multi-negocio. Propuesta: en esta spec se
> implementa **solo** ese formato (XML/XLSX de Salud Plus) disponible para
> cualquier negocio; otros formatos serían otra spec cuando haya otro
> cliente. ¿De acuerdo?

> Decisión pendiente D2 — **Dependencias.** Leer `.xlsx` necesita `exceljs`
> (la misma que usa el monolito, mediana, sin dependencias nativas) y la
> subida usa `FileInterceptor` de `@nestjs/platform-express` (ya instalado;
> falta `@types/multer` en desarrollo). ¿Se aprueba añadir `exceljs`? La
> alternativa es aceptar solo XML en esta spec.

## Sin cambios / fuera de alcance

- Llegada del paciente, turnos y "pacientes en sala" (módulo 6): aquí son
  métodos con nombre.
- Historial de cargas (listar `appointment_imports`): no hay ruta en el
  monolito; se guarda el rastro para un reporte posterior.
- Unificar consultorios duplicados a mano (pantalla del monolito): otra spec
  si se pide; aquí solo se usa la clave del consultorio físico.
- El cupo de dos médicos por consultorio no se aplica a la carga (regla 14).

## Para el frontend

- **Cargar agenda**: `POST /api/appointments/import` con `FormData` (`file`).
  Si responde 409 con `requiresConfirmation: 'past-day'`, preguntar mostrando
  `dates` y reenviar **el mismo archivo** con `confirmPastDays=true`.
  Mostrar `result.title` y `result.message` con el tono `result.tone`;
  `result.hiddenNotice` aparte y sin tono de error; `result.notices` como
  avisos neutros; `errors` como lista "PACIENTE (fila N): motivo". El resto
  del resumen es para quien quiera detalle.
- **Profesionales → Recalcular jornadas**: `POST
  /api/professionals/shifts/recalculate` (cuerpo opcional `{ from, to }`).
- **Purga** (solo administrador): `GET /api/appointments/purge` para la vista
  previa; para confirmar, el usuario escribe la fecha límite y se manda
  `POST { before, confirmation }`.
- Tras una carga, refrescar la parrilla (`GET /appointments/schedule`).

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/appointment-imports/entities/appointment-import.entity.ts` | Nuevo. Rastro de cada carga |
| `src/appointment-imports/helpers/report-file.ts` | Nuevo. Leer XML/XLSX → filas y rechazos (puro) |
| `src/appointment-imports/helpers/report-row.ts` | Nuevo. Fecha, hora, servicio de la fila, `keyOf` (puro) |
| `src/appointment-imports/helpers/load-plan.ts` | Nuevo. `decideRow`, claves, emparejar en dos pasadas (puro) |
| `src/appointment-imports/helpers/report-catalog.ts` | Nuevo. Usar/adoptar/crear servicio y unir con el creado a mano (puro) |
| `src/appointment-imports/helpers/purge.ts` | Nuevo. Límite de la purga (puro) |
| `src/appointment-imports/import-catalog.service.ts` | Nuevo. Alta del catálogo del reporte |
| `src/appointment-imports/filters/file-too-large.filter.ts` | Nuevo. 413 en español |
| `src/appointment-imports/helpers/import-result.ts` | Nuevo. Frase para el operador y detalle del evento (puro) |
| `src/appointment-imports/appointment-imports.{service,controller,module}.ts` | Nuevo. Carga, transacción de citas y purga (`GET/POST appointments/purge`) |
| `src/offices/entities/office-alias.entity.ts` | Nuevo. Alias de consultorio |
| `src/professionals/helpers/usual-shift.ts` | Nuevo. Jornada habitual por días (puro) |
| `src/professionals/usual-shifts.service.ts` + `professionals.controller.ts` | `UsualShiftsService` y su ruta (antes de `:id`) |
| `src/appointments/appointments.service.ts` | `attendingIds` pasa a público (la usa la carga) |
| `src/appointments/entities/appointment.entity.ts` | FK de `importId` |
| `src/appointment-imports/helpers/appointment-imports.spec.ts` | Unitarias de las reglas puras |
| `package.json` | `exceljs`, `@types/multer` (D2) |

## Criterios de aceptación

1. XML con N filas válidas y una mala: entran N, la mala sale en `errors`
   con fila y motivo; en la base `errors` no tiene nombre ni documento.
2. XLSX con el encabezado en la fila 4: se lee; sin columnas obligatorias →
   400 que las nombra; `.xls` viejo → 400; XLSX > 2 MB → 400; archivo
   > 10 MB → 413.
3. Archivo de un día pasado sin confirmar → 409 con `dates` y **nada**
   escrito; con `confirmPastDays=true` → 201.
4. Subir el mismo archivo dos veces: la segunda `created = 0`,
   `updated = 0`, todo en `unchanged`.
5. Fila repetida en el archivo → una cita, `repeatedInFile = 1`.
6. Cita `ARRIVED`/`CANCELLED` aquí: la carga no la toca (`patientArrived`).
7. Cambio de nombre/procedimiento en el reporte → `updated` y solo esos
   campos cambian.
8. Cita reasignada a mano: la recarga no la duplica ni le revierte el
   servicio; con la fila exacta y otra del mismo paciente con un tercero, la
   del tercero se crea aparte.
9. Catálogo: servicio/consultorio/médico nuevos nacen activos con su clave;
   "CONS 7 - CONSULTA EXTERNA" frente a "CONS 07 - CONSULTA EXTERNA" del
   mismo servicio → alias, no otro consultorio; otro número → otro.
10. Médico manual con el mismo nombre (con "Dra." y tildes distintas) → se
    une (con consultorio fijo, lo conserva); parecido o desactivado → nace aparte y sale
    en `similar`.
11. `fixedOffice` → no se mueve y sale en `fixedOfficeKept`; sin él, se
    mueve al consultorio del reporte; el `number` manual no cambia.
12. Médico desactivado: sus citas se guardan, `hidden` las cuenta, no salen
    en la parrilla; al activarlo aparecen.
13. Jornadas: médico con citas solo de mañana todos los días → `MORNING`;
    tantas mañanas como tardes → `FULL_DAY`; `fixedShift` → sigue
    `FULL_DAY`; médico sin citas → igual. Recalcular con una sola fecha →
    400.
14. Purga: GET cuenta citas anteriores a `before`; POST con confirmación
    distinta → 400; con `before` = hoy o futuro → 400; tras purgar, nombre y
    documento anonimizados, fecha/médico/estado intactos; repetir → 0.
    Dos pacientes del mismo médico a la misma hora no chocan.
15. Multi-negocio: la carga del negocio A no adopta servicios, consultorios,
    alias ni médicos del B; la purga de A no toca citas de B; un OPERATOR no
    purga (403).
16. `npm run build`, `npm run lint` y las unitarias sin errores; regresión
    SPEC-08 y SPEC-09 limpia.

## Progreso

> Se marca cada paso al terminarlo, no al final.

- [x] Dependencias (D2): `exceljs` y `@types/multer` instalados
- [x] Entidades `appointment_imports` y `office_aliases` registradas; FK
      `SET NULL` de `Appointment.importId`
- [x] Helpers puros (`report-row`, `report-file`, `load-plan`,
      `report-catalog`, `import-result`, `purge`, `usual-shift`)
- [x] Unitarias de los helpers (24, `appointment-imports.spec.ts`)
- [x] `AppointmentImportsService` + `ImportCatalogService` + controller +
      módulo (registrado en `app.module.ts`); `attendingIds` público
- [x] `UsualShiftsService` y `POST professionals/shifts/recalculate` antes de `:id`
- [x] Eventos y freno de consultas pesadas
- [x] build, lint, unitarias; verificación contra la base

### Cambios v2 (2026-12-08, al implementar; sin cambio de alcance)

Corregidos arriba para que la spec diga lo mismo que el monolito:

- La hora solo acepta `H:MM`, `HH:MM` y `HH:MM:SS` (regla 5).
- XLSX > 2 MB y más de 20 000 citas → 400; solo el archivo > 10 MB es 413
  (regla 2).
- La purga acepta cualquier día pasado (regla 26).
- El manual que se une sigue la regla 14 para el consultorio: lo conserva si
  es fijo (regla 13, criterio 10; prueba `carga-medico-creado-a-mano`).
- La purga vive en el módulo `appointment-imports` (mismas rutas).

## Resultado

Verificada el 2026-12-08 contra la base local: 55/55 comprobaciones en vivo
(script de verificación; negocios `s10a-mxf8vx5p` y `s10b-mxf8vx5p` quedan
en la base local). Cubre los criterios 1 a 15: errores por fila sin datos
del paciente en `appointment_imports`, XLSX con encabezado en la fila 4,
`.xls`, topes 2 MB (400) y 10 MB (413), 409 de día pasado sin escribir nada,
idempotencia, repetidas, cancelada, cambio de nombre, reasignada + tercero,
alias, otro número, unión con manual, manual desactivado, consultorio fijo,
número a mano, médico desactivado oculto y visible al activarlo, jornadas,
recalcular (200/400), purga (vista previa, confirmación, hoy/futuro, dos
pacientes a la misma hora, repetir = 0), multi-negocio y 403 del operador.

Notas:

- Los eventos `citas.importadas`, `citas.datos.purgados` y
  `profesionales.jornadas.recalculadas` se emiten, pero la lista blanca de
  SPEC-03 (igual que el monolito) no los guarda en `security_events`.
- La frase cuenta como pacientes `creadas + actualizadas + omitidas`, también
  las repetidas en el archivo (igual que el monolito).
- Regresión de SPEC-08/09: en vivo solo lo que usa la carga (listar,
  parrilla, cancelar, cambiar de profesional, activar/desactivar); los
  scripts completos de 08 y 09 no se volvieron a correr.
