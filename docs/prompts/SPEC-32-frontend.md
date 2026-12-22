# Prompt para el frontend — SPEC-32: Integraciones (panel de conexiones y página pública para desarrolladores)

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Vas a construir **dos cosas nuevas**. No cambia ni se borra nada de lo que
ya existe en el frontend:

1. **Ajustes → Integraciones** (panel, solo el ADMIN del negocio): crear las
   "conexiones" con las que el sistema del negocio (Salud Plus u otro) se
   conecta a DigiTurno. Cada conexión tiene una **llave**, unos **permisos**,
   y opcionalmente una **URL de webhook** a la que DigiTurno avisa lo que pasa.
2. **Página pública para desarrolladores** (`/desarrolladores`, sin iniciar
   sesión): la documentación con la que el programador del otro sistema
   aprende a integrarse. **No se escribe a mano:** se arma con un JSON que
   publica el backend (`GET /api/v1/integration/spec`), así siempre coincide
   con lo que la API hace de verdad.

Lee este documento entero antes de empezar, y sigue el orden de la sección 9.

## 0. La idea, en un párrafo (para que entiendas qué estás mostrando)

DigiTurno tiene un **núcleo de comandos** ("crea esta cita", "cancela esta",
"el paciente llegó"…) y **tres formas de mandarlos**, todas con el mismo
resultado: **API REST**, **webhook entrante** (el otro sistema nos hace un
POST firmado) y **WebSocket**. Al revés, DigiTurno emite **eventos** ("se
creó la cita", "llamaron el turno C-014 al CONS 03", "fue atendido"…) y el
otro sistema los recibe **por webhook** (nosotros le hacemos POST firmado a
su URL), **por WebSocket**, o **consultando** `GET /events`. El otro sistema
elige la vía que le quede cómoda. **Los datos del paciente entran pero nunca
salen**: ningún evento ni lectura devuelve documento ni nombre; el otro
sistema cruza por el id de su propia cita (`externalId`).

## 1. Conexión

**URL base de la API:** la del túnel de ngrok que te pase el dueño, más
`/api`. Manda en **todas** las peticiones la cabecera
`ngrok-skip-browser-warning: 1`.

- Rutas del **panel** (`/api/integrations…`): `Authorization: Bearer <jwt
  del personal>`. La sección se llama **`integrations`** y es **solo del
  ADMIN** (`adminOnly`, grupo "Administración"): un operador nunca la tiene →
  403. Muestra la entrada "Integraciones" en Ajustes/menú **solo si** el
  usuario es ADMIN. Un id de otro negocio → 404.
- Errores del panel: `message` en español (a veces un arreglo, en los 400 de
  validación). **Muéstralo tal cual** (toast o bajo el campo).
- Rutas **públicas** (sin token): `GET /api/v1/integration/spec` (el
  manifiesto), `GET /api/v1/integration/openapi.json` y la interfaz Swagger
  `GET /api/v1/integration/docs`.
- Swagger del panel: `<URL base>/docs`, etiqueta **Integrations**.

## 2. Tipos (cópialos a `types/integrations.ts`)

```ts
export type Scope =
  | 'appointments:read' | 'appointments:write' | 'arrivals:write'
  | 'walk-in:write' | 'catalog:read' | 'catalog:write'
  | 'tickets:read' | 'events:read';

export type EventType =
  | 'appointment.created' | 'appointment.updated' | 'appointment.cancelled'
  | 'appointment.arrived' | 'ticket.created' | 'ticket.called'
  | 'ticket.attended' | 'ticket.absent' | 'ticket.cancelled';

export interface Integration {
  id: string;
  name: string;                 // "Salud Plus"
  isActive: boolean;
  scopes: Scope[];
  keyPrefix: string;            // "dtk_live_Ab12Cd34Ef56" — para reconocer la llave, NO es la llave
  events: Array<'*' | EventType>; // ['*'] = todos
  webhook: {
    url: string | null;         // null = no usa webhook saliente
    failures: number;           // fallos SEGUIDOS (vuelve a 0 con un éxito)
    disabled: boolean;          // true = se apagó solo tras 50 fallos
  };
  websocketConnections: number; // canales WebSocket abiertos ahora mismo (máx. 3)
  lastUsedAt: string | null;    // ISO; última vez que la llave se usó
  createdAt: string;
  updatedAt: string;
}

export type DeliveryStatus = 'PENDING' | 'DELIVERED' | 'FAILED';

export interface Delivery {
  id: string;
  integrationId: string;
  eventId: string;              // "evt_01JF…"
  eventType: EventType | 'ping';
  status: DeliveryStatus;
  attempts: number;             // intentos hechos (máx. 7)
  nextAttemptAt: string | null; // ISO; cuándo reintenta (si PENDING)
  lastStatusCode: number | null;// lo que respondió su servidor (null = no respondió)
  lastError: string | null;     // "Tardó más de 10 s", "ECONNREFUSED"…
  lastMs: number | null;        // cuánto tardó
  deliveredAt: string | null;
  createdAt: string;
}
```

## 3. Rutas del panel

### 3.1 `GET /integrations` → `{ integrations: Integration[] }`

Ordenadas por creación. Nunca trae secretos.

### 3.2 `POST /integrations` → 201 `{ integration, apiKey, inboundSecret, webhookSecret }`

```json
{
  "name": "Salud Plus",
  "scopes": ["appointments:write", "appointments:read", "arrivals:write", "events:read"],
  "webhookUrl": "https://saludplus.ejemplo.com/digiturno/webhook",
  "events": ["*"]
}
```

- `name` 1–60 caracteres, único en el negocio (sin importar mayúsculas):
  repetido → 400 "Ya existe una conexión…".
- `scopes`: al menos uno (lista de la sección 2).
- `webhookUrl`: opcional (`null` o ausente = sin webhook). Tiene que ser
  `https://` y apuntar a un servidor público; si no → 400 con el motivo.
- `events`: opcional, por defecto `["*"]`.
- Máximo 10 conexiones por negocio → 400.

**Los tres secretos (`apiKey`, `inboundSecret`, `webhookSecret`) llegan SOLO
en esta respuesta.** El backend guarda la llave cifrada sin forma de
recuperarla. `webhookSecret` es `null` si no se puso URL.

### 3.3 `PATCH /integrations/:id` → `{ integration }`

Cualquier subconjunto de `{ name, scopes, isActive, webhookUrl, events }`.
Cuerpo vacío → 400. Notas:
- `isActive: false` apaga la conexión: su llave responde 401 y sus WebSocket
  se cierran al instante.
- Volver a guardar `webhookUrl` (aunque sea la misma) **reactiva** un webhook
  apagado y pone `failures` en 0.
- `webhookUrl: null` quita el webhook.
- Cambiar permisos o eventos cierra sus WebSocket (se reconectan solos con
  los permisos nuevos).

### 3.4 Rotar

- `POST /integrations/:id/rotate-key` → 201 `{ integration, apiKey }`. **La
  llave vieja deja de servir en ese mismo instante.**
- `POST /integrations/:id/rotate-secrets` con `{ "which": "inbound" }` o
  `{ "which": "webhook" }` → 201 `{ integration, secret }`. El viejo deja de
  servir ya.

### 3.5 `POST /integrations/:id/test` → 201 `{ delivered, statusCode, ms, error? }`

Manda **ya** un evento `ping` firmado a su webhook y dice qué pasó. Si tuvo
éxito y el webhook estaba apagado, lo reactiva. Sin URL → 400.

### 3.6 Entregas del webhook

- `GET /integrations/:id/deliveries?status=PENDING|DELIVERED|FAILED&limit=50&offset=0`
  → `{ items: Delivery[], total }`, las más nuevas primero, últimos 7 días.
- `POST /integrations/:id/deliveries/:deliveryId/retry` → 201: la vuelve a
  poner en cola para dentro de un instante (sirve con PENDING y FAILED).

### 3.7 `DELETE /integrations/:id` → `{ ok: true }`

Borra la conexión, sus entregas y corta sus WebSocket. La llave muere.
Pide confirmación escribiendo el nombre (ver 4.5).

## 4. La pantalla "Integraciones"

### 4.1 Lista

Encabezado: título "Integraciones", subtítulo *"Conecta DigiTurno con el
sistema de tu negocio (Salud Plus u otro). Cada conexión tiene su llave y
sus permisos."*, botón primario **"Nueva conexión"** y un enlace secundario
**"Guía para desarrolladores ↗"** que abre `/desarrolladores` en otra
pestaña.

Una tarjeta por conexión:
- Nombre grande + interruptor **Activa/Apagada** (`PATCH { isActive }`).
- Llave: `keyPrefix…` en monoespaciado con candado (no es copiable como llave,
  explica con un tooltip: "Por seguridad la llave completa solo se ve al
  crearla o rotarla").
- Chips con los permisos en lenguaje humano (sección 4.6).
- **Estado de conexión** en una línea, con punto de color:
  - Verde "En uso — hace 3 min" si `lastUsedAt` < 1 h.
  - Gris "Sin uso todavía" si `lastUsedAt` es null.
  - Gris "Último uso: 9 dic, 4:10 p. m." en otro caso.
  - Si `websocketConnections > 0`: badge "WebSocket conectado (2)".
- **Webhook**: si `webhook.url` → la URL acortada + estado:
  - `disabled` → rojo "Apagado tras 50 fallos seguidos" + botón **"Probar y
    reactivar"** (`/test`).
  - `failures > 0` → ámbar "N fallos seguidos".
  - si no → verde "Funcionando".
  Sin URL → "Sin webhook (recibe eventos por WebSocket o consulta)".
- Menú "⋯": Editar · Probar webhook · Ver entregas · Rotar llave · Rotar
  secreto de entrada · Rotar secreto del webhook · Borrar.

Estado vacío: ilustración + *"Todavía no hay conexiones. Crea una para que
el sistema de tu negocio mande la agenda a DigiTurno y reciba los turnos."*
+ botón "Nueva conexión".

### 4.2 Crear / editar (diálogo)

Campos:
1. **Nombre** (texto).
2. **Qué puede hacer** — casillas agrupadas (sección 4.6), con plantillas
   rápidas arriba como botones:
   - "Solo mandar la agenda" → `appointments:write`, `appointments:read`, `catalog:read`
   - "Agenda + recibir turnos" → lo anterior + `events:read`, `tickets:read`
   - "Todo" → los 8.
3. **Webhook (opcional)** — interruptor "Avisar a una URL cuando pase algo";
   al encenderlo: campo URL (`https://…`) y la lista de eventos:
   "Todos" (por defecto) o casillas por evento (sección 4.7). Explica:
   *"DigiTurno hará un POST firmado a esta dirección. Si no responde, reintenta
   durante unas 21 horas."*
   Si la conexión **no** tiene `events:read`, deshabilita esta parte con la
   nota "Necesita el permiso 'Recibir eventos'".
4. Guardar → al crear, abre el **diálogo de secretos** (4.3).

### 4.3 Diálogo de secretos (al crear y al rotar) — importantísimo

No se puede cerrar con clic afuera ni con Esc. Contenido:

- Aviso amarillo: **"Copia esto ahora. Por seguridad no se vuelve a
  mostrar."**
- Tres bloques (solo los que vinieron), cada uno con valor en monoespaciado,
  botón **Copiar** y una línea de para qué sirve:
  - **Llave de la API** (`apiKey`): "Va en la cabecera `Authorization:
    Bearer …` de cada petición, y en el WebSocket."
  - **Secreto de entrada** (`inboundSecret`): "Con él su sistema firma los
    webhooks que nos manda."
  - **Secreto del webhook** (`webhookSecret`): "Con él su sistema comprueba
    que los avisos que recibe son de DigiTurno."
- **Id de la conexión** (`integration.id`) también copiable: "Va en la
  cabecera `X-DigiTurno-Integration` del webhook entrante."
- Botón **"Descargar como archivo .env"** que genera en el navegador (sin
  servidor) un texto así y lo baja como `digiturno-<nombre>.env`:
  ```
  DIGITURNO_API_URL=<URL base>/v1/integration
  DIGITURNO_INTEGRATION_ID=<id>
  DIGITURNO_API_KEY=<apiKey>
  DIGITURNO_INBOUND_SECRET=<inboundSecret>
  DIGITURNO_WEBHOOK_SECRET=<webhookSecret o vacío>
  ```
- Casilla "Ya los guardé en un lugar seguro" que habilita el botón "Listo".
- No los guardes en `localStorage`, ni en el estado global, ni en logs; al
  cerrar el diálogo, bórralos de la memoria del componente.

Al **rotar** la llave o un secreto, antes pide confirmación: *"La llave
actual dejará de funcionar de inmediato. El sistema conectado fallará hasta
que pongas la nueva. ¿Seguir?"* y luego muestra el mismo diálogo con el único
valor nuevo.

### 4.4 Entregas del webhook (panel lateral)

Pestañas: Todas · Pendientes · Fallidas · Entregadas (filtro `status`).
Tabla: hora (`createdAt`), evento (`eventType` con su nombre humano), estado
(chip verde/ámbar/rojo), intentos `attempts/7`, respuesta
(`lastStatusCode` o "sin respuesta"), tiempo (`lastMs` ms), error
(`lastError`, truncado con tooltip), y en PENDING "próximo intento en 4 min"
(de `nextAttemptAt`). Botón **"Reintentar"** en PENDING y FAILED. Paginado de
50 en 50. Botón "Actualizar" (no hay canal en vivo para esto; refresca cada
15 s mientras el panel esté abierto).

### 4.5 Borrar

Diálogo de peligro: *"Se borra la conexión **Salud Plus**. Su llave deja de
funcionar y se pierden sus entregas. No se puede deshacer."* con un campo
donde hay que escribir el nombre exacto para habilitar "Borrar".

### 4.6 Nombres humanos de los permisos (úsalos en chips y casillas)

| Permiso | Texto | Grupo |
| --- | --- | --- |
| `appointments:write` | Mandar la agenda (crear, mover y cancelar citas) | Agenda |
| `appointments:read` | Leer citas | Agenda |
| `catalog:write` | Crear y actualizar profesionales, servicios y consultorios | Catálogo |
| `catalog:read` | Leer profesionales, servicios y consultorios | Catálogo |
| `arrivals:write` | Registrar la llegada del paciente | Turnos |
| `walk-in:write` | Sacar turnos de ventanilla | Turnos |
| `tickets:read` | Leer los turnos del día | Turnos |
| `events:read` | Recibir eventos (webhook, WebSocket o consulta) | Eventos |

(Las descripciones largas también vienen en el manifiesto, `scopes[]`.)

### 4.7 Nombres humanos de los eventos

| Evento | Texto |
| --- | --- |
| `appointment.created` | Cita creada |
| `appointment.updated` | Cita movida |
| `appointment.cancelled` | Cita cancelada |
| `appointment.arrived` | Paciente llegó |
| `ticket.created` | Turno creado |
| `ticket.called` | Turno llamado |
| `ticket.attended` | Turno atendido |
| `ticket.absent` | No se presentó |
| `ticket.cancelled` | Turno cancelado / cerrado |
| `ping` | Prueba |

## 5. La página pública `/desarrolladores`

Ruta pública del frontend (sin login, sin el layout del panel; buen SEO:
`<title>DigiTurno — API de integración</title>`). Carga **una vez**
`GET /api/v1/integration/spec` y pinta todo con eso. Si la petición falla,
muestra "No se pudo cargar la documentación" con botón "Reintentar".

### 5.1 Lo que trae el manifiesto (forma)

```ts
interface Manifest {
  name: string; version: 'v1';
  baseUrl: string;      // "https://…/api/v1/integration"
  openapi: string;      // URL del openapi.json
  swaggerUi: string;    // URL del Swagger interactivo
  websocket: string;    // "wss://…/api/v1/integration/ws"
  quickstart: string[]; // pasos en español
  needs: { once: string; perAppointment: string[]; toReceiveEvents: string; privacy: string };
  authentication: { api: string; inboundWebhook: string; websocket: string; outboundWebhook: string };
  envelopes: { command: object; reply: object; replyError: object; event: object };
  commands: Array<{ type: string; scope: Scope | null; rest: string; description: string; data: object }>;
  events: Array<{ type: string; when: string; data: object }>;
  scopes: Array<{ scope: Scope; description: string }>;
  errors: Array<{ code: string; status: number; description: string }>;
  limits: {
    requestsPerMinute: number; batchMaxItems: number; idempotencyHours: number;
    eventRetentionDays: number; webhookTimeoutSeconds: number;
    webhookRetrySeconds: number[]; webhookMaxAttempts: number;
    webhookDisableAfterFailures: number; websocketMaxConnections: number;
    websocketCloseCodes: Record<string, string>;
  };
  rules: string[];
}
```

Hoy: 15 comandos, 10 eventos, 8 permisos, 19 códigos de error. **No los
copies al código**: recórrelos. Si el backend suma uno, la página lo muestra
sola.

### 5.2 Estructura (barra lateral fija con el índice + contenido)

1. **Inicio** — qué es, en 3 líneas; caja "¿Qué necesitamos de su sistema?"
   con `needs` (una vez / por cada cita / para recibir avisos) y la caja de
   privacidad `needs.privacy` destacada. Lista numerada `quickstart`.
2. **Elija su vía** — tres tarjetas lado a lado: **API REST**, **Webhooks**,
   **WebSocket**, cada una con "cuándo conviene":
   - API REST: "Su sistema manda la agenda cuando cambia y consulta lo que
     necesita. Lo más simple."
   - Webhooks: "Su sistema nos hace un POST firmado y recibe nuestros avisos
     en una URL suya."
   - WebSocket: "Un canal abierto, comandos y eventos al instante, sin
     exponer una URL pública."
   Y una tabla pequeña "Mandar ↔ Recibir": Mandar por REST / webhook / WS;
   Recibir por webhook / WS / consulta (`GET /events`).
3. **Autenticación** — los 4 textos de `authentication`, cada uno con su
   ejemplo de código (5.3).
4. **El sobre** — `envelopes.command`, `reply`, `replyError` y `event` como
   bloques JSON con resaltado y botón copiar. Explica: `id` lo pone usted y
   sirve de idempotencia; `ok`/`status`; `error.code` estable para
   programar, `error.message` en español para personas; `field` dice qué
   campo falló.
5. **Comandos** — una tarjeta por `commands[]`: `type` en monoespaciado,
   chip del permiso (`scope`, o "sin permiso"), `description`, y **pestañas
   de ejemplo por vía**:
   - **REST**: parte `rest` en verbo + ruta (ej. `PUT
     /appointments/:externalId`) y arma un `curl` con `baseUrl`, la cabecera
     `Authorization: Bearer $DIGITURNO_API_KEY`, `Idempotency-Key` en las
     escrituras (PUT/POST) y el cuerpo = `data` **sin** los campos que van en
     la ruta (`key`, `externalId`, `date` cuando la ruta los lleva con `:`).
     En los GET, `data` va como query string.
   - **Webhook**: el sobre `{ id, type, data }` y el `curl` firmado (5.3).
   - **WebSocket**: el mensaje JSON `{ id, type, data }` y la respuesta
     `{ type: 'reply', id, ok, status, data }`.
6. **Eventos** — tabla `type` · `when`, y al expandir cada uno, el JSON del
   sobre de evento con ese `data` (usa `envelopes.event` como molde y
   reemplaza `type` y `data`). Filtro por texto.
7. **Recibir eventos** — tres subsecciones:
   - Webhook saliente: cabeceras (`X-DigiTurno-Event`, `-Event-Id`,
     `-Integration`, `-Signature`), "responda 2xx en menos de
     `webhookTimeoutSeconds` s", la tabla de reintentos con
     `webhookRetrySeconds` en humano ("1 min, 5 min, 30 min, 2 h, 6 h,
     12 h"), "tras `webhookDisableAfterFailures` fallos seguidos se apaga", y
     el código para **verificar la firma** (5.3).
   - WebSocket: URL `websocket`, primer mensaje `auth`, `ready`, reanudar
     con `after`, máximo `websocketMaxConnections` canales, la tabla de
     `websocketCloseCodes`, ping cada 30 s.
   - Consulta: `GET /events?after=<último id>&limit=500` → `{ events, next,
     hasMore }`; guardar `next`; si responde 410 `cursor_expired`, releer con
     `GET /appointments` y `/tickets`. Eventos guardados
     `eventRetentionDays` días.
8. **Permisos** — tabla `scopes`.
9. **Errores** — tabla `errors` (código, HTTP, descripción) con buscador.
10. **Límites** — `limits` en una tabla legible.
11. **Reglas importantes** — `rules` como lista con íconos de aviso.
12. **Referencia completa** — botones "Abrir Swagger" (`swaggerUi`) y
    "Descargar OpenAPI" (`openapi`, para Postman).

Detalles visuales: tema claro y oscuro, bloques de código con botón
"Copiar" y aviso "Copiado"; selector global arriba "Lenguaje de los ejemplos:
curl · JavaScript · Python" que cambia todos los bloques (guárdalo en
`localStorage`); anclas en cada título (`#comandos-appointment-upsert`) para
poder compartir enlaces; responsive (en móvil el índice va en un menú).

### 5.3 Ejemplos de código que tienes que generar (con las variables del .env de 4.3)

**Probar la llave (curl):**
```bash
curl "$DIGITURNO_API_URL/me" -H "Authorization: Bearer $DIGITURNO_API_KEY"
```

**Webhook entrante firmado (Node):**
```js
import { createHmac, randomUUID } from 'node:crypto';
const body = JSON.stringify({ id: randomUUID(), type: 'appointment.upsert', data: { /* … */ } });
const t = Math.floor(Date.now() / 1000);
const v1 = createHmac('sha256', process.env.DIGITURNO_INBOUND_SECRET).update(`${t}.${body}`).digest('hex');
await fetch(`${process.env.DIGITURNO_API_URL}/webhook`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-DigiTurno-Integration': process.env.DIGITURNO_INTEGRATION_ID,
    'X-DigiTurno-Signature': `t=${t},v1=${v1}`,
  },
  body, // ¡firme exactamente los mismos bytes que manda!
});
```

**Verificar la firma de un aviso de DigiTurno (Node / Express):**
```js
import { createHmac, timingSafeEqual } from 'node:crypto';
app.post('/digiturno/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  const [, t, v1] = (req.get('X-DigiTurno-Signature') ?? '').match(/^t=(\d+),v1=([0-9a-f]{64})$/) ?? [];
  const expected = createHmac('sha256', process.env.DIGITURNO_WEBHOOK_SECRET).update(`${t}.${req.body}`).digest('hex');
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  if (!v1 || !fresh || !timingSafeEqual(Buffer.from(v1), Buffer.from(expected))) return res.sendStatus(401);
  const event = JSON.parse(req.body);
  // deduplique por event.id (X-DigiTurno-Event-Id) y ordene por id
  res.sendStatus(200); // responda rápido; procese después
});
```

**Lo mismo en Python (Flask):**
```python
import hmac, hashlib, time, os
from flask import request, abort
@app.post("/digiturno/webhook")
def digiturno():
    sig = request.headers.get("X-DigiTurno-Signature", "")
    parts = dict(p.split("=", 1) for p in sig.split(",") if "=" in p)
    raw = request.get_data()
    expected = hmac.new(os.environ["DIGITURNO_WEBHOOK_SECRET"].encode(), f'{parts.get("t")}.'.encode() + raw, hashlib.sha256).hexdigest()
    if abs(time.time() - int(parts.get("t", 0))) > 300 or not hmac.compare_digest(parts.get("v1", ""), expected):
        abort(401)
    event = request.get_json()
    return "", 200
```

**WebSocket (JavaScript, navegador o Node ≥ 22):**
```js
let last = localStorage.getItem('digiturno:last') ?? undefined;
function connect() {
  const ws = new WebSocket(DIGITURNO_WS_URL);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', apiKey: DIGITURNO_API_KEY, after: last }));
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === 'event') { handle(msg.event); last = msg.event.id; }
    if (msg.type === 'reply') { /* respuesta a un comando, por msg.id */ }
  };
  ws.onclose = (e) => { if (e.code !== 4001) setTimeout(connect, 3000); };
}
connect();
```

En la versión Python del WebSocket usa la librería `websockets`. Para Python
REST usa `requests`.

## 6. Qué NO hacer

- No muestres ni guardes llaves o secretos fuera del diálogo de 4.3.
- No pongas la llave de un negocio en la página pública: la página no sabe
  de negocios. (Una mejora futura: si el ADMIN está logueado, rellenar los
  ejemplos con su `DIGITURNO_INTEGRATION_ID`; nunca con la llave.)
- No llames la API de integración (`/v1/integration/*` salvo `/spec`,
  `/openapi.json` y `/docs`) desde el frontend: es para el sistema del
  cliente, con su llave.
- No copies a mano listas de comandos, eventos o errores: salen del
  manifiesto.

## 7. Prueba final (por el túnel)

1. Como `admin` (negocio `hospital-chinu`): Ajustes → Integraciones → estado
   vacío. "Nueva conexión" "Prueba Salud Plus", plantilla "Agenda + recibir
   turnos", webhook en `https://webhook.site/<tu id>` (crea uno en
   webhook.site). Se abre el diálogo de secretos; descarga el `.env`.
2. Un operador (no ADMIN) no ve "Integraciones"; si fuerza la URL, el
   backend responde 403 y la pantalla lo dice.
3. "Probar webhook" → toast "Entregado (200, 340 ms)" y en webhook.site
   llega un `ping` con `X-DigiTurno-Signature`.
4. Desde una terminal, con el `.env`:
   ```bash
   curl "$DIGITURNO_API_URL/me" -H "Authorization: Bearer $DIGITURNO_API_KEY" -H "ngrok-skip-browser-warning: 1"
   ```
   → la tarjeta pasa a "En uso — hace un momento" al recargar.
5. Crear un servicio y un profesional por la API (`PUT
   /catalog/services/CE` y `PUT /catalog/professionals/MED-1`; ejemplos en
   `/desarrolladores`; las claves externas todavía no se editan desde el
   panel) y luego una cita para mañana con `professionalKey: "MED-1"`. Debe aparecer en la agenda del panel
   y en webhook.site llegar `appointment.created` **sin** nombre ni
   documento del paciente.
6. Cambia la URL del webhook a `https://httpstat.us/500` (o cualquiera que
   falle), crea otra cita → en "Entregas" aparece PENDING con "próximo
   intento en 1 min" y `lastStatusCode` 500. Pon de vuelta la URL buena y
   pulsa "Reintentar" → pasa a DELIVERED.
7. Rotar llave: confirma, copia la nueva; el `curl /me` con la vieja da 401,
   con la nueva 200.
8. Apagar la conexión → el `curl` da 401 `integration_disabled`; encenderla
   de nuevo.
9. Abre `/desarrolladores` en una ventana de incógnito (sin sesión): carga
   el manifiesto, se ven los 15 comandos con pestañas REST / Webhook /
   WebSocket, los 10 eventos, los permisos, los 19 errores y los límites;
   "Abrir Swagger" y "Descargar OpenAPI" funcionan; el selector curl / JS /
   Python cambia los ejemplos; tema oscuro y móvil se ven bien.
10. Borrar la conexión escribiendo su nombre.

## 8. Archivos sugeridos

- `types/integrations.ts` (sección 2), `api/integrations.ts` (las 9 rutas del
  panel), `api/integration-manifest.ts` (fetch público del manifiesto).
- `pages/settings/integrations/*`: `IntegrationsPage`, `IntegrationCard`,
  `IntegrationFormDialog`, `SecretsDialog`, `DeliveriesDrawer`,
  `DeleteIntegrationDialog`, `scopeLabels.ts`, `eventLabels.ts`.
- `pages/developers/*`: `DevelopersPage`, `Sidebar`, `CodeBlock` (copiar +
  resaltado), `LanguageSwitch`, `CommandCard`, `EventList`, `ErrorsTable`,
  `examples.ts` (generadores curl / JS / Python a partir de un comando del
  manifiesto).

## 9. Orden de trabajo recomendado

1. Tipos + cliente del panel; lista y estado vacío.
2. Crear con el diálogo de secretos (lo más delicado) y el `.env`.
3. Editar, apagar, rotar, borrar.
4. Probar webhook y panel de entregas.
5. Página pública: estructura y manifiesto; luego comandos con ejemplos;
   luego eventos, errores, límites; al final el selector de lenguaje.
6. Prueba final (sección 7) por el túnel.
