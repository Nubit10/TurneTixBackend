# Prompt para el frontend — SPEC-42, fase 2: se quitan los códigos

> **Estado del backend:** la fase 2 está implementada y verificada **aparte**, con
> una copia de la base. El túnel **sigue en la fase 1** hasta que el frontend
> confirme que probó contra él: ese es el paso 1 de abajo.
> Spec: `docs/specs/SPEC-42-sin-codigos-ni-numeros-de-turno.md`.
>
> Copia todo lo que sigue y entrégaselo al Claude del frontend.

---

Recibimos tu confirmación de la fase 1. El backend ya tiene lista la fase 2, que
quita los campos viejos. Si de verdad no lees ninguno, solo te toca el punto 2
(la agenda por `POST`).

Rutas con prefijo `/api` y `Authorization: Bearer <token>`. En el túnel, además,
`ngrok-skip-browser-warning: 1`. No pongas el nombre del paciente en una URL, en
el `console.log` ni en la analítica.

## 1. Tu pregunta: la búsqueda de la agenda pasa a `POST`

Sí. Hay dos rutas nuevas, con los mismos campos en el cuerpo y **la misma
respuesta** que el `GET`:

```json
// POST /appointments/schedule/search          (200)
{ "date": "2026-12-22", "shift": "MORNING", "q": "carlos", "serviceId": "…", "limit": 10 }

// POST /appointments/schedule/:professionalId/search          (200)
{ "date": "2026-12-22", "shift": "MORNING", "q": "carlos", "limit": 10, "offset": 10 }
// →
{ "professionalId": "…", "offset": 10, "limit": 10, "total": 23, "items": [ … ] }
```

Solo `date` es obligatorio, igual que hoy. `limit` y `offset` van como números.
Los dos `GET` siguen funcionando: avisa cuando dejes de usarlos y se quitan.
**Estas rutas llegan con la fase 2; en el túnel de hoy todavía dan 404.**

## 2. Qué cambia, ruta por ruta

### Servicios: `POST /services`, `PATCH /services/:id`

```json
// POST /services
{ "name": "Caja", "queueMode": "SHARED" }
// 201
{ "id": "…", "name": "Caja", "queueMode": "SHARED", "isActive": true }
```

Mandar `prefix` (también `null` o `""`) → **400**.

### Entregar turno: `POST /walk-in-tickets`

`firstName` y `lastName` son **obligatorios**.

```json
// Petición
{ "serviceId": "…", "firstName": "Ana María", "lastName": "Pérez" }
// 201
{
  "ticket": {
    "id": "7fc1…", "personName": "Ana María Pérez", "patientName": "Ana María Pérez",
    "status": "WAITING", "serviceId": "…", "officeId": null, "arrivedAt": "…",
    "waitingMinutes": 0, "timesCalled": 0, "firstCalledAt": null, "calledAt": null,
    "closedAt": null, "autoClosed": false
  },
  "receipt": {
    "ticketId": "7fc1…", "personName": "Ana María Pérez", "patientName": "Ana María Pérez",
    "service": "Caja", "professional": null, "professionalId": null,
    "officeId": null, "office": null, "officeNumber": null,
    "appointmentTime": null, "ticketStatus": "WAITING", "late": false, "ahead": 0
  }
}
```

El 409 `already_waiting` y `confirmDuplicate: true`, igual que en la fase 1.

### Ventanilla, consultorio y admisiones

`GET /counter`, `/counter/options`, `/walk-in-tickets/services`, `/doctor/desk`,
`/admissions/*` y sus acciones: lo mismo, sin los campos de la tabla del punto 3.
La confirmación del consultorio queda así:

```json
// 409 confirm_call
{
  "statusCode": 409, "code": "confirm_call",
  "message": "Aún no es la hora de la cita de este paciente. Confirma si quieres llamarlo igual.",
  "confirmation": {
    "ticketId": "0efe…", "patientName": "Carlos Cita", "appointmentTime": "08:20",
    "beforeTime": true, "appointmentsBefore": 0, "late": false, "onTimeAhead": 0
  }
}
```

### Cartelera: `GET /screens/board`, `GET /tickets/board`

```json
{
  "officeId": "…", "officeName": "CONS 01", "officeNumber": 1, "place": "CONS 01",
  "seat": "…", "serviceId": "…", "serviceName": "Consulta externa",
  "professionalId": "…", "professionalName": "Dra. Ruiz",
  "ticketId": "0efe…", "patientName": "Carlos Cita", "publicName": "Carlos C.",
  "calledAt": "…", "timesCalled": 1, "voiceId": "l4f5…"
}
```

`ticketId` y `patientName` **se quedan**, como pediste: `ticketId: null` es
consultorio libre, y `patientName` viene siempre que haya alguien llamado (`null`
solo en un turno viejo sin nombre). Ya no hay "próximo".

### Ajustes de la cartelera y de la voz

- `GET /settings/board`: `code` ya no existe. Quien la tenía guardada la recibe
  quitada y con **Paciente** encendida. Si ya había otras cinco columnas activas,
  Paciente no se enciende (el máximo es cinco).
- `GET /settings/voice`: sin las piezas `code` y `number`; en su lugar, `patient`.
  De fábrica: `["patient", "office"]` → "Ana Pérez, consultorio número 3."
- El cambio se hace al leer: no hace falta avisar a nadie.
- **`PUT` con `code` o `number` → 400.** Quita el código que los devolvía tal
  cual y carga los ajustes de nuevo antes de guardar.

### Reportes, historial, cierres y equipos bloqueados

- `GET /reports/tickets`: el filtro `code` → 400. Las filas llevan `ticketId` y `patient`.
- `GET /history`: sin `ticketCode` ni `ticketNumber`.
- `GET /tickets/unrecorded-closes`: `ticketId`, `patientName`, `type`, `queuedAt`,
  `professional`, `office`.
- `GET /blocked-devices` y `/history`: sin `code`. `attempts[].key` sigue
  sirviendo de clave de la fila, pero ahora es un id al azar. Bloquear y
  desbloquear, igual.

### Integraciones (`/v1/integration`), si muestras su documentación

Sin `code` ni `number` en los turnos ni en los eventos, `prefix` → 400, y
`firstName` y `lastName` obligatorios al sacar turno. El nombre del paciente sigue
sin salir. `/spec` y `/openapi.json` ya lo dicen.

## 3. Campos

| | |
| --- | --- |
| **Nuevos** | Ninguno. Dos rutas: `POST /appointments/schedule/search` y `/schedule/:professionalId/search` |
| **Quitados del turno** | `code`, `number`, `label`, `nextCode`, `nextNumber`, `ticketCode`, `ticketNumber` |
| **Quitados del servicio** | `prefix` |
| **Quitados de equipos bloqueados** | `code` |
| **Por quitar, después del 28-dic-2026** | `businessCode` al entrar, `business.code`, `GET /brand/logo/{código}` (la ruta seguirá con el `id`) |
| **No se tocan** | `number` de consultorios y ventanillas, `label` de la agenda, de `/office-assignments` y de los roles, `code` de la vinculación del televisor y `code` de los errores |

## 4. Errores nuevos

Ninguno trae un `code` nuevo. `message` puede ser un texto o una lista.

| HTTP | Cuándo | `message` |
| --- | --- | --- |
| 400 | `POST /walk-in-tickets` sin nombre o apellido | `Escribe el nombre.` / `Escribe el apellido.` |
| 400 | `prefix` en un servicio, `code` en Reportes | `property prefix should not exist` / `property code should not exist` |
| 400 | Columna `code` en la cartelera | `Esa columna no existe.` |
| 400 | Pieza `code` o `number` en la voz | `Ese dato no se puede decir en la voz.` |

## 5. Eventos del canal

- `ticket.called`: `slot` igual que la casilla de arriba, sin `code`, `number`,
  `label`, `nextCode` ni `nextNumber`. Repetir = mismo `ticketId` y `timesCalled` + 1.
  `voice.text`: "Ana María, Ventanilla 1."; sin nombre, "Siguiente paciente, Ventanilla 1."
- `board.changed` sigue: vuelve a pedir la foto.
- Los demás no cambian.

## 6. Pasos para probar

**Paso 1, ahora, contra el túnel (fase 1).** Es lo que falta para pasar a la fase 2:

1. Crea un servicio sin prefijo y edítalo.
2. Entrega un turno a "Ana Pérez" y otra vez a "Ana Perez": sale el aviso y
   "Registrar otra vez" funciona.
3. Con un televisor vinculado y la columna Paciente **apagada**: llama, repite y
   cierra desde ventanilla y desde el consultorio. El televisor muestra y dice el
   nombre, y queda libre al cerrar.
4. Abre Ajustes de cartelera y de voz, guarda y vuelve a abrir.
5. Mira Reportes, Historial, Citas y Equipos bloqueados.
6. **Avísale al dueño que salió bien.** Entonces el túnel pasa a la fase 2.

**Paso 2, cuando te digan que el túnel está en la fase 2.** Repite lo anterior y:

7. Cambia la búsqueda de la agenda a los `POST` y revisa que el nombre no salga en
   ninguna URL.
8. En un negocio que tenía la columna y la pieza del código, revisa que ahora
   salga el paciente.

## 7. Lo que se decidió distinto, y por qué

- **Se quitó también el número** (`number`, `label`, `nextNumber`), no solo el
  código: el dueño pidió llamar siempre por el nombre.
- **Los ajustes se corrigen al leerlos**, no con un script: ningún negocio
  queda a medias y no hay que avisar.
- **Paciente no se enciende si ya hay cinco columnas activas**: se pasaría del
  máximo. El nombre llega igual en `patientName`.
- **`GET /brand/logo/{código}` no se quita todavía**, aunque nadie la use: el
  código del negocio se quita completo después del 28 de diciembre.
- **Los `GET` de la agenda se quedan** hasta que cambies, para no romper lo que
  tienes publicado.
