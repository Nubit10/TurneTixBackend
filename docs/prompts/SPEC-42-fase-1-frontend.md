# Prompt para el frontend — SPEC-42, fase 1: sin códigos ni números, siempre el nombre

> **Estado del backend:** la **fase 1** está implementada y verificada. Se prueba
> por el túnel (`docs/NGROK.md`; cabecera `ngrok-skip-browser-warning: 1`).
> La fase 2 (quitar los campos viejos) **espera tu confirmación**.
> Spec: `docs/specs/SPEC-42-sin-codigos-ni-numeros-de-turno.md`.
>
> Copia todo lo que sigue y entrégaselo al Claude del frontend.

---

El sistema deja de mostrar códigos (`C-001`, `CAJ-001`), números de turno
("Turno 12") y prefijos de servicio. A la persona se la llama por su **nombre**.
**Cambia** lo de SPEC-39 (nombre y número) y SPEC-28 (ventanilla).

Lo que **no** se toca: el PIN del médico (`JPG-482193`), la vinculación del
televisor (6 dígitos y QR) y el `code` de los errores (`stale_screen`,
`confirm_call`, `already_waiting`…).

**Nada de lo que tienes hoy se rompe.** Todos los campos viejos siguen saliendo.
Tu trabajo: usar los nuevos, dejar de usar los viejos y avisar.

Rutas con `Authorization: Bearer <token>` y prefijo `/api`. Muestra el
`message` de los errores tal cual. **No pongas el nombre del paciente en
una URL, en el `console.log` ni en la analítica.**

## 1. Qué cambió, ruta por ruta

### Servicios: `POST /services`, `PATCH /services/:id`

`prefix` ya es opcional. Quita el campo del formulario y de la lista.

```json
// POST /services
{ "name": "Caja", "queueMode": "SHARED" }
// 201
{ "id": "…", "name": "Caja", "prefix": "CAJ", "queueMode": "SHARED", "isActive": true }
```

El `prefix` que vuelve es interno: no lo muestres. En `PATCH`, no lo mandes.

### Entregar turno: `POST /walk-in-tickets`

El formulario pide **nombre y apellido**, igual que Admisiones.

```json
// Petición
{ "serviceId": "…", "firstName": "Ana María", "lastName": "Pérez" }

// 201
{
  "ticket": {
    "id": "…", "patientName": "Ana María Pérez", "status": "WAITING",
    "serviceId": "…", "officeId": null, "arrivedAt": "…", "waitingMinutes": 0,
    "timesCalled": 0, "firstCalledAt": null, "calledAt": null, "closedAt": null,
    "autoClosed": false,
    "code": "CAJ-003", "number": 3, "label": "Turno 3", "personName": "Ana María Pérez"
  },
  "receipt": {
    "ticketId": "…", "patientName": "Ana María Pérez", "service": "Caja",
    "professional": null, "professionalId": null, "officeId": null,
    "office": null, "officeNumber": null, "appointmentTime": null,
    "ticketStatus": "WAITING", "late": false, "ahead": 2,
    "code": "CAJ-003", "number": 3, "label": "Turno 3", "personName": "Ana María Pérez"
  }
}
```

- Nombre y apellido: de 2 a 40 letras cada uno. El servidor arregla las
  mayúsculas. Se mandan los dos o ninguno; con uno solo, 400. **En la fase 2
  serán obligatorios:** mándalos siempre desde ya.
- Si esa persona ya está hoy en la fila de ese servicio (esperando, llamada o
  en atención):

```json
// 409
{
  "statusCode": 409, "code": "already_waiting",
  "message": "Ana María Pérez ya está en la fila de Caja. ¿Registrarla otra vez?",
  "ticket": { "id": "…", "patientName": "Ana María Pérez", "status": "WAITING" }
}
```

Muestra el `message` con dos botones: **Cancelar** y **Registrar otra vez**, que
repite la petición con `"confirmDuplicate": true` → 201. (`ticket` trae todos los
campos del ejemplo anterior.)

### Turnos por servicio: `/counter`

`patientName: string | null` en:

| Ruta | Dónde |
| --- | --- |
| `GET /counter?serviceId=&officeId=` | cada `waiting[]` y `open` |
| `POST /counter/next` | `ticket` y `closed` |
| `POST /counter/tickets/:id/{repeat,attended,absent}` | `ticket` |
| 409 `stale_screen` de `next` | `openTicket` |

```json
// GET /counter (los campos nuevos)
{ "waiting": [{ "id": "…", "patientName": "Ana María Pérez" }], "open": null }
```

`null` = un turno sin nombre (entregado antes de este cambio): muestra
"Sin nombre", nunca el código.

### Cartelera: `GET /tickets/board`, `GET /screens/board`

Cada casilla (`slots[]`) trae `ticketId: string | null`:

```json
// Consultorio libre: ticketId null y patientName NO viene
{ "seat": "…", "officeName": "CONS 01", "place": "CONS 01", "ticketId": null, "code": null }

// Con alguien llamado: patientName viene SIEMPRE
{ "seat": "…", "officeName": "CONS 01", "place": "CONS 01", "ticketId": "8f2c…",
  "patientName": "Carlos Cita", "publicName": "Carlos C.", "timesCalled": 1,
  "calledAt": "…", "code": "CEX-001" }
```

- **¿Está ocupado?** `ticketId !== null` (antes `code !== null`).
- **¿Es otro llamado?** Compara `ticketId` **y** `timesCalled` (repetir el
  llamado sube el conteo, con el mismo `ticketId`).
- `patientName` ya no depende de la columna Paciente. En un turno viejo sin
  nombre viene `null`. `publicName` ("Carlos C.") sigue igual.
- `documentLast4`, `program` y `specialty`, como antes: solo si su columna está
  activa.
- Quita "Próximo turno" (`nextCode`, `nextNumber`).

### Comprobante: `GET /tickets/:id/receipt` y todo `receipt`

`patientName` viene también en los turnos de ventanilla. En el papel: nombre,
servicio, médico y consultorio si hay, y cuántos van antes. Sin código ni número.

### Cierres sin registrar: `GET /tickets/unrecorded-closes`

```json
{ "notices": [{ "ticketId": "…", "patientName": "Carlos Cita", "type": "attended",
  "queuedAt": "…", "professional": "Dra. Ruiz", "office": "CONS 01", "code": "CEX-001" }] }
```

### Logo sin sesión: `GET /brand/logo/:negocio`

Acepta también el `id` del negocio (`business.id`), con la misma respuesta (302 a
la imagen o 404). Cambia el código por el `id` donde la uses.

### Mensajes

Ninguno nombra ya un código ni un número. Si en algún sitio **buscas texto**
dentro de un `message`, cámbialo: usa el `code` del error. Ejemplos nuevos:

- "Ya llamaste a Ana María Pérez y sigue en atención. Cierra o repite ese llamado antes de llamar al siguiente."
- "La atención de Ana María Pérez ya se cerró como atendido; no se puede marcar como ausente."
- "Todavía no has llamado a Carlos Cita."
- "Ventanilla 1 lo está usando Laura Gil en este momento y atiende a Ana María Pérez."

## 2. Los campos

**Nuevos:** `ticketId` (cartelera y canal), `patientName` (ventanilla,
comprobante, cierres sin registrar y siempre en la cartelera),
`confirmDuplicate` (petición).

**Quitados en esta fase:** ninguno.

**Se quitarán en la fase 2: deja de leerlos y de mostrarlos ya.**

| Campo | Dónde | En su lugar |
| --- | --- | --- |
| `prefix` | servicios, `/walk-in-tickets/services`, `/counter`, `/counter/options` | nada |
| `code` del turno | ventanilla, admisiones, consultorio, llegada, comprobante, cierres, reportes, cartelera, canal | `patientName`; para identificar, `id` / `ticketId` |
| `ticketCode` | citas, historial | nada |
| `nextCode`, `nextNumber` | cartelera y canal | nada |
| `number`, `label` | todo lo de SPEC-39 | `patientName` |
| filtro `code` | `GET /reports/tickets` | los demás filtros |
| columna `code` | `/settings/board` | columna `patient` |
| piezas `code` y `number` | `/settings/voice` | pieza `patient` |
| `code` (y el código dentro de `attempts[].key`) | `/blocked-devices` y `/history` | `device`, `network`, `location`, `identification` |
| `businessCode`, `business.code` | entradas viejas; no antes del 2026-12-28 | PIN `AAA-999999`, vinculación de 6 dígitos y `business.id` |

En **Ajustes → Cartelera** y **Ajustes → Voz**, deja de ofrecer `code` y
`number`, pero si vienen guardados no los borres tú: los migra la fase 2.

## 3. Errores

| HTTP | `code` | Cuándo | `message` |
| --- | --- | --- | --- |
| 409 | `already_waiting` | **Nuevo** en `POST /walk-in-tickets` | "… ya está en la fila de Caja. ¿Registrarla otra vez?" |
| 400 | — | **Nuevo** en `POST /walk-in-tickets` | El de Admisiones, según el campo |
| 409 | `stale_screen`, `confirm_call` | Iguales | `stale_screen` ahora dice el nombre |

## 4. Canal en vivo

Solo cambia `ticket.called` (`/realtime/stream`, `/doctor/stream`,
`/screens/stream`): su `slot` trae `ticketId` y `patientName` siempre.

```json
{ "type": "ticket.called", "repeated": false,
  "slot": { "seat": "…", "place": "Ventanilla 1", "ticketId": "8f2c…",
            "patientName": "Ana María Pérez", "publicName": "Ana P.",
            "timesCalled": 1, "calledAt": "…", "code": "CAJ-003" },
  "voice": { "id": "…", "text": "Ana María, turno 3, Ventanilla 1.", "volume": 1 } }
```

El texto de la voz **aún puede decir "turno 3"** si el negocio tiene la pieza
`number`, y en Admisiones siempre: se quita en la fase 2. No lo recortes tú.

## 5. Cómo probarlo

1. Crea un servicio sin prefijo: se guarda, y no se ve ningún prefijo.
2. Entrega un turno a Ana Pérez en Caja: el comprobante dice su nombre.
3. Entrégalo otra vez: aparece el aviso; **Registrar otra vez** lo crea.
4. En Turnos por servicio, llama: su nombre sale en la pantalla, en el televisor
   y en la voz.
5. Cierra: la casilla queda libre (`ticketId: null`).
6. Apaga la columna Paciente en Ajustes → Cartelera y llama desde un
   consultorio: el televisor sigue mostrando a quién se llama.
7. Repite un llamado: el televisor vuelve a anunciarlo.
8. Recorre todas las pantallas, el comprobante impreso y los reportes
   exportados: en ninguno aparece `C-001`, "Turno 12" ni un prefijo.
9. El médico entra con su PIN y un televisor se vincula, como siempre.

**Cuando esté publicado, confírmalo así:** "El frontend ya no lee `code`,
`nextCode`, `ticketCode`, `prefix`, `number`, `label` ni `nextNumber`, y manda
siempre nombre y apellido". Dinos también si alguna pantalla usa todavía
`/brand/logo/{codigo}`. Con eso empieza la fase 2.

## 6. Lo que se decidió distinto al documento, y por qué

1. **También se van los números** (`number`, `label`, `nextNumber`, pieza de voz
   `number`). El documento no los lista, pero la decisión dice "ni números de
   turno". En esta fase siguen saliendo, como lo demás.
2. **El `prefix` nunca llega vacío.** Sin prefijo escrito, el sistema pone uno
   interno, para no romper el frontend actual. Si alguien escribe uno que era
   interno, se lo queda.
3. **"Ya está esperando" incluye a quien están atendiendo**, como en Admisiones.
4. **`patientName` no viene en una casilla libre** (la clave falta, no es
   `null`), como era antes.
5. **Las integraciones externas no reciben `already_waiting`:** ya evitan los
   duplicados con `Idempotency-Key`, y un error nuevo rompería a quien ya integra.
6. **Turnos sin nombre:** los mensajes dicen "este paciente".
