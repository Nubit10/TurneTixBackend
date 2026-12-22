# Prompt para el frontend — SPEC-28: Ventanilla

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Añade dos pantallas al grupo del menú **"Atención"** para los servicios que
atienden **por orden de llegada** (caja, facturación, SIAU…: los servicios con
`queueMode: "SHARED"` en Servicios):

- **Entregar turno** (sección `walk-in`): el mostrador entrega un turno sin
  cita y lo imprime.
- **Ventanilla** (sección `counter`): el funcionario de una ventanilla ve su
  fila y llama, repite y cierra.

Muestra cada opción solo si el usuario la tiene en `sections` (el
administrador las tiene siempre; a un operador hay que marcárselas en
Usuarios: son dos casillas nuevas, "Entregar turno" y "Ventanilla", que ya
vienen en el catálogo de secciones).

**URL base de la API:** la del túnel de ngrok de siempre (cambia si se
reinicia). Manda en **todas** las peticiones la cabecera
`ngrok-skip-browser-warning: 1` y el `Authorization: Bearer` del personal.
Los errores traen `message` en español: muéstralo tal cual.

## 1. Entregar turno (`walk-in`)

`GET /walk-in-tickets/services` →

```json
[{ "id": "uuid", "name": "Caja", "prefix": "CAJ", "waiting": 3 }]
```

Un botón grande por servicio con cuántos esperan. Si la lista viene vacía:
"No hay servicios de ventanilla. Créalos en Servicios con modo de fila
'Ventanilla'".

Al tocar: `POST /walk-in-tickets { "serviceId": "uuid" }` → `201`

```json
{
  "ticket": { "id": "uuid", "code": "CAJ-004", "status": "WAITING", "serviceId": "uuid",
              "officeId": null, "arrivedAt": "ISO", "waitingMinutes": 0, "timesCalled": 0,
              "firstCalledAt": null, "calledAt": null, "closedAt": null, "autoClosed": false },
  "receipt": { "code": "CAJ-004", "service": "Caja", "professional": null, "office": null,
               "officeNumber": null, "appointmentTime": null, "patientName": null,
               "ticketStatus": "WAITING", "ahead": 3, "...": "igual que el de la llegada" }
}
```

Imprime el comprobante con el **mismo componente** que la llegada (SPEC-13):
sin médico ni hora de cita; "Tienes N personas antes" con `ahead`. Para
reimprimir: `GET /tickets/:id/receipt` (ya acepta la sección `walk-in`).

Evita el doble toque: deshabilita el botón hasta que llegue la respuesta
(cada `POST` crea un turno nuevo).

Errores: `400` servicio por cita ("Este servicio atiende por cita…") o
desactivado, `404` servicio inexistente, `403` sin la sección.

## 2. Ventanilla (`counter`)

### Elegir dónde atiende

`GET /counter/options` →

```json
[{ "id": "uuid", "name": "Caja", "prefix": "CAJ", "waiting": 3,
   "offices": [{ "id": "uuid", "name": "Ventanilla 1", "number": 1, "generic": false }] }]
```

El funcionario elige servicio y ventanilla (las `offices` de ese servicio, ya
filtradas: las suyas y las genéricas). **Guárdalo en `localStorage`** del
equipo y ofrécelo al volver; un botón "Cambiar ventanilla".

### La pantalla

`GET /counter?serviceId=uuid&officeId=uuid` →

```json
{
  "service": { "id": "uuid", "name": "Caja", "prefix": "CAJ" },
  "office": { "id": "uuid", "name": "Ventanilla 1", "number": 1 },
  "waiting": [{ "id": "uuid", "code": "CAJ-002", "arrivedAt": "ISO", "waitingMinutes": 7 }],
  "open": null
}
```

- `waiting`: la fila de hoy en orden de entrega (sin nombres: los turnos de
  ventanilla son anónimos).
- `open`: el turno que **este** funcionario tiene abierto en esa ventanilla
  (o `null`). Es lo que se muestra grande ("Atendiendo: CAJ-001").

**En vivo:** escucha `/realtime/stream` (el canal del personal, SPEC-18).
Recarga `GET /counter` con `queue.changed` cuyo `serviceId` sea el tuyo y
`professionalId` sea `null`, con `ticket.called`, `office.freed` y
`day.changed`. Al reconectar, recarga.

### Botones

Manda **siempre** `openTicketId`: el id de `open` que estás viendo, o `null`.

| Botón | Petición | Respuesta |
| --- | --- | --- |
| Llamar siguiente | `POST /counter/next { serviceId, officeId, openTicketId }` | `{ ticket, closed }` — `closed` es el que tenías abierto, cerrado como atendido (o `null`) |
| Repetir | `POST /counter/tickets/:id/repeat { timesCalledSeen }` | `{ ticket, alreadyApplied }` |
| Atendido | `POST /counter/tickets/:id/attended` | `{ ticket, alreadyApplied }` |
| No se presentó | `POST /counter/tickets/:id/absent` | `{ ticket, alreadyApplied }` |

- `timesCalledSeen` = el `timesCalled` que muestra la pantalla: si el
  servidor ya va por otro, la repetición ya se hizo (`alreadyApplied: true`) y
  no se anuncia dos veces.
- "Llamar siguiente" cierra al que tenías como **atendido** sin preguntar.
  Si no vino, primero "No se presentó". Si te equivocaste, "No se presentó"
  sobre ese turno corrige el cierre automático.
- Deshabilita los botones mientras hay una petición en vuelo.

Errores:

- `404` "No hay pacientes en espera." al llamar: muéstralo suave, no como fallo.
- `409` con `code: "stale_screen"`: tu pantalla no estaba al día (también pasa
  con un doble toque). Trae `openTicket`: ponlo como `open` y recarga
  `GET /counter`.
- `409` "Ventanilla 1 lo está usando Ana en este momento (turno CAJ-003).":
  otra persona tiene un paciente en esa ventanilla. Ofrece cambiar de ventanilla.
- `409` al repetir o cerrar un turno ya cerrado.
- `403` "Ese turno no lo llamaste tú…": el turno es de otro funcionario.
- `400` ventanilla de otro servicio, servicio por cita o desactivado, o sin
  `openTicketId` (pantalla vieja: recarga).

## 3. Cartelera y voz

Nada que hacer: el llamado de una ventanilla sale en la cartelera como una
casilla más (la de esa ventanilla, `professionalName: null`, `seat` = id de la
ventanilla) y con voz. Para que la voz diga "ventanilla" en vez de
"consultorio", en **Ajustes → Voz** se pone una frase por servicio (SPEC-22),
p. ej. `ventanilla número {number}` para Caja.

## Prueba final

1. En Servicios crea "Caja" (modo Ventanilla) y en Consultorios "Ventanilla 1"
   y "Ventanilla 2" de Caja.
2. En Usuarios crea dos operadores con la sección "Ventanilla" y a uno además
   "Entregar turno".
3. Entrega 3 turnos: salen `CAJ-001`, `002`, `003`; el comprobante del 3º
   dice 2 antes.
4. Abre la Ventanilla en dos navegadores (una cuenta en Ventanilla 1, otra en
   Ventanilla 2): las dos ven la fila sin recargar al entregar un turno.
5. Llamen a la vez: cada una se lleva uno distinto; la cartelera los muestra
   y se oyen.
6. Desde la segunda cuenta, intenta llamar en Ventanilla 1 mientras la
   primera atiende: sale "lo está usando…".
7. Llamar siguiente cierra el anterior; Repetir lo vuelve a anunciar;
   Atendido y No se presentó liberan la ventanilla.
