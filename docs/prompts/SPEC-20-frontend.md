# Prompt para el frontend — SPEC-20: televisores

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Conecta los **televisores de la sala** al backend de DigiTurno. El
administrador crea un PIN de 3 dígitos; cada televisor se vincula **una vez**
con el código del negocio y ese PIN, guarda su token y desde ahí muestra la
cartelera en vivo sin volver a pedir nada, hasta que lo desvinculen.

Son dos pantallas: el panel **Televisores** del administrador y la **app del
televisor** (la cartelera a pantalla completa). La cartelera se pinta igual
que en SPEC-19 (`slots`, `settings`, `now`); aquí solo cambia de dónde sale.

**URL base de la API:** `https://fc79-2803-b2a0-82-8c76-78a6-14a9-535e-8b03.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1`.

## 1. Panel "Televisores" (administrador, sección `screens`)

Con `Authorization: Bearer <jwt del personal>`. Sin la sección → 403.

### `GET /screens`

```json
{
  "screens": [
    {
      "id": "…", "name": "Televisor 2", "createdAt": "2026-12-09T16:30:00.000Z",
      "lastConnectionAt": "2026-12-09T16:41:12.000Z", "appVersion": "1.2.3",
      "connected": true
    }
  ],
  "pin": { "pin": "482", "createdAt": "2026-12-09T16:20:00.000Z" }
}
```

- Del más nuevo al más viejo. `connected`: tiene el canal abierto **ahora**
  (es una foto: el panel la vuelve a pedir al pulsar "Actualizar" o tras
  cada acción, no por su cuenta).
- `pin: null` → todavía no hay PIN: muestra "Crear PIN".
- Muestra el PIN grande: el administrador lo dicta a quien está frente al
  televisor, junto con el **código del negocio**.

### `POST /screens/pin`

Crea o cambia el PIN (lo sortea el sistema). Responde `{ pin, createdAt }`.
Avisa antes de cambiarlo: **los televisores ya vinculados siguen**, pero el
PIN viejo ya no vincula nuevos.

### `PATCH /screens/:id` `{ "name": "Sala de espera 1" }`

Responde el televisor. 400 si el nombre queda vacío o pasa de 60 letras;
404 "Ese televisor ya no está vinculado. Vuelve a cargar la lista.".

### `DELETE /screens/:id`

Responde `{ ok: true }`. El televisor se apaga **en el acto**: recibe
`screen.unlinked` y vuelve a la pantalla del PIN. Pide confirmación antes.
404 igual que arriba.

Un televisor que se equivocó 4 veces seguidas aparece en el panel
**Equipos bloqueados** (SPEC-17) con `gate: "screen"`: muéstralo como
"Televisor" y deja desbloquearlo con el mismo botón de siempre.

## 2. La app del televisor

### Identidad del equipo

Al primer arranque genera un id al azar (8–100 caracteres `A-Za-z0-9_-`),
guárdalo en `localStorage` y mándalo siempre en la cabecera `X-Device-Id`
en la pantalla del PIN. Sirve para frenar a quien prueba PINes en ese
equipo.

### Pantalla del PIN

- Dos campos: **código del negocio** (texto) y **PIN** (3 dígitos, teclado
  numérico grande: se escribe con el control remoto).
- Al abrirla: `GET /screens/link?businessCode=<código>` con `X-Device-Id`.
  Responde `{ blocked: false }` o
  `{ blocked: true, until, message }`: si está bloqueado, muestra `message`
  y una cuenta atrás hasta `until`, con el botón deshabilitado.
- Vincular: `POST /screens/link` `{ businessCode, pin }` con `X-Device-Id`.
  - **201** `{ token, name }` → guarda `token` en `localStorage` y pasa a la
    cartelera. Muestra `name` unos segundos ("Este es el Televisor 3").
  - **401** → muestra el mensaje tal cual ("PIN incorrecto. Revisa el número
    con el administrador (menú Televisores)."). Es el mismo para un código
    de negocio que no existe: no lo distingas.
  - **429** → bloqueado: muestra el mensaje y espera los segundos de la
    cabecera `Retry-After`.

### La cartelera

Con `Authorization: Bearer <token del televisor>`:

- `GET /screens/board` → `{ slots, settings, now }`, **exactamente** como
  `GET /tickets/board` de SPEC-19. Reutiliza el mismo componente de
  cartelera.
- `GET /screens/stream` → el canal en vivo, **igual que SPEC-18**: cliente
  SSE sobre `fetch` (no `EventSource`), `Last-Event-ID` al reconectar,
  reconexión silenciosa cada 4–6 minutos, conexión muerta a los 65 s sin
  mensajes. Qué hacer con cada aviso: la tabla de SPEC-19 (pinta la casilla
  de `ticket.called`, pide la foto con lo demás).
- Si la app es la APK, agrega `TurnosTV/<versión>` al `User-Agent`: así el
  panel muestra qué versión corre cada televisor.

### Cuándo vuelve al PIN

Borra el token y vuelve a la pantalla del PIN si:

- llega el mensaje de control `{ "type": "screen.unlinked" }` por el canal
  (**no reconectes**), o
- cualquier petición responde **401** con `code: "screen_unlinked"`.

Cualquier otro error (red caída, 5xx, 503 del canal lleno con
`Retry-After`): **no** borres el token; sigue mostrando la última cartelera y
reintenta.

### Versión de la app (opcional, para la APK)

`GET /screens/app-version` (pública) → `{ versionCode, version, url }`.
Consúltala una vez al arrancar: si `versionCode` es mayor que el de la app
instalada, avisa que hay que actualizar (y descarga `url` si termina en
`.apk`). Hoy responde `versionCode: 0` (nada publicado).

## Prueba final (por el túnel)

1. Como `admin`, abre Televisores: sin PIN → "Crear PIN". Créalo.
2. En otra ventana (el "televisor"), escribe `hospital-chinu` y el PIN →
   pasa a la cartelera y el panel lo muestra conectado.
3. Llama a un paciente desde un consultorio: la cartelera del televisor lo
   muestra sola.
4. Escribe 4 PIN malos en una tercera ventana → queda bloqueada con cuenta
   atrás; aparece en Equipos bloqueados como televisor y se puede
   desbloquear.
5. Renombra el televisor; luego desvincúlalo: su ventana vuelve al PIN en
   el acto.
