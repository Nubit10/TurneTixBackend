# SPEC-49 — Formatos de carga por negocio (Kubapp y los que vengan)

Estado: verificada (2026-12-22, v2; aprobada por el dueño ese día con D1 y D2 como se
propusieron. v2: precisiones al implementar, en las reglas 1, 4, 7, 12 y 17). Alcance: la
carga de citas de SPEC-10 (leer el archivo, catálogo, emparejar), el documento del
paciente opcional en las citas y la búsqueda por nombre al registrar la llegada. No toca
el conector (SPEC-34/40) ni las integraciones (SPEC-32), salvo para que no salgan datos
del paciente.

## Problema

SPEC-10 solo lee el reporte de Salud Plus (su D1: "otros formatos serían otra spec
cuando haya otro cliente"). Ya hay otro cliente: usa **Kubapp** y su Excel no carga
ninguna cita. El dueño pide que el sistema se adapte al archivo que se suba, **sin
cambiar código por cada cliente**.

El archivo real revisado (168 citas, 6 médicos, 3 días de una semana) trae:
`Fecha Cita`, `Profesional`, `Hora`, `Nombre Beneficiario`, `Nombre Especialidad` y
`CONSULTORIO`. Contra el lector actual:

| Dato | En Kubapp | Hoy |
| --- | --- | --- |
| Títulos | `Fecha Cita`, `Nombre Beneficiario` | No los reconoce: 0 citas |
| Documento del paciente | **No viene** | Obligatorio: es la clave de la cita |
| Hora | 11 de 168 como `07:15*` | Rechaza esas filas |
| Nombre de pacientes y médicos | Apellidos primero | El televisor mostraría el apellido como nombre |

## Decisiones

- **Del dueño (2026-12-22): la especialidad y el consultorio del archivo se ignoran.**
  Se configuran en el sistema.
- **Del dueño (2026-12-22): el `*` de la hora no significa nada.** Se descarta y la
  cita entra.

> D1 (aprobada) — **Citas sin documento.** El archivo de Kubapp no lo trae.
> Propuesta: aceptarlas y reconocer a la persona por su nombre, junto con el día, el
> médico y la hora. Si algún día el archivo trae el documento, se usa. Consecuencia: si
> Kubapp corrige cómo se escribe un nombre, esa cita entra como nueva y la anterior
> queda. La alternativa es exigir el documento, y entonces este cliente no puede cargar.

> D2 (aprobada) — **La cita que cambió de hora.** Con archivos semanales que se
> vuelven a subir, hoy la hora vieja se queda y la nueva se agrega: la persona sale dos
> veces. Propuesta: si es sin duda la misma cita (regla 17), se **mueve**. Las que
> desaparecen del archivo **no se cancelan**, solo se cuentan, como hoy (SPEC-10,
> regla 19).

## Solución

```
Archivo → buscar el encabezado
  ├─ formato guardado del negocio  ─┐
  ├─ formato conocido (Salud Plus,  ├─► filas → citas (como SPEC-10)
  │  Kubapp)                       ─┘
  └─ ninguno → 409 "unknown-format" con las columnas y una propuesta
        └─ el administrador dice qué es cada columna, ve la vista previa,
           lo guarda y carga. La próxima vez entra solo.
```

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `ImportFormat` (`appointment_import_formats`) | `id`, `businessId` | uuid | FK `CASCADE` |
| | `name`, `nameKey` | text | único por negocio |
| | `columns` | jsonb | campo → título de la columna (abajo) |
| | `dateOrder` | enum `DMY` / `MDY` / `YMD` | |
| | `nameOrder` | enum `FIRST_NAME_FIRST` / `LAST_NAME_FIRST` | pacientes y médicos |
| | `createdBy`, `createdAt`, `updatedAt` | | `timestamptz` |
| `Appointment` | `patientDocument` | text, **nullable** | antes obligatorio |
| | `patientFirstName` | text, nullable | solo si el formato permite saberlo |
| | `patientKey` | text, nullable | nombre normalizado; solo en citas sin documento |
| `AppointmentImport` | `formatName` | text, nullable | con qué formato entró |

Índice nuevo, único parcial: (`businessId`, `date`, `professionalId`, `startsAt`,
`patientKey`) `WHERE "patientDocument" IS NULL`. El único de hoy no sirve para estas
citas: en Postgres dos nulos no chocan.

`columns`: `date` y `professional` obligatorios; `time` opcional **solo** si la hora va
en la misma celda de la fecha; el paciente en `patientName`, o en `patientFirstName` +
`patientLastName`; opcionales `document`, `documentType`, `procedure`, `cups`.
**No hay campo para especialidad ni consultorio.**

### Contrato de API

| Verbo | Ruta | Permiso | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/appointments/import` | sección `appointments` o `agenda` | lo de hoy + `format` opcional (JSON como texto; solo `ADMIN`) | 201 `ImportSummary` + `format: { name, source }` + `moved` + `toConfigure` | 400, 403, 409 (`past-day`, `unknown-format`), 413, 429 |
| POST | `/api/appointments/import/preview` | `ADMIN` | `file`, `format` | 200 `{ format, valid, rejected, dates, rows, errors }` (5 filas de muestra). No escribe. Sin `name` en `format` también vale | 400, 409 (`unknown-format`, sin `format`), 413, 429 |
| GET | `/api/appointment-import-formats` | `ADMIN` | — | 200 lista de los guardados | |
| DELETE | `/api/appointment-import-formats/:id` | `ADMIN` | — | 204 | 404 |

`source`: `builtin` o `saved`. `toConfigure`: médicos del archivo sin consultorio,
`[{ id, name }]`. Mandar `format` al cargar lo **guarda** (o actualiza el del mismo
nombre) si entró al menos una cita.

409 de formato desconocido (no escribe nada):

```json
{ "statusCode": 409, "error": "Conflict",
  "message": "Este archivo tiene un formato nuevo. Indica qué es cada columna.",
  "requiresConfirmation": "unknown-format",
  "columns": [{ "header": "Fecha Cita", "samples": ["05/01/2027", "07/01/2027"] }],
  "suggested": { "columns": { "date": "Fecha Cita" }, "dateOrder": "DMY", "nameOrder": "FIRST_NAME_FIRST" } }
```

A quien no es administrador, el mismo 409 sin `columns` ni `suggested`, con "Este
archivo tiene un formato nuevo. Pide al administrador que lo configure."

### Reglas de negocio

**Reconocer el formato**

1. Los títulos se comparan sin tildes, mayúsculas, puntos ni espacios de más, y por
   nombre, no por posición. Las columnas que sobran no estorban. El nombre de un formato
   se compara sin mayúsculas ni espacios de más; no puede ser el de uno de fábrica.
2. Orden: formato guardado del negocio (el que más columnas case; empate, el más
   reciente) → conocidos → 409. **Nunca se adivina y se carga**: la propuesta solo
   sirve para llenar la pantalla.
3. **Kubapp**, conocido de fábrica: `Fecha Cita`, `Hora`, `Profesional` y
   `Nombre Beneficiario`; `DMY`; apellidos primero. Si trae una columna de documento
   (`Documento`, `Número documento`, `Identificación`, `Cédula`), la usa.
4. **Salud Plus** (XML y XLSX) sigue exactamente como en SPEC-10, con su consultorio y
   su servicio. Ignorarlos es de los demás formatos, y mover citas (regla 17) también.

**Leer cada fila**

5. Hora: `H:MM`, `HH:MM`, `HH:MM:SS`, `7:00 a. m.` / `2:30 PM` o celda de hora de Excel.
   Los signos que sobren (`07:15*`) se descartan, en **todos** los formatos. Solo se
   rechaza lo que no es una hora.
6. Fecha según `dateOrder`, comprobada contra el calendario. Las celdas de fecha de
   Excel se toman tal cual.
7. Apellidos primero: los dos primeros son apellidos y el resto, nombres; con dos
   palabras, uno y uno. "De", "del", "la", "los", "san"… van con la palabra que sigue
   ("DE LA HOZ PEREZ ANA" → Ana / De la Hoz Perez). Se guarda **nombres y apellidos**, y
   los nombres aparte en `patientFirstName`. Quien tenga un solo apellido y dos nombres
   saldrá mal ordenado: el archivo no permite saberlo.
8. `patientFirstName` pasa al turno al registrar la llegada, y la voz corta también lo
   usa: el televisor dice "Lazaro P." y no "Perez L.".

**Médicos, servicio y consultorio**

9. La carga **no crea ni cambia** consultorios, servicios ni especialidades del médico
   con estos formatos (única excepción: el servicio de arranque de la regla 10). Su
   ficha manda.
10. El médico se empareja como en SPEC-10 (regla 13), con el nombre ya en orden. El que
    no existe se crea sin consultorio, con el servicio por profesional del negocio si
    hay uno solo activo; si no, "Consulta externa" (se adopta o se crea).
11. La cita toma el **servicio de la ficha del médico**, no uno fijo. Por eso, al
    cambiarle el servicio en su ficha, sus citas programadas de hoy en adelante que
    entraron con estos formatos **se pasan al servicio nuevo**. Hoy eso da 400 ("tiene
    citas programadas…", SPEC-09, regla 25) y no dejaría configurar a un médico recién
    cargado. Con otras citas programadas (a mano, de Salud Plus o de una integración) o
    con pacientes de hoy en la sala, sigue dando 400.
12. Un médico sin consultorio recibe citas y llegadas, pero **no puede llamar** (ya es
    así). Por eso salen en `toConfigure` y en un aviso: "Sin consultorio no se puede llamar
    a los pacientes. Asígnaselo en Profesionales a: …".

**Citas sin documento (D1)**

13. La clave es (día, `patientKey`, médico, hora). `patientKey` es el nombre completo
    sin tildes, mayúsculas ni signos.
14. Si después llega la misma cita **con** documento, se completa en la que ya existe.
15. `POST /appointments/search` acepta `{ document }` o `{ name }` (uno de los dos; al
    menos 3 letras; todas las palabras, en cualquier orden; máximo 20). Encuentra
    también a quien sí tiene documento.
16. `patientDocument` puede venir `null` en agenda, consultorio, historial, reportes y
    cartelera. Agendar **a mano** lo sigue pidiendo. La purga (SPEC-10) también
    anonimiza estas citas y borra `patientFirstName` y `patientKey`; ninguno de los dos
    sale por integraciones (SPEC-32, D5).

**Volver a subir el archivo (D2)**

17. Se mueve la cita cuando, entre los días del archivo y con el mismo médico, a esa
    persona le falta **una** cita guardada y le sobra **una** en el archivo. La guardada
    tiene que seguir programada, venir de una carga y no haberse reprogramado ni
    reasignado a mano. Con más de una candidata no se adivina: entra como nueva.
    Solo de hoy en adelante. Se comprueba otra vez al escribir: si el paciente llega
    mientras se carga el archivo, o el hueco ya está ocupado, esa fila no se aplica y el
    resto de la carga sigue.
18. El resto de SPEC-10 no cambia: subir lo mismo dos veces no hace nada, quien ya llegó
    no se toca, los días pasados piden confirmar.

## Sin cambios / fuera de alcance

- CSV, PDF y `.xls` antiguo: se guardan como `.xlsx` desde Excel.
- Editar un formato guardado: se borra y se configura otra vez con el archivo.
- Conectarse a la API de Kubapp, si tiene: sería con el conector (SPEC-34).

## Para el frontend

- **Cargar agenda**: los textos dejan de hablar solo de Salud Plus. Ante el 409
  `unknown-format`, una ventana con cada columna, sus ejemplos y a qué corresponde
  (con `suggested` ya puesto), el orden de la fecha y del nombre, la vista previa y
  "Guardar y cargar" (el mismo archivo con `format`).
- **Resultado**: mostrar `toConfigure` con enlace a Profesionales, y `moved`.
- **Registro de llegada**: buscar por documento **o por nombre**.
- Donde se muestra el documento, no pintar nada si viene `null`.
- **Ajustes**: lista de formatos guardados, con borrar.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/appointment-imports/entities/import-format.entity.ts` | Nuevo |
| `src/appointment-imports/helpers/report-format.ts` | Nuevo. Formatos conocidos, reconocer, proponer (puro) |
| `src/appointment-imports/helpers/person-name.ts` | Nuevo. Apellidos primero (puro) |
| `src/appointment-imports/helpers/{report-file,report-row,load-plan,import-result}.ts` | Leer según el formato, hora con signos, clave sin documento, mover, avisos |
| `src/appointment-imports/{appointment-imports,import-catalog,import-formats}.service.ts`, controladores y módulo | Rutas nuevas, catálogo que respeta la ficha, purga |
| `src/appointments/entities/appointment.entity.ts` | Campos e índice |
| `src/appointments/appointments.service.ts`, `helpers/schedule.ts`, `dto/search-appointments.dto.ts` | Buscar por nombre; documento `null` al filtrar y al cambiar de médico |
| `src/professionals/professionals.service.ts` | Cambiar el servicio pasa las citas de estos formatos (regla 11) |
| `src/tickets/tickets.service.ts`, `src/settings/helpers/voice.ts` | `patientFirstName` en la llegada y en la voz corta |
| `src/integrations/events/change-triggers.sql.ts`, `core/commands.service.ts` | No sacar los campos nuevos; si la integración cambia el nombre, el nombre suelto de antes se quita |
| `src/board`, `src/counter`, `src/doctor-desk`, `src/reports` | Documento `null` y el nombre suelto para la voz |
| `src/common/helpers/person-key.ts` | `personKey`, que estaba en Admisiones |
| `scripts/sql/spec49-formatos-de-carga.sql` | Fuera de dev, antes de desplegar |

## Criterios de aceptación

1. El archivo real de Kubapp: 168 citas, 0 rechazos (las 11 con `*` incluidas), 6
   médicos y ningún consultorio ni especialidad creados.
2. Subirlo otra vez: 0 creadas, 0 movidas, 168 sin cambios.
3. Después de la primera carga se le puede cambiar el servicio y el consultorio a un
   médico nuevo, y sus citas pasan al servicio nuevo. Volver a cargar no se los cambia.
   Con una cita a mano o de Salud Plus, cambiar el servicio sigue dando 400.
4. Una cita con otra hora se mueve; con dos candidatas, no. Una que ya llegó no se toca.
5. Un Excel con títulos inventados: 409; con `format`, vista previa y carga; la segunda
   vez entra solo. Un operador recibe el 409 sin columnas y 403 si manda `format`.
6. Un formato de un negocio no se ve ni se usa en otro (404).
7. Buscar por nombre, registrar la llegada, llamar: el televisor muestra nombre e
   inicial del apellido, y la voz también.
8. La purga anonimiza citas sin documento. Un evento de integración no lleva
   `patientFirstName` ni `patientKey`.
9. El XML y el XLSX de Salud Plus cargan igual que antes (pruebas de SPEC-10).
10. `npm run build`, `npm run lint` y las unitarias sin errores.

> El archivo real tiene datos de pacientes: se usa solo en local para verificar. No se
> copia al repositorio, y las pruebas llevan nombres inventados.

## Progreso

- [x] Entidades, índice y SQL
- [x] Reconocer el formato y leer las filas (con unitarias)
- [x] Catálogo que respeta la ficha del médico, y cambiarle el servicio con citas
- [x] Citas sin documento: clave, búsqueda por nombre, purga, integraciones
- [x] Mover la cita que cambió de hora
- [x] Rutas de formatos y vista previa
- [x] Verificación en vivo en una copia de la base
- [x] Prompt del frontend (`docs/prompts/SPEC-49-frontend.md`)

## Resultado

2026-12-22: 121/121 en vivo contra una copia de la base (ya borrada), 474 unitarias, lint y
compilación bien.

| # | Cómo se comprobó |
| --- | --- |
| 1, 2 | El archivo real: 168 creadas, 0 rechazos, 6 médicos, ningún consultorio ni especialidad. Las 168 horas, leídas aparte, coinciden una a una (11 con `*`). Otra vez: 0 creadas, 0 movidas, 168 sin cambios |
| 3 | Servicio y consultorio cambiados después de cargar; sus citas pasan al servicio nuevo y recargar no los toca. Con una cita a mano o de Salud Plus, o con un paciente en la sala: 400 |
| 4 | Se mueve de hora y de día; con dos candidatas, reprogramada a mano o ya llegada, no. Un paciente que llega **mientras** se carga no se mueve, y un hueco ocupado no tumba la carga. Dos personas subiendo el mismo archivo a la vez: ninguna repetida |
| 5, 6 | 409 con columnas → vista previa (no escribe) → guardar y cargar → la segunda vez entra solo, también a la admisionista. Ella: 409 sin columnas y 403 con `format`. Otro negocio: no lo ve, no lo usa, 404 al borrarlo |
| 7 | Buscada por nombre, llegada y llamado: el televisor vinculado recibió "Lazaro P." por su canal y la voz "Lázaro Pérez". Desde Admisiones se reconoce su cita por el nombre (`has_appointment`) |
| 8 | Purga con `patientFirstName` y `patientKey` en nulo; ni la fila del disparador ni los eventos llevan datos del paciente |
| 9 | El lector de SPEC-48 y el nuevo dan lo mismo en 60 archivos generados de Salud Plus (4642 filas, XML y XLSX) |

`scripts/sql/spec49-formatos-de-carga.sql` corrido dos veces en otra copia: el mismo esquema
que deja `synchronize`, salvo los nombres de dos restricciones.

La API del 3010 y la base local la tienen desde ese día: las mismas filas en todas las
tablas. Los ejemplos del prompt del frontend se probaron tal cual (19/19).

Pendiente: conectar el frontend (lo hace el compañero). Sin probar: la carga desde el
navegador (solo se comprobó que los lectores del frontend entienden las respuestas), un
televisor físico y la voz oída en una sala.

Visto de paso: la purga (SPEC-10) dejaba el nombre del paciente en `tickets`. Se arregló en
SPEC-50.
