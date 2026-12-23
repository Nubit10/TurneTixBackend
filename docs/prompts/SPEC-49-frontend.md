# Prompt para el frontend — SPEC-49: formatos de carga por negocio y citas sin documento

> **Estado del backend:** verificada, y la API del 3010 (la del túnel) ya la tiene desde el
> 2026-12-22. Falta conectar el frontend.

Implementa lo que sigue en el frontend de DigiTurno. Lee primero tu `AGENTS.md` y escribe la
spec antes del código. Los archivos que se nombran son los del commit `d99addc`.

Rutas con `Authorization: Bearer <token>` y prefijo `/api`. No se quita ningún campo: con la
pantalla de hoy ya debería entrar el Excel de Kubapp (visto en el código, sin probar en el
navegador: es el paso 1 de la prueba final).

**Qué cambia.** El Excel de citas puede venir de cualquier sistema. El backend reconoce solo
el de **Salud Plus** y el de **Kubapp**; cualquier otro lo configura una vez el
administrador, diciendo qué es cada columna, y desde entonces entra solo. De los archivos
que no son de Salud Plus se ignoran la especialidad y el consultorio: se configuran en
Profesionales. Kubapp no trae el documento del paciente.

## 1. Cargar agenda: un archivo con formato nuevo

`components/citas/CargarReporteCitas.tsx` (`avisarFallo`), `lib/citas/carga-del-backend.ts`,
`lib/contratos/carga-de-agenda.ts`.

`POST /appointments/import` (multipart: `file`, y `confirmPastDays` como hoy) responde
**409** si no reconoce el archivo. No escribió nada:

```json
{
  "statusCode": 409,
  "message": "Este archivo tiene un formato nuevo. Indica qué es cada columna.",
  "requiresConfirmation": "unknown-format",
  "columns": [
    { "header": "Día", "samples": ["01/13/2027", "01/14/2027"] },
    { "header": "Médico tratante", "samples": ["Luis Díaz"] }
  ],
  "suggested": {
    "columns": { "date": "Día", "professional": "Médico tratante" },
    "dateOrder": "MDY",
    "nameOrder": "FIRST_NAME_FIRST"
  }
}
```

- Es otro valor de `requiresConfirmation`, distinto de `past-day`. Hoy sale como un error
  cualquiera, porque la pantalla solo conoce `past-day`.
- **A quien no es administrador** le llega sin `columns` ni `suggested`: solo se muestra el
  mensaje ("Pide al administrador que lo configure").
- `samples`: hasta 3 valores reales del archivo. Pueden ser nombres de pacientes: no se
  guardan ni se mandan a ningún otro lado.

### La ventana del administrador

Por cada columna: el título, sus ejemplos y una lista para decir qué es, con `suggested` ya
puesto. Lo que no se use queda en "No usar".

| Campo | Texto sugerido | ¿Hace falta? |
| --- | --- | --- |
| `date` | Fecha de la cita | Sí |
| `time` | Hora | Si no viene en la misma celda de la fecha |
| `professional` | Médico | Sí |
| `patientName` | Nombre completo del paciente | Este, **o** los dos siguientes juntos |
| `patientFirstName`, `patientLastName` | Nombres / Apellidos | En columnas aparte |
| `document`, `documentType` | Documento / Tipo de documento | No |
| `procedure`, `cups` | Procedimiento / CUPS | No |

Además: el nombre del formato (1 a 60 letras; no puede ser "Salud Plus" ni "Kubapp"), el
orden de la fecha (`DMY` día/mes/año, `MDY` mes/día/año, `YMD` año-mes-día) y cómo se
escriben los nombres (`FIRST_NAME_FIRST` nombres primero, `LAST_NAME_FIRST` apellidos
primero; vale para pacientes y médicos).

### Vista previa (solo administrador)

`POST /appointments/import/preview`, multipart con `file` y `format` (texto JSON). No
escribe nada. `name` puede faltar todavía. Pídanla con un botón o al dejar de cambiar, no en
cada clic: el tope es de 60 cada 10 minutos (429 con `Retry-After`).

```json
{
  "columns": {
    "date": "Día", "time": "Desde", "professional": "Médico tratante",
    "patientFirstName": "Nombres", "patientLastName": "Apellidos"
  },
  "dateOrder": "MDY",
  "nameOrder": "FIRST_NAME_FIRST"
}
```

200:

```json
{
  "format": { "name": "Vista previa", "source": "saved" },
  "valid": 41,
  "rejected": 1,
  "dates": ["2027-01-13"],
  "rows": [
    { "row": 3, "date": "2027-01-13", "time": "14:30", "patientName": "Ana María Pérez",
      "patientDocument": null, "professional": "Luis Díaz" }
  ],
  "errors": [{ "row": 9, "patient": "Eva Ríos", "reason": "La hora…" }]
}
```

`rows` y `errors` traen como mucho 5 cada uno; los totales son `valid` y `rejected`. 400 con
el motivo en `message` si falta un dato obligatorio, si una columna está puesta en dos datos
o si el archivo no trae las columnas elegidas.

### Guardar y cargar

El mismo `POST /appointments/import` con el mismo archivo y el campo `format` (el JSON de
arriba **con** `name`). Carga y, si entró al menos una cita, guarda el formato. Con el mismo
nombre se actualiza el que había. Si el archivo es de un día que ya pasó responde el 409
`past-day` de siempre: se repite con `confirmPastDays` **y** `format`.

403 si `format` lo manda alguien que no es administrador.

### Textos de la ventana de instrucciones

`DATOS_OBLIGATORIOS` pide documento, consultorio y procedimiento: eso es solo de Salud Plus.
Lo que hace falta siempre es la fecha y hora, el nombre del paciente y el del médico. Y donde
dice que se exporte como XML, también sirve un Excel (`.xlsx`).

## 2. Resultado de la carga

El 201 trae lo de siempre y tres campos más. Los avisos ya vienen escritos en
`result.notices`; esto es para poner enlaces:

```json
{
  "format": { "name": "Kubapp", "source": "builtin" },
  "moved": 2,
  "toConfigure": [{ "id": "…", "name": "ANA MARIA RUIZ DIAZ" }]
}
```

- `toConfigure`: médicos sin consultorio. **No pueden llamar a nadie** hasta que se les
  asigne. Enlace a su ficha en Profesionales, donde también se les cambia el servicio (ya se
  puede aunque tengan citas de estos archivos: sus citas pasan al servicio nuevo).
- `moved`: citas que cambiaron de hora o de día en el archivo y se movieron, no se
  repitieron. Con Salud Plus siempre es 0.

## 3. Registro de llegada: buscar también por nombre

`app/operador/admisiones/AdmisionesClient.tsx`, `lib/contratos/llegada.ts`.

`POST /appointments/search` acepta `{ "document": "…" }` **o** `{ "name": "…" }`, uno de los
dos. Los pacientes de Kubapp no traen documento: solo se encuentran por el nombre.

- `name`: al menos 3 letras. Todas las palabras, en cualquier orden, sin importar tildes ni
  mayúsculas ("perez ana" encuentra a "Ana María Pérez").
- Responde lo mismo que hoy (`today`, `upcoming`), como mucho 20 en cada lista. Encuentra
  también a quien sí tiene documento.
- Puede haber dos personas con el mismo nombre: distínganlas por hora y médico.

Lo más simple es un solo campo: si lo escrito tiene números, `document`; si no, `name`. El
de hoy solo deja números (`inputMode="numeric"`, 20 caracteres, mínimo 4 dígitos) y sus
textos hablan solo del documento.

## 4. Citas sin documento

El documento del paciente puede venir `null`. No pinten la etiqueta si está vacío:

| Ruta | Campo | Dónde se ve vacío hoy |
| --- | --- | --- |
| `GET /appointments/schedule` y `/schedule/:professionalId` | `patientDocument` | `components/citas/AgendaCitasClient.tsx`: la tarjeta ("Doc.") y el detalle |
| `POST /appointments/search` | `patientDocument` | `AdmisionesClient.tsx`: "Documento" |
| `GET /history` | `patientDocument` | `app/admin/historial/TablasDelHistorial.tsx`: una línea en blanco |
| `GET /doctor/desk` | `document` | Nada que hacer: ya dice "Sin documento" |

Reportes manda "—" cuando no hay documento: nada que hacer. Agendar **a mano** lo sigue
pidiendo.

## 5. Ajustes: formatos guardados (solo administrador)

- `GET /appointment-import-formats` →
  `[{ "id", "name", "columns", "dateOrder", "nameOrder", "updatedAt" }]`
- `DELETE /appointment-import-formats/:id` → 204 (404 si no existe)

No se editan: se borra y se configura otra vez subiendo el archivo. Borrar un formato no
toca las citas ya cargadas.

## Rutas nuevas para `tests/datos/rutas-del-backend.json`

```
POST /api/appointments/import/preview
GET /api/appointment-import-formats
DELETE /api/appointment-import-formats/*
```

## Prueba final

Con datos inventados; el Excel real del cliente tiene pacientes y no hace falta. El de Kubapp
es un `.xlsx` con estos títulos en la primera fila, y fechas de hoy en adelante:

| Fecha Cita | Profesional | Hora | Nombre Beneficiario | Nombre Especialidad | CONSULTORIO |
| --- | --- | --- | --- | --- | --- |
| 13/01/2027 | RUIZ DIAZ ANA MARIA | 14:30* | PEREZ GOMEZ LAZARO | Cardiología | 1 |

1. Subirlo: entra completo, sin preguntar nada (el `*` de la hora no importa), y el aviso
   lista los médicos sin consultorio con su enlace. El paciente queda como "LAZARO PEREZ
   GOMEZ".
2. Subirlo otra vez: no crea ni mueve nada.
3. Un Excel con otros títulos (Día, Desde, Médico tratante, Nombres, Apellidos): ventana con
   la propuesta → vista previa → guardar y cargar. Subirlo de nuevo: entra solo. Con una
   cuenta de admisionista y otro formato nuevo: solo el mensaje.
4. Buscar a un paciente por nombre, registrar su llegada, llamarlo: el televisor muestra
   nombre e inicial del apellido.
5. Agenda e historial con una cita sin documento: ninguna etiqueta vacía.

## Purga de datos (SPEC-50): nada que cambiar

`GET` y `POST /appointments/purge` responden igual, pero `tickets` ya trae la cifra de verdad
(antes siempre 0) y la purga borra también el nombre en los turnos. `PurgaDatosModal.tsx` ya
lo muestra. Opcional: donde dice que se conserva la fecha, la hora… "de cada cita", puede
decir "de cada cita y cada turno".
