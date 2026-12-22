# SPEC-32 — Integraciones: conectar DigiTurno con el sistema del negocio por API, webhook o WebSocket

Estado: verificada (2026-12-10, v3; el dueño decidió D1–D6). Alcance: módulo nuevo `src/integrations`
(conexiones, llaves, comandos de entrada, eventos de salida, entrega por
webhook, canal WebSocket, consulta de eventos y documentación pública).
Toca citas (`externalId`), turnos y catálogo solo para llamarlos desde el
adaptador. **No** cambia ninguna ruta existente del panel, del consultorio ni
del televisor.

> v2: D5 = los datos del paciente **nunca** salen (se quita `patient:read`);
> D6 = conectores que entran al sistema del cliente pasan a SPEC-34; el
> personal con las credenciales de su sistema, a SPEC-33.
>
> v3 (al implementar, sin cambiar el alcance): la cita por integración se
> escribe **como la carga del reporte** (SPEC-10): la hora la manda el otro
> sistema, no pasa por la parrilla ni el cupo; si ya existe la misma cita
> (documento, profesional y hora) sin `externalId`, se **adopta**. Los cambios
> se capturan con **disparadores de Postgres** sobre `appointments` y
> `tickets` (bandeja `integration_changes`, sin datos del paciente), así
> ningún módulo del dominio se toca; por eso se quita `causedBy` (el
> disparador no sabe quién causó el cambio). Con reintentos de webhook el
> orden no se garantiza: el receptor ordena por `id`. `GET /catalog` trae
> servicios, profesionales y consultorios (programas y especialidades no
> tienen clave externa). `createdBy` de la cita = id de la conexión.

## Problema

Hoy la agenda entra **subiendo un archivo** (SPEC-10). Es una foto del
momento: una cita que el sistema del negocio (Salud Plus, un ERP, un CRM, una
app de reservas…) crea, mueve o cancela después, DigiTurno no la ve hasta la
siguiente carga. Y al revés: el sistema del negocio no se entera de que el
paciente llegó, de que lo llamaron o de que lo atendieron.

Cada cliente se conecta distinto: unos pueden **llamar una API**, otros solo
saben **mandar o recibir webhooks**, otros quieren un **canal en vivo**
(WebSocket). No queremos una integración a la medida por cliente, sino **un
solo adaptador**: las mismas órdenes y los mismos eventos, sin importar por
dónde lleguen o salgan. Y una **página pública para desarrolladores** que
explique qué necesita DigiTurno, cuántas rutas hay y cómo probarlas.

## Solución

### La idea: un núcleo y tres transportes

```
                         ┌──────────── NÚCLEO (src/integrations/core) ────────────┐
  ENTRADA                │                                                         │
  API REST  ─┐           │  1. autenticar la conexión (llave o firma)              │
  Webhook   ─┼─ sobre ──►│  2. validar el sobre { id, type, data }                 │
  WebSocket ─┘  común    │  3. idempotencia por id (24 h)                          │
                         │  4. ejecutar el COMANDO con los services de siempre     │
                         │     (citas, llegada, catálogo, ventanilla)              │
                         │  5. responder { ok, data } o { ok:false, error }        │
                         │                                                         │
  SALIDA                 │  Cada cambio del dominio → EVENTO guardado en           │
  Webhook   ◄─┐          │  integration_events (bandeja de salida, 7 días)         │
  WebSocket ◄─┼─ mismo ──┤  → se reparte a cada conexión suscrita                  │
  Consulta  ◄─┘  evento  │                                                         │
                         └─────────────────────────────────────────────────────────┘
```

- **Comando** = algo que el sistema externo le pide a DigiTurno ("crea o
  actualiza esta cita", "cancela esta cita", "el paciente llegó"). El mismo
  comando se puede mandar por **API**, por **webhook entrante** o por
  **WebSocket**: el núcleo no sabe ni le importa por dónde llegó.
- **Evento** = algo que pasó en DigiTurno ("llegó el paciente", "lo
  llamaron al consultorio 3", "fue atendido"). El mismo evento sale por
  **webhook** (DigiTurno hace POST a la URL del cliente), por **WebSocket**
  (empujado al canal abierto) o por **consulta** (el cliente pregunta
  "¿qué pasó desde el evento X?").
- El sistema externo elige: puede mandar comandos por API y recibir eventos
  por webhook, o todo por WebSocket, o mezclar.

### El sobre común (igual en los tres transportes)

Comando que entra:

```json
{
  "id": "c7a1d2e0-…",            // lo genera el cliente; único: sirve de idempotencia
  "type": "appointment.upsert",
  "data": { … }                  // según el comando (tabla de comandos)
}
```

Respuesta:

```json
{ "id": "c7a1d2e0-…", "ok": true, "data": { … } }
{ "id": "c7a1d2e0-…", "ok": false, "error": { "code": "professional_not_found", "message": "No existe un profesional con la clave externa \"MED-0042\".", "field": "professionalKey" } }
```

Evento que sale:

```json
{
  "id": "evt_01JF…",              // único, ordenable (ULID); sirve de cursor
  "type": "ticket.called",
  "version": 1,
  "occurredAt": "2026-12-10T14:32:05.120Z",
  "business": { "code": "hospital-chinu" },
  "data": { … }                   // según el evento (tabla de eventos)
}
```

En la API REST el sobre se "desarma" en rutas normales (el `type` es la ruta
y el `data` el cuerpo; el `id` va en la cabecera `Idempotency-Key`), para que
sea una API REST de verdad y Swagger la documente. En el webhook entrante y
en el WebSocket viaja el sobre completo.

### Quién es quién: claves externas

DigiTurno no le pide al sistema externo nuestros UUID. Todo se cruza por **su
propio código** (clave externa):

| Qué | Campo que manda el cliente | Dónde se guarda | Ya existe |
| --- | --- | --- | --- |
| Cita | `externalId` | `appointments.externalId` (nuevo, único por negocio) | no |
| Profesional | `professionalKey` | `professionals.externalKey` (+ alias) | sí (SPEC-06/10) |
| Servicio | `serviceKey` | `services.externalKey` | sí |
| Consultorio | `officeKey` | `offices.externalKey` + `office_aliases` | sí |
| Paciente | `patient.document` (+ `documentType`) | en la cita | sí |

Si el cliente prefiere, puede mandar nuestros UUID (`professionalId`…) en vez
de la clave: el núcleo acepta uno u otro, nunca los dos.

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Integration` (`integrations`) | `id` | uuid | |
| | `businessId` | uuid | FK |
| | `name` | text 1–60 | único por negocio ("Salud Plus", "App de reservas") |
| | `isActive` | bool | apagada → 401 `integration_disabled` en todo |
| | `scopes` | text[] | permisos (tabla de permisos) |
| | `keyPrefix` | text | `dtk_live_ab12cd` (visible, para reconocerla) |
| | `keyHash` | text | sha256 de la llave completa; **la llave se muestra una sola vez** |
| | `inboundSecretEncrypted` | text, null | secreto para firmar los webhooks **entrantes** |
| | `webhookUrl` | text, null | adónde mandamos los eventos; `null` = sin webhook |
| | `webhookSecretEncrypted` | text, null | con él firmamos lo que **mandamos** (cifrado: hay que leerlo para firmar) |
| | `events` | text[] | eventos suscritos; `['*']` = todos |
| | `webhookFailures` | int | fallos seguidos; a las 50 se apaga el webhook y se avisa |
| | `lastUsedAt` | timestamptz, null | |
| | `createdBy`, `createdAt`, `updatedAt` | | |
| `IntegrationEvent` (`integration_events`) | `id` | text (ULID) | ordenable: cursor de la consulta y del WebSocket |
| | `businessId` | uuid | índice (`businessId`, `id`) |
| | `type` | text | |
| | `data` | jsonb | ya armado, sin datos del paciente (regla 12) |
| | `occurredAt` | timestamptz | se purgan a los **7 días** |
| `IntegrationDelivery` (`integration_deliveries`) | `id` | uuid | un intento de webhook por (conexión, evento) |
| | `integrationId`, `eventId` | | único (`integrationId`, `eventId`) |
| | `status` | enum `PENDING`, `DELIVERED`, `FAILED` | |
| | `attempts` | int | |
| | `nextAttemptAt` | timestamptz, null | |
| | `lastStatusCode`, `lastError` | int / text, null | `lastError` ≤ 300 caracteres |
| | `deliveredAt` | timestamptz, null | se purgan a los 7 días |
| `IntegrationRequest` (`integration_requests`) | `integrationId` + `key` | text | idempotencia: guarda la respuesta 24 h |
| | `response` | jsonb | se devuelve igual si repiten el `id` |
| `Appointment` | `externalId` | text, null | **nuevo**; único (`businessId`, `externalId`) parcial |
| | `origin` | enum | suma `INTEGRATION` |

### Permisos (scopes) de una conexión

| Permiso | Deja |
| --- | --- |
| `appointments:read` | Leer citas |
| `appointments:write` | Crear, actualizar, mover, cancelar citas; reemplazar el día |
| `arrivals:write` | Marcar que el paciente llegó (crea el turno) |
| `walk-in:write` | Sacar turno de ventanilla (sin cita) |
| `catalog:read` | Leer servicios, profesionales, consultorios, programas, especialidades |
| `catalog:write` | Crear y actualizar servicios, profesionales y consultorios por clave externa |
| `tickets:read` | Leer turnos del día y su estado |
| `events:read` | Recibir eventos (webhook, WebSocket, consulta) |

Sin el permiso → 403 `missing_scope` con el permiso que falta.

### Contrato de API

#### A. Panel (personal, sección nueva `integrations`, Bearer del usuario)

| Verbo | Ruta | Cuerpo | Respuesta |
| --- | --- | --- | --- |
| GET | `/api/integrations` | — | `{ integrations: Integration[] }` (sin secretos; con `keyPrefix`, `lastUsedAt`, `webhook: { url, failures, disabled }`) |
| POST | `/api/integrations` | `{ name, scopes, webhookUrl?, events? }` | 201 `{ integration, apiKey, inboundSecret, webhookSecret? }` — **los secretos solo aquí** |
| PATCH | `/api/integrations/:id` | `{ name?, scopes?, isActive?, webhookUrl?, events? }` | `{ integration }` |
| POST | `/api/integrations/:id/rotate-key` | — | 201 `{ integration, apiKey }` (la vieja deja de servir ya) |
| POST | `/api/integrations/:id/rotate-secrets` | `{ which: 'inbound' \| 'webhook' }` | 201 `{ integration, secret }` |
| POST | `/api/integrations/:id/test` | — | 201 `{ delivered, statusCode, ms, error? }` — manda un `ping` al webhook ya |
| GET | `/api/integrations/:id/deliveries` | `?status=&limit=&offset=` | `{ items, total }` — últimos 7 días |
| POST | `/api/integrations/:id/deliveries/:deliveryId/retry` | — | 201 `{ delivery }` |
| DELETE | `/api/integrations/:id` | — | `{ ok: true }` (corta su WebSocket; borra sus entregas) |

#### B. API de integración (sistema externo, `Authorization: Bearer dtk_live_…`)

Todas bajo `/api/v1/integration`. Cabecera opcional `Idempotency-Key` en
toda escritura (recomendada). Respuestas de error:
`{ statusCode, code, message, field? }` — `code` es estable (en inglés,
para programar), `message` en español (para personas).

| # | Verbo | Ruta | Permiso | Para qué |
| --- | --- | --- | --- | --- |
| 1 | GET | `/me` | — | Probar la llave: negocio, nombre de la conexión, permisos, zona horaria |
| 2 | GET | `/catalog` | `catalog:read` | Servicios, profesionales y consultorios con sus claves externas (v3) |
| 3 | PUT | `/catalog/services/:key` | `catalog:write` | Crear o actualizar un servicio por clave |
| 4 | PUT | `/catalog/professionals/:key` | `catalog:write` | Crear o actualizar un profesional por clave (`serviceKey`, `officeKey`, `shift`, `isActive`) |
| 5 | PUT | `/catalog/offices/:key` | `catalog:write` | Crear o actualizar un consultorio por clave |
| 6 | PUT | `/appointments/:externalId` | `appointments:write` | **Crear o actualizar una cita** (lo principal) |
| 7 | POST | `/appointments/batch` | `appointments:write` | Hasta 500 citas de una vez (cada una como la 6); responde una fila por cita |
| 8 | PUT | `/appointments/day/:date` | `appointments:write` | **Reemplazar el día**: la lista completa del día; las citas de integración de ese día que no vengan se cancelan |
| 9 | POST | `/appointments/:externalId/cancel` | `appointments:write` | Cancelar `{ reason? }` |
| 10 | GET | `/appointments` | `appointments:read` | `?date=` o `?from=&to=` (≤ 31 días), `?status=` — paginada |
| 11 | GET | `/appointments/:externalId` | `appointments:read` | Una cita con su turno si lo tiene |
| 12 | POST | `/appointments/:externalId/arrival` | `arrivals:write` | El paciente llegó (desde un kiosko o la recepción del cliente): crea el turno y devuelve el código |
| 13 | POST | `/walk-in-tickets` | `walk-in:write` | Turno de ventanilla `{ serviceKey }` → código y puesto |
| 14 | GET | `/tickets` | `tickets:read` | Turnos del día con estado, consultorio y hora de cada paso |
| 15 | GET | `/events` | `events:read` | **Consulta de eventos**: `?after=<eventId>&limit=≤500` → `{ events, next, hasMore }` |
| 16 | POST | `/webhook` | (firma) | **Webhook entrante**: el sobre completo, firmado con el secreto de entrada |
| 17 | GET (WS) | `/ws` | — | **WebSocket**: comandos y eventos por el mismo canal |

Y públicas (sin llave), para la página de desarrolladores:

| # | Verbo | Ruta | Para qué |
| --- | --- | --- | --- |
| 18 | GET | `/api/v1/integration/spec` | **Manifiesto** JSON: comandos, eventos (con ejemplo y esquema), permisos, códigos de error, límites, versión. El frontend arma la página con esto |
| 19 | GET | `/api/v1/integration/openapi.json` | OpenAPI 3 **solo de la API de integración** (para Postman, generadores de clientes) |

**Total para un integrador: 17 rutas, de las cuales le bastan 3 para
arrancar**: `GET /me` (probar), `PUT /appointments/:externalId` (mandar la
agenda) y un canal de eventos (webhook, `/events` o `/ws`).

##### 6. `PUT /appointments/:externalId` — cuerpo

```json
{
  "patient": { "document": "1067890123", "documentType": "CC", "name": "Ana Pérez" },
  "professionalKey": "MED-0042",
  "serviceKey": "CE",            // opcional: si falta, el del profesional
  "date": "2026-12-11",          // día local del negocio
  "time": "09:20",               // hora local
  "procedure": "Consulta medicina general",  // opcional, texto
  "cups": "890201",              // opcional
  "status": "SCHEDULED"          // opcional: SCHEDULED | CANCELLED
}
```

→ 201 si la creó, 200 si la actualizó, `{ appointment, created }`. Mismas
reglas de la cita manual (SPEC-08/09): cupo, jornada, día pasado,
profesional activo. Si el cupo está ocupado → 409 `slot_taken` (no la
sobrescribe). Una cita que ya tiene turno (`ARRIVED`/`ATTENDED`) solo acepta
cambios que no muevan la hora ni el profesional → 409 `appointment_in_progress`.

#### C. Webhook entrante (16)

```
POST /api/v1/integration/webhook
X-DigiTurno-Integration: <id de la conexión>
X-DigiTurno-Signature: t=1765377125,v1=<hex hmac-sha256(secretoEntrada, `${t}.${cuerpo crudo}`)>
Content-Type: application/json

{ "id": "…", "type": "appointment.upsert", "data": { "externalId": "A-991", … } }
```

- Firma inválida o `t` con más de **5 minutos** de diferencia → 401
  `invalid_signature`.
- Responde **200 siempre que la firma sea válida**, con la respuesta del
  comando en el cuerpo (`{ id, ok, data | error }`): así el emisor no
  reintenta por errores de negocio. 5xx solo si DigiTurno falló.
- Acepta también un arreglo de hasta 500 sobres.

#### D. WebSocket (17)

```
wss://<host>/api/v1/integration/ws
```

1. Al conectar, el primer mensaje del cliente (≤ 10 s) es
   `{ "type": "auth", "apiKey": "dtk_live_…", "after": "<eventId opcional>" }`.
   (También se acepta `Authorization: Bearer` en el handshake, para
   clientes de servidor.)
2. Servidor: `{ "type": "ready", "integration": {…}, "resumedFrom": "…" }` y,
   si mandó `after`, los eventos pendientes desde ahí (en orden).
3. Comandos: el cliente manda el **sobre** (`{ id, type, data }`), el servidor
   responde `{ "type": "reply", "id", "ok", "data" | "error" }`.
4. Eventos: el servidor empuja `{ "type": "event", "event": { …sobre del evento… } }`.
5. `ping`/`pong` del protocolo cada 30 s; sin respuesta en 60 s se cierra.
6. Máximo **3 conexiones** por integración (la cuarta cierra la más vieja
   con código `4009`). Códigos de cierre: `4001` sin auth, `4003` sin
   permiso, `4009` reemplazada, `4010` integración apagada o borrada.

#### Comandos (los mismos por webhook y WebSocket; en REST son las rutas 3–13)

| `type` | `data` | Ruta REST equivalente |
| --- | --- | --- |
| `catalog.service.upsert` | `{ key, name, prefix, queueMode }` | 3 |
| `catalog.professional.upsert` | `{ key, name, serviceKey, programKeys?, specialtyKeys?, isActive? }` | 4 |
| `catalog.office.upsert` | `{ key, name, serviceKey }` | 5 |
| `appointment.upsert` | `{ externalId, …cuerpo de 6 }` | 6 |
| `appointment.cancel` | `{ externalId, reason? }` | 9 |
| `appointment.replaceDay` | `{ date, appointments: […] }` | 8 |
| `appointment.arrival` | `{ externalId }` | 12 |
| `walkIn.create` | `{ serviceKey }` | 13 |
| `appointment.get` | `{ externalId }` | 11 |
| `ping` | `{}` | 1 |

#### Eventos (los mismos por webhook, WebSocket y consulta)

| `type` | Cuándo | `data` (resumen) |
| --- | --- | --- |
| `appointment.created` | Cita nueva (por cualquier camino: panel, archivo, integración) | `{ appointment }` |
| `appointment.updated` | Cambió hora, profesional o servicio | `{ appointment, changes: [campo…] }` |
| `appointment.cancelled` | Cancelada | `{ appointment, reason }` |
| `appointment.arrived` | El paciente registró su llegada | `{ appointment, ticket }` |
| `ticket.created` | Turno nuevo (llegada o ventanilla) | `{ ticket }` |
| `ticket.called` | Lo llamaron (también rellamar y repetir: `attempt`) | `{ ticket, office, professional, attempt }` |
| `ticket.attended` | Atendido | `{ ticket, durationSeconds }` |
| `ticket.absent` | No se presentó al llamado | `{ ticket }` |
| `ticket.cancelled` | Cancelado o cerrado por el fin de jornada | `{ ticket, closedBy }` |
| `ping` | Solo `POST /integrations/:id/test` | `{}` |

`appointment` en los eventos: `{ id, externalId, date, time, startsAt,
status, origin, procedure, cups, professional: { id, key, name }, service:
{ id, key, name } }`. `ticket` (v3): `{ id, code, status, date, service,
professional, office, appointmentExternalId, arrivedAt, calledAt,
firstCalledAt, servedAt, closedAt, timesCalled, autoClosed, closedBy }`
(`service`, `professional` y `office` como `{ id, key, name }`).
`appointment.updated` trae además `previous: { date, startsAt, professional?,
service? }`; `ticket.called`, `attempt`. **Nunca** viajan hacia afuera datos del paciente
(documento, nombre) ni datos clínicos: el sistema externo cruza por
`externalId`, que ya conoce.

#### E. Webhook saliente (cómo mandamos los eventos)

```
POST <webhookUrl>
Content-Type: application/json
User-Agent: DigiTurno-Webhooks/1
X-DigiTurno-Event: ticket.called
X-DigiTurno-Event-Id: evt_01JF…
X-DigiTurno-Signature: t=1765377125,v1=<hex hmac-sha256(secretoWebhook, `${t}.${cuerpo}`)>

{ …sobre del evento… }
```

- Éxito = cualquier 2xx en ≤ **10 s**. Si no: reintentos a **1 min, 5 min,
  30 min, 2 h, 6 h, 12 h** (7 intentos en ~21 h); luego `FAILED` (se puede
  reintentar a mano desde el panel).
- Orden (v3): se mandan por orden de `id`, pero un evento que se está
  reintentando **no frena** a los siguientes: el receptor ordena por `id` y
  es idempotente por `X-DigiTurno-Event-Id`. Por WebSocket y por consulta
  llegan siempre en orden.
- 50 fallos seguidos → se apaga el webhook (`webhook.disabled = true`) y se
  registra en auditoría; el panel lo muestra en rojo. Se reactiva guardando
  la URL otra vez o con "Probar".

### Reglas de negocio

1. **El negocio sale de la llave**, nunca del cuerpo ni de la URL. Un id o
   clave de otro negocio se trata como inexistente (404 `*_not_found`).
2. La llave tiene el formato `dtk_live_<12 caracteres>_<32 caracteres>`;
   se guarda solo su sha256; se muestra **una vez** al crear o rotar. Una
   llave mal formada o desconocida → 401 `invalid_api_key` (mismo mensaje
   para las dos, sin pistas).
3. Freno por conexión: **600 peticiones por minuto** (REST + comandos por
   WS + webhook entrante juntos) → 429 `rate_limited` con `Retry-After`.
   Freno por IP a la llave inválida: el de SPEC-03 (puerta `integration`,
   20 fallos / 10 min).
4. **Idempotencia**: el mismo `Idempotency-Key` (REST) o `id` del sobre
   (webhook, WS) en 24 h devuelve la misma respuesta sin repetir el efecto.
   Mismo `id` con otro cuerpo → 409 `idempotency_conflict`.
5. Catálogo, cancelar, llegada y ventanilla llaman a los **mismos services**
   que el panel (SPEC-04/06/08/13/28). La cita se escribe como la carga del
   reporte (v3): el otro sistema es el dueño de la hora, así que no pasa por
   la parrilla ni el cupo; sí se exige profesional activo, día no pasado y
   que la cita no tenga ya turno (409 `appointment_in_progress` al moverla).
   Sus cambios llegan en vivo al panel, al consultorio y a los televisores.
6. Cita por integración: `origin = INTEGRATION`, `createdBy` = id de la
   conexión. Si ya existe la misma (documento, profesional, hora) sin
   `externalId`, se adopta (`adopted: true`) y conserva su origen.
7. `PUT /appointments/day/:date` solo cancela las citas **de esta conexión**
   (`origin = INTEGRATION` y `createdBy` = la conexión) de ese día que no
   vengan en la lista y que sigan `SCHEDULED`. Las del panel, del archivo y
   las adoptadas no las toca. Devuelve
   `{ created, updated, unchanged, failed, cancelled, cancelledIds, results }`.
8. Lote (`batch`, `replaceDay`, webhook con arreglo): cada cita se procesa
   sola; una que falla no tumba a las demás. Máximo 500 por petición.
9. `catalog:write` crea y actualiza, **nunca borra**. Para retirar un
   profesional se manda `isActive: false`. Una clave nueva que coincida en
   nombre con uno existente sin clave **no** se une sola: crea uno nuevo
   (unir es del panel, SPEC-10).
10. Los eventos se generan para **todo** cambio, venga de donde venga
    (panel, archivo, consultorio, ventanilla, fin de jornada o la misma
    integración). Sin `causedBy` (v3): el eco de lo que la misma conexión
    mandó se reconoce por su `externalId`.
11. Los eventos se guardan **una vez** por negocio y se reparten a cada
    conexión con `events:read` según su lista `events`. Se guardan 7 días;
    `GET /events?after=` con un id más viejo → 410 `cursor_expired` (hay
    que releer con `GET /appointments` y `/tickets`).
12. Los datos del paciente **nunca** salen por la integración: ni en
    eventos ni en lecturas (`GET /appointments`, `/tickets`). Entran (el
    sistema externo los manda en la cita), pero no vuelven a salir (D5).
13. URL del webhook: `https://` obligatorio (en `STAGE=dev` se acepta
    `http://`); se rechaza si resuelve a una IP privada, de loopback o de
    enlace local (salvo en dev) → 400 `webhook_url_not_allowed`. No se
    siguen redirecciones.
14. Máximo **10 conexiones** por negocio.
15. Auditoría (SPEC-03): `INTEGRACION_CREADA`, `_ACTUALIZADA`, `_BORRADA`,
    `INTEGRACION_LLAVE_ROTADA`, `INTEGRACION_SECRETO_ROTADO`,
    `INTEGRACION_WEBHOOK_APAGADO`. Los comandos
    exitosos no se auditan uno por uno (sí `lastUsedAt`); los rechazados por
    llave sí (freno).
16. Versión: todo bajo `/v1`. Un cambio que rompa → `/v2`; se suman campos
    sin cambiar de versión (el integrador debe ignorar lo que no conoce).

### Lo que DigiTurno necesita del otro sistema (va en la página pública)

Para la **agenda**, por cada cita: un **id propio de la cita** (`externalId`),
el **documento y nombre** del paciente, la **clave del profesional**, la
**fecha y hora** locales, y opcionalmente el servicio, el procedimiento y el
CUPS. Antes, **una vez**: las claves de sus profesionales, servicios y
consultorios (o crearlos con `catalog:write`; v3: el panel aún no permite
escribir la clave externa a mano). Para **recibir eventos**:
una URL HTTPS pública que responda 2xx en menos de 10 s y valide la firma, o
un proceso que mantenga el WebSocket, o un trabajo que consulte `/events`
cada pocos segundos.

### Decisiones (2026-12-10)

- **D1 — Transportes:** los tres (API, webhook, WebSocket) en las dos
  direcciones.
- **D2 — WebSocket estándar:** `@nestjs/websockets@^11` +
  `@nestjs/platform-ws@^11` (`ws`). Sin Socket.IO.
- **D3 — Agenda:** cita por cita (6, 7) y "reemplazar el día" (8).
- **D4 — Catálogo:** la integración crea y actualiza servicios,
  profesionales y consultorios por clave externa; nunca borra (regla 9).
- **D5 — Paciente:** nunca sale (regla 12). No hay permiso `patient:read`.
- **D6 — DigiTurno entra al sistema del cliente:** pasa a **SPEC-34**
  (conector con las credenciales del cliente), que reusa este núcleo. El
  personal que entra con el usuario de su sistema va en **SPEC-33**.

## Sin cambios / fuera de alcance

- Las rutas del panel, del consultorio, de la ventanilla y del televisor.
- La carga por archivo (SPEC-10): sigue igual, como respaldo.
- Conectores que salen a buscar datos al sistema del cliente: SPEC-34.
- Entrada del personal con el usuario de su sistema: SPEC-33.
- Entorno de pruebas separado (sandbox): por ahora, una conexión de prueba
  en el negocio `prueba`.
- SSO / cuentas del directorio del cliente.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/integrations/entities/*.entity.ts` | Nuevo: `Integration`, `IntegrationEvent`, `IntegrationDelivery`, `IntegrationRequest`, `IntegrationChange` (bandeja de los disparadores) |
| `src/integrations/helpers/*` | Llave, firma, ULID, URL del webhook (SSRF), permisos, códigos de error, plan de eventos (+ spec), formas sin paciente |
| `src/integrations/core/integration-auth.service.ts` | Llave, firma, frenos, `lastUsedAt`, usuario sintético |
| `src/integrations/core/idempotency.service.ts` | Idempotencia 24 h |
| `src/integrations/core/commands.service.ts` | El adaptador: 15 comandos, los tres transportes llaman aquí |
| `src/integrations/events/change-triggers.sql.ts` | Disparadores de Postgres (se instalan al arrancar) |
| `src/integrations/events/integration-events.service.ts` | Bandeja → eventos (1 s), consulta, purga |
| `src/integrations/webhooks/webhook-dispatcher.service.ts` | Entrega firmada, reintentos, apagado, "Probar" |
| `src/integrations/ws/*` | Gateway WebSocket (`@nestjs/platform-ws`, D2) y registro de canales |
| `src/integrations/api/*` | Rutas 1–16 y filtro de errores con `code` |
| `src/integrations/docs/*` | Manifiesto público (18) |
| `src/integrations/integrations.controller.ts` / `.service.ts` | Panel (A) |
| `src/main.ts` | `rawBody`, `WsAdapter`, filtro global, OpenAPI de integración (19) |
| `src/appointments/...` | `externalId` (único parcial por negocio), `origin = INTEGRATION` |
| `src/counter/counter.module.ts` | Exporta `CounterService` |
| `src/auth/interfaces/sections.ts` | Sección `integrations` (ADMIN) |
| `src/security/...` | Tipos de auditoría |
| `docs/prompts/SPEC-32-frontend.md` | Panel de conexiones + página pública de desarrolladores |

## Criterios de aceptación

1. Crear una conexión muestra la llave una vez; `GET /me` con ella responde
   el negocio; con una llave cambiada → 401; apagada → 401.
2. `PUT /appointments/A-1` crea (201) y repetido actualiza (200); la cita
   sale en la agenda del panel en vivo; clave de profesional desconocida →
   404 `professional_not_found`; la misma cita cargada por archivo se adopta
   (v3).
3. El mismo comando por **webhook firmado** y por **WebSocket** da el mismo
   resultado; firma mala → 401; `Idempotency-Key` repetido no duplica.
4. `replaceDay` crea, actualiza y cancela solo las de integración.
5. Llegada, llamado, atendido y ausente generan sus eventos, en orden, y
   llegan por las tres vías: webhook (firma verificable con el secreto),
   WebSocket abierto, y `GET /events?after=`.
6. Webhook caído: reintentos con la pausa de la tabla; "Reintentar" desde el
   panel; 50 fallos lo apagan.
7. Ningún evento ni lectura trae documento o nombre del paciente.
8. Otro negocio: sus claves y citas no existen para esta llave.
9. `GET /v1/integration/spec` y `/openapi.json` responden sin llave.
10. `npm run build`, `npm run lint` y las pruebas sin errores.

## Progreso

- [x] D1–D6 decididas
- [x] Entidades, sección y llaves (panel A)
- [x] Núcleo: sobre, idempotencia, comandos
- [x] API REST (B)
- [x] Eventos y bandeja de salida
- [x] Webhook saliente con reintentos
- [x] Webhook entrante (C)
- [x] WebSocket (D)
- [x] Manifiesto y OpenAPI públicos
- [x] Verificación contra la API
- [x] Prompt para el frontend (panel + página de desarrolladores)

## Resultado

Verificada el 2026-12-10: **111/111 en vivo** contra la API local, con un
receptor de webhooks local y WebSocket real (script en el scratchpad de la
sesión, `verify-spec32.mjs`), más 8 unitarias del plan de eventos; `npm test`
359/359; regresión SPEC-30/31 118/118. `npm run build` y `npm run lint` sin
errores.

Probado: panel (crear, nombre repetido, permisos y URL inválidos, otro
negocio 404, sin sección 403); llave (buena, cambiada, ausente, sin permiso
403 `missing_scope`); catálogo por clave (201/200, reglas del panel,
`service_not_found`); citas (crear, igual, mover, errores por campo, día
pasado, JSON roto con `code`, idempotencia y `idempotency_conflict`,
adopción, lote parcial, 501 → 400, `replaceDay` que cancela solo lo de la
conexión, cancelar dos veces, reactivar, `status: CANCELLED`); lecturas sin
datos del paciente; llegada 201/200, mover con turno 409, ventanilla; eventos
por consulta (orden, `previous`, cursor, 410, 400, 403), por webhook (firma
HMAC verificada, cabeceras, sin paciente, entregas, "Probar", 500 →
pendiente con reintento a 1 min, reintento manual, el fallo 50 lo apaga y
"Probar" lo reactiva) y por WebSocket (auth, 4001, comandos, eventos
empujados, reanudar con `after`, error sin cerrar); el mismo comando da lo
mismo por las tres vías; webhook entrante (firma, idempotencia, `ok:false`,
otro secreto, firma vieja, lista de sobres); el llamado del médico emite
`ticket.called` (attempt 1 y 2) y `ticket.attended` por WS y webhook;
aislamiento entre negocios; suscripción por evento; apagar cierra el WS
(4010); rotar llave y secreto; auditoría; 600/min → 429 con `Retry-After`;
borrar; manifiesto y OpenAPI públicos (solo rutas del integrador).

Notas: en producción el SSRF exige `https` y IP pública (en dev se permite
`http://127.0.0.1` para probar). Fuera de esta spec: escribir la clave
externa de un profesional, servicio o consultorio desde el panel (hoy solo
por `catalog:write`).
