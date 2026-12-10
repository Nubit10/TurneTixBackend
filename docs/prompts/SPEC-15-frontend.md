# Prompt para el frontend — SPEC-15: pantalla del consultorio

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Implementa la **pantalla del consultorio del médico** contra el backend de
DigiTurno. Viene después de la entrada con PIN (SPEC-14), que ya está hecha:
el médico entra con el código del negocio y su PIN y recibe un `token`.

**URL base de la API:** `https://15a2-2803-b2a0-82-8c76-c035-8c28-e495-ccbb.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en todas las peticiones la
cabecera `ngrok-skip-browser-warning: 1`.

Todas las rutas de abajo usan el token del médico: `Authorization: Bearer <token>`.
El JWT del personal no sirve aquí (401). Cualquier **401** → volver a la
pantalla del PIN. Errores con el formato de Nest: `{ statusCode, message, error }`;
muestra siempre `message` (puede venir como arreglo en los 400 de validación:
muestra el primero).

## 1. Leer la pantalla

`GET /doctor/desk` (opcional `?date=AAAA-MM-DD` para mirar la agenda de otro día).
Reléela cada 5 segundos (todavía no hay tiempo real) y después de cada acción.

```json
{
  "professional": { "id": "uuid", "name": "ANA GÓMEZ" },
  "office": { "id": "uuid", "name": "CONS 03", "number": 3, "isActive": true },
  "service": { "id": "uuid", "name": "Consulta externa" },
  "outOfUse": null,
  "date": "2026-12-09",
  "currentTicket": null,
  "queue": [ticket],
  "agenda": [
    { "appointmentId": "uuid", "patientName": "JUAN PÉREZ", "document": "1067…",
      "appointmentTime": "07:10", "group": "WAITING", "ticket": ticket,
      "queuePosition": 2, "recoverable": false, "recallEndedAt": null }
  ]
}
```

`ticket`:

```json
{ "id": "uuid", "code": "C-007", "status": "CALLED", "patientName": "JUAN PÉREZ",
  "appointmentId": "uuid", "appointmentTime": "07:10", "arrivedAt": "ISO", "late": false,
  "timesCalled": 1, "firstCalledAt": "ISO", "calledAt": "ISO", "servedAt": null,
  "closedAt": null, "autoClosed": false, "closedByEndOfDay": false, "officeId": "uuid" }
```

- Arriba: médico, consultorio y servicio. Si `outOfUse` trae texto, muéstralo
  como aviso fijo y **apaga** los botones de llamar, repetir y volver a llamar.
- **Paciente en atención** = `currentTicket` (siempre el de hoy, aunque se mire
  otro día). Tarjeta grande con código, nombre, hora de la cita, "Llegó tarde"
  si `late`, y cuántas veces se llamó. Botones: **Repetir**, **Atendido**,
  **No se presentó**.
- **Fila** = `queue`, ya en orden de atención (no la reordenes).
- **Agenda** = `agenda`, ya ordenada por grupo: `IN_SERVICE` (en atención),
  `WAITING` (en espera; `queuePosition` 1 = el próximo), `NO_ANSWER` (no
  respondió: ausentes y "sin confirmar"), `ATTENDED`, `NOT_ARRIVED` (no ha
  llegado, `ticket: null`).
- "Sin confirmar" = `ticket.status === 'ATTENDED' && ticket.autoClosed`.
  Rótulo: "Sin confirmar" (o "Cerrado al terminar la jornada" si
  `closedByEndOfDay`).

## 2. Acciones

Todas son `POST` y responden **200** con `{ ticket, alreadyApplied }` (salvo
`next`, que responde `{ ticket }`). `alreadyApplied: true` = ya estaba hecho
(doble clic o respuesta perdida): trátalo como éxito, sin aviso de error.

**Toda llamada que lleve `openTicketId` debe mandarlo SIEMPRE**:
`openTicketId: currentTicket?.id ?? null` (el que ve la pantalla). Si falta →
400 "Esta pantalla está desactualizada…".

| Botón | Ruta | Cuerpo |
| --- | --- | --- |
| Llamar siguiente | `/doctor/tickets/next` | `{ openTicketId, confirmedFor? }` |
| Tocar un paciente en espera → "Llamar" | `/doctor/tickets/:id/call` | `{ openTicketId, confirmedFor? }` |
| Repetir | `/doctor/tickets/:id/repeat` | `{ timesCalledSeen: ticket.timesCalled }` |
| Atendido | `/doctor/tickets/:id/attended` | — |
| No se presentó | `/doctor/tickets/:id/absent` | — |
| "Sí vino" / "No vino" (en un sin confirmar) | `/doctor/tickets/:id/confirm-close` | `{ result: 'ATTENDED' \| 'ABSENT' }` |
| Volver a llamar | `/doctor/tickets/:id/recall` | `{ openTicketId }` |

Panel al tocar una fila de la agenda (como el monolito):

- En espera → "Llamar".
- Sin confirmar → pregunta "¿El paciente entró a la consulta?" con "Sí vino",
  "No vino" y, si `recoverable`, "Volver a llamar".
- Ausente → "¿Quieres volverlo a llamar?" si `recoverable`.
- Atendido a mano → "Ya lo atendiste. ¿Quieres volver a llamarlo?" si `recoverable`.
- Si `recallEndedAt` trae hora: "El plazo para volver a llamar terminó a las HH:MM."
- "Volver a llamar" solo se muestra con `recoverable: true`.

Llamar al siguiente (o a otro) **cierra solo** al paciente que estaba en
atención: queda "Sin confirmar" y el médico puede corregirlo después.

## 3. Respuestas especiales

- **409 `code: 'confirm_call'`** (antes de la hora de la cita, o paciente que
  llegó tarde con otros a tiempo esperando):

  ```json
  { "statusCode": 409, "code": "confirm_call", "message": "Aún no es la hora…",
    "confirmation": { "ticketId": "uuid", "code": "C-009", "patientName": "…",
      "appointmentTime": "10:40", "beforeTime": true, "appointmentsBefore": 2,
      "late": false, "onTimeAhead": 0 } }
  ```

  Diálogo con `message` y los datos ("Hay N citas antes que todavía no
  llegan" si `appointmentsBefore` > 0). Si acepta, repite la MISMA petición
  con `confirmedFor: confirmation.ticketId`.
- **409 `code: 'stale_screen'`**: la pantalla no estaba al día; trae
  `openTicket` (el paciente que de verdad está en atención). Muestra `message`
  y recarga `desk`. No reintentes solo.
- **404** en `next`: "No hay pacientes en espera." (mensaje informativo).
- Otros **400/409**: muestra `message` y recarga `desk`.
- **503**: "El sistema está ocupado. Vuelve a intentarlo." → reintento manual.

## 4. Prueba final

Con un negocio que tenga citas de hoy y llegadas registradas (admisiones):

1. Entrar con PIN → `desk` muestra la fila en orden.
2. Llamar siguiente → aparece en atención; Repetir sube el contador.
3. Llamar siguiente otra vez → el anterior pasa a "Sin confirmar"; "No vino"
   lo deja ausente.
4. Volver a llamar al ausente → vuelve a estar en atención.
5. Tocar a un paciente cuya cita aún no llega → sale el diálogo; aceptar lo llama.
6. Abrir la pantalla en dos pestañas, llamar en una y luego en la otra → la
   segunda recibe `stale_screen` y se recarga.
7. Atendido → la cita queda atendida y sale de la fila.
