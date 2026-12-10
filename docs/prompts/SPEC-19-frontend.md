# Prompt para el frontend — SPEC-19: la cartelera de la sala

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Conecta la **cartelera de la sala** al backend de DigiTurno: la foto del día
(qué consultorios se ven, a quién llamó cada uno y quién sigue) y la pantalla
de Ajustes > Cartelera (columnas, abreviaturas y fondo). Los televisores
vinculados con PIN llegan después (SPEC-20) y usarán esta misma foto.

**URL base de la API:** `https://fc79-2803-b2a0-82-8c76-78a6-14a9-535e-8b03.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en todas las peticiones `ngrok-skip-browser-warning: 1` y
`Authorization: Bearer <jwt del personal>`.

## 1. La foto: `GET /tickets/board`

Quién: una cuenta con alguna de las secciones `tickets`, `display`,
`open-screen` o `arrivals`. Si no, **403**; sin token, **401**.

```json
{
  "slots": [
    {
      "officeId": "…", "officeName": "CONS 01", "officeNumber": 1,
      "seat": "<officeId>:<professionalId>",
      "serviceId": "…", "serviceName": "C. EXT.",
      "professionalId": "…", "professionalName": "ANA PÉREZ",
      "code": "C-004", "calledAt": "2026-12-09T15:02:11.000Z", "timesCalled": 1,
      "nextCode": "C-007",
      "patientName": "MARÍA GÓMEZ",
      "documentLast4": "4321",
      "program": "PYM",
      "specialty": "Pediatría"
    },
    {
      "officeId": "…", "officeName": "CONS 02", "officeNumber": 2,
      "seat": "<officeId>",
      "serviceId": "…", "serviceName": "Consulta externa",
      "professionalId": "…", "professionalName": "LUIS DÍAZ",
      "code": null, "calledAt": null, "timesCalled": 0, "nextCode": "C-002"
    }
  ],
  "settings": {
    "columns": [{ "field": "patient", "title": "Paciente", "active": true }, "…"],
    "background": "",
    "soundEnabled": true, "volume": 0.8, "footerMessage": "…"
  },
  "now": "2026-12-09T15:02:12.345Z"
}
```

- **Una casilla por puesto** (`seat`). Un consultorio con dos médicos que
  llamaron tiene **dos** casillas seguidas, en el orden en que llamaron.
  Úsalo como `key` de la fila.
- `code: null` = **consultorio libre**: rotulado con el médico de la jornada
  que corre (o sin médico, `professionalId: null`). Píntalo como libre.
- `nextCode`: el que sigue en la fila de ese médico. Es una **previsión**,
  no una promesa: muéstralo como "Sigue: C-007" y nada más.
- `serviceName` ya viene **abreviado** y, si la columna Servicio lo pide,
  cambiado por el programa o la especialidad del médico. No lo recalcules.
- `patientName`, `documentLast4`, `program`, `specialty`: **la clave solo
  viene si una columna activa la pide**. Si no viene, no la busques en otro
  lado. El documento son siempre **4 dígitos**, nunca el documento entero.
- `settings.columns`: **solo las activas, en orden**. Pinta una columna por
  cada una, con su `title`, leyendo de la casilla:

  | `field` | Valor en la casilla |
  | --- | --- |
  | `patient` | `patientName` |
  | `document` | `documentLast4` |
  | `service` | `serviceName` (con el icono del servicio si quieres) |
  | `office` | `officeNumber` (o `officeName` si es `null`); si `serviceIcon: true`, el icono del servicio al lado |
  | `professional` | `professionalName` |
  | `code` | `code` |
  | `calledAt` | `calledAt` en hora local |
  | `program` | `program` |
  | `specialty` | `specialty` |

- `settings.background`: `''` = el fondo de fábrica del frontend, `'none'` =
  fondo liso, o una URL `https` de una imagen.
- `now`: la hora del **servidor**. Para decidir qué llamado es "reciente"
  (resaltarlo, sonar), compara `calledAt` con `now`, no con el reloj del
  equipo.
- El servidor guarda la foto 1,5 s por negocio: pedirla seguido no cuesta.

### Cuándo pedirla

Con el canal en vivo de SPEC-18 (`GET /realtime/stream`), que ya tienes:

| Aviso | Qué hacer |
| --- | --- |
| `channel.ready` con `upToDate: false` | Pide la foto |
| `ticket.called` | Pinta `slot` directamente (tiene la misma forma que una casilla, con `code` siempre presente) **reemplazando la casilla con el mismo `seat`**; si ese `seat` no estaba, pide la foto. Si `repeated: true`, es el mismo turno llamado otra vez: resáltalo igual |
| `office.freed`, `queue.changed`, `board.changed`, `day.changed` | Pide la foto |
| `settings.changed` | Pide la foto (pueden haber cambiado las columnas o el fondo) |

**Cambio respecto a SPEC-18:** `ticket.called.slot` ahora puede traer
`patientName`, `documentLast4`, `program` y `specialty`, con la misma regla:
solo si una columna activa los pide.

Pantallas que usan la foto: "Turnos en curso", la vista de la sala y "Abrir
pantalla".

## 2. Ajustes > Cartelera: `GET` y `PUT /settings/board`

Solo con la sección `settings` (si no, 403).

`GET /settings/board`:

```json
{
  "columns": [
    { "field": "patient", "title": "Paciente", "active": true },
    { "field": "service", "title": "Servicio", "active": true, "show": "program",
      "showByOffice": { "<officeId>": "service" } },
    { "field": "office", "title": "N.º", "active": true, "serviceIcon": true }
  ],
  "abbreviations": [{ "name": "CONSULTA EXTERNA", "short": "C. EXT." }],
  "background": "",
  "version": 7,
  "fields": [
    { "field": "patient", "title": "Paciente", "description": "…", "personal": true },
    "… uno por cada uno de los 9 campos"
  ]
}
```

- `columns` trae **todas** las guardadas (activas e inactivas), en orden.
  Para ofrecer las que faltan, usa `fields` (título de partida y
  descripción).
- `fields[].personal: true` (`patient`, `document`): **avisa en pantalla** que
  esa columna saca a la sala datos del paciente.
- `show` (solo en la columna `service`): `program`, `specialty` o
  `programOrSpecialty`; sin `show`, el servicio. `showByOffice` lo cambia
  para un consultorio (`service`, `program`, `specialty`,
  `programOrSpecialty`).
- `serviceIcon` (solo en la columna `office`).

`PUT /settings/board` manda **todo junto** con la `version` que viste:

```json
{ "columns": [ … ], "abbreviations": [ … ], "background": "", "version": 7 }
```

Responde lo mismo que el GET, con la versión nueva. Reglas (400 con el
mensaje en español, muéstralo tal cual):

- Cada campo una vez; título de 1 a 24 letras; **como mucho 5 activas** y al
  menos una.
- `serviceIcon` solo en `office`; `show`/`showByOffice` solo en `service`;
  `showByOffice` solo con consultorios del negocio (hasta 60).
- Abreviaturas: hasta 80, el nombre no se repite (se compara sin tildes ni
  mayúsculas), abreviatura de 1 a 16 letras. Se aplica al nombre del
  servicio.
- Fondo: `''`, `'none'` o una URL `https://…` de hasta 500 caracteres.
- **409**: otro administrador guardó antes. Muestra el mensaje, recarga con
  el GET y deja que repita su cambio.

Al guardar, el canal avisa `settings.changed` a todas las pantallas.

## Prueba final (por el túnel)

1. Entra como `admin`, abre "Turnos en curso": se ven los consultorios con
   citas de hoy (sin agenda cargada, los que tienen médico).
2. Un médico llama desde su consultorio: la casilla aparece sola (sin
   recargar) con código, médico, nombre del paciente y "Sigue".
3. Ajustes > Cartelera: desactiva Paciente y activa Documento, guarda. La
   cartelera cambia sola; el siguiente llamado muestra 4 dígitos y **no** el
   nombre (revisa en la pestaña Red que `patientName` no viaja).
4. Pon 6 columnas activas → mensaje de error; guarda desde dos pestañas a la
   vez → la segunda ve el aviso de 409.
5. Añade una abreviatura del servicio: la columna Servicio la muestra.
