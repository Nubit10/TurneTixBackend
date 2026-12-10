# Prompt para el frontend — SPEC-18: tiempo real

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Conecta las pantallas al **canal en vivo** del backend de DigiTurno. El
servidor avisa por SSE (Server-Sent Events) cuando algo cambia: un llamado,
un consultorio que queda libre, una fila que cambió, el catálogo o el día.
Cada pantalla **relee su ruta de siempre** cuando le llega un aviso que le
toca. Los avisos no traen datos del paciente: solo dicen *qué* cambió.

**URL base de la API:** `https://15a2-2803-b2a0-82-8c76-c035-8c28-e495-ccbb.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en todas las peticiones la
cabecera `ngrok-skip-browser-warning: 1`.

## 1. El cliente SSE (uno para las dos puertas)

| Puerta | Ruta | Token |
| --- | --- | --- |
| Personal (admisiones, Citas, "Turnos en curso") | `GET /realtime/stream` | `Authorization: Bearer <jwt del personal>` (ADMIN u OPERATOR) |
| Consultorio del médico | `GET /doctor/stream` | `Authorization: Bearer <token de la sesión del médico>` |

**El `EventSource` del navegador no sirve**: no manda cabeceras, y el token
**nunca** va en la URL. Usa un cliente SSE sobre `fetch`, por ejemplo
`@microsoft/fetch-event-source` (`npm i @microsoft/fetch-event-source`), con
`openWhenHidden: true`.

Cada mensaje llega así:

```
id: mxfkq4rtcl61.14
data: {"type":"queue.changed","serviceId":"…","professionalId":"…"}
```

- **Guarda siempre el último `id`** que llegó (todos los mensajes traen uno)
  y mándalo al reconectar en la cabecera `Last-Event-ID`
  (`fetch-event-source` lo hace solo). Con él, el servidor reenvía lo que te
  perdiste.
- El primer mensaje trae `retry: 1000`: reconecta 1 s después de un cierre.
- **El servidor cierra la conexión cada 4–6 minutos a propósito**. No es un
  error: reconecta en silencio, sin avisos en pantalla.
- Un mensaje con `type` desconocido o mal formado: ignóralo.

### Mensajes de control

| `type` | Qué hacer |
| --- | --- |
| `channel.ready` `{ upToDate }` | Llega al abrir. `upToDate: false` → relee **una vez** el estado completo de la pantalla (ya no se puede saber qué te perdiste). `true` → ya recibiste lo perdido; no releas nada. |
| `heartbeat` | Cada 20 s. Solo sirve para saber que el canal vive. |
| `session.closed` | Solo en `/doctor/stream`: la sesión del médico se cerró (entró en otro equipo, salió, le cambiaron o quitaron el PIN). **No reconectes**: vuelve a la pantalla del PIN. |

**Conexión muerta**: si pasan **65 s** sin ningún mensaje, aborta y
reconecta. Al volver la pestaña al frente, si no llegó nada en los últimos
25 s, rehaz el canal.

### Errores al abrir

| Estado | Qué hacer |
| --- | --- |
| 401 en `/realtime/stream` | Sesión del personal vencida: al login, como cualquier 401 |
| 401 en `/doctor/stream` | Sesión del médico cerrada: a la pantalla del PIN, sin reintentar |
| 403 | El super admin no tiene negocio: no abras el canal para él |
| 503 | El servidor está lleno. Respeta `Retry-After` (15 s) y reintenta. Mientras tanto, la pantalla relee cada 15 s |

## 2. Eventos de datos

| `type` | Campos |
| --- | --- |
| `ticket.called` | `slot` (abajo), `repeated: boolean` (`true` = se repitió el llamado) |
| `office.freed` | `officeId`, `seat` |
| `queue.changed` | `serviceId`, `professionalId` (o `null`) |
| `board.changed` | — (cambió el "próximo" de alguna casilla sin un llamado) |
| `settings.changed` | — (catálogo o ajustes: servicios, consultorios, médicos, programas, especialidades, ajustes) |
| `day.changed` | — (medianoche en la zona del negocio) |

```ts
interface Slot {
  officeId: string;
  officeName: string;
  officeNumber: number | null;
  seat: string;               // `${officeId}:${professionalId}`
  serviceId: string;
  serviceName: string;
  professionalId: string | null;
  professionalName: string | null;
  code: string;               // "C-007"
  calledAt: string;           // ISO
  timesCalled: number;
  nextCode: string | null;    // el que sigue en esa fila (previsión)
}
```

## 3. Qué relee cada pantalla

**Consultorio del médico** (`/doctor/stream`):

- Deja de releer `GET /doctor/desk` cada 5 s mientras el canal esté abierto.
- Relee `desk` con: `ticket.called` u `office.freed` de **su** consultorio
  (`officeId`), `queue.changed` con **su** `professionalId`,
  `settings.changed` y `day.changed`. Lo demás lo ignora.
- Sin canal (503 o caído): vuelve a releer cada 15 s hasta reconectar.
- `session.closed` → pantalla del PIN.

**Admisiones, Citas y "Turnos en curso"** (`/realtime/stream`):

- Releen su lista con **cualquier** evento de datos (no con los de control).
  Agrupa los avisos: si llegan varios en menos de 300 ms, relee una sola vez.
- `channel.ready` con `upToDate: false` → una relectura completa.
- Quita el refresco periódico que tengan hoy; sin canal, relee cada 15 s.

## 4. Prueba final (por el túnel)

1. Abre "Turnos en curso" con el admin y la pantalla del consultorio con un
   médico. En la consola de red, cada canal queda abierto (`200`,
   `text/event-stream`) y llega `channel.ready`.
2. El médico pulsa "Siguiente": "Turnos en curso" se actualiza sin recargar;
   el consultorio también.
3. Registra la llegada de una cita de hoy de ese médico: su fila se actualiza
   sola en el consultorio.
4. Edita el nombre de un servicio: las dos pantallas releen.
5. Corta la red 20 s y vuélvela a poner: reconecta sola, y lo que pasó
   mientras tanto aparece (`channel.ready` con `upToDate: true` si fue corto).
6. Espera 6 minutos: el canal se cierra y reconecta solo, sin mensaje en
   pantalla.
7. Entra con el mismo médico en otra pestaña o equipo: la primera vuelve a la
   pantalla del PIN al momento.
8. Confirma que en ninguna URL de la pestaña Red aparece el token.
