# Prompt para el frontend — SPEC-17: equipos bloqueados y cierres que no llegaron

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Implementa tres cosas contra el backend de DigiTurno: la página **"Equipos
bloqueados"** del administrador, el aviso de **cierres que no llegaron** en
"Turnos en curso" y un campo nuevo en **"Siguiente"** de la pantalla del
consultorio.

**URL base de la API:** `https://15a2-2803-b2a0-82-8c76-c035-8c28-e495-ccbb.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en todas las peticiones la
cabecera `ngrok-skip-browser-warning: 1`. Errores con el formato de Nest:
`{ statusCode, message, error }`; muestra siempre `message` (si es un arreglo,
el primero).

## 1. Página "Equipos bloqueados" (personal, JWT)

Sección `blocked-devices` del menú (grupo "Seguridad"). **Solo el rol ADMIN**
la tiene: a un operador nunca le llega, aunque tenga "PIN de médicos". Con
`Authorization: Bearer <jwt del personal>`. Un 403 → "No tienes acceso".

Por qué existe: cuando un médico escribe mal su PIN 4 veces seguidas, su
equipo queda bloqueado 5 minutos. Desde aquí el administrador ve qué equipo
es, a quién se parecían los PIN y lo puede desbloquear antes.

### 1a. Bloqueos de ahora

`GET /blocked-devices` → relee cada 20 segundos mientras la página esté
abierta (y el contador de la campana del menú puede usar la misma ruta).

```json
{
  "blocks": [
    {
      "id": "C9fJo2B-v4e_h6yqF8YPwA",
      "gate": "doctor",
      "ip": "181.50.1.1",
      "from": "2026-12-09T03:18:52.377Z",
      "until": "2026-12-09T03:23:52.374Z",
      "identification": "ANA GÓMEZ",
      "looksLike": "LUIS PÉREZ",
      "device": "Windows 10 · Chrome 130",
      "code": "050D36",
      "network": "probable",
      "location": "Probablemente del negocio"
    }
  ]
}
```

Una tarjeta por bloqueo, el más nuevo arriba:

- Título: `device` y el código del navegador `code` en monoespaciado
  ("Navegador 050D36"). El mismo navegador siempre da el mismo código.
- `location` como etiqueta de color según `network`: `local` (gris, "Red
  local"), `probable` (verde, "Probablemente del negocio"), `outside` (ámbar,
  "Fuera del negocio"), `unknown` (gris).
- "Último en entrar aquí: {identification}" si viene.
- **Pista**: si `looksLike` viene, "Los PIN se parecían al de {looksLike}"
  con una nota pequeña: "Es una pista, no una prueba". Nunca hay PIN.
- "Bloqueado hasta las HH:MM" (hora local) con cuenta regresiva; al llegar a
  cero, quítala de la lista sin esperar a la relectura.
- Botón **Desbloquear** → confirmación "¿Desbloquear este equipo? Podrá
  volver a intentar el PIN de inmediato." → `POST /blocked-devices/{id}/unlock`
  (sin cuerpo) → `200 { "unlocked": true }` (repetirlo responde igual). Quita
  la tarjeta y muestra "Equipo desbloqueado".
  - `404` "Ese bloqueo ya no existe: el equipo ya puede intentarlo." → muestra
    el mensaje y quita la tarjeta.
  - `400` "El aviso de bloqueo no es válido." → no debería pasar; relee.

Lista vacía: "No hay equipos bloqueados."

### 1b. Historial

`GET /blocked-devices/history?hours=72&limit=100` (`hours` 1–168, `limit`
1–200; fuera de rango → `400` "El rango del historial no es válido.").
Selector de rango: 24 h, 72 h (por defecto), 7 días (168).

```json
{
  "hours": 72,
  "history": [
    { "...": "los mismos campos de un bloqueo",
      "unlock": { "by": "Admin S17", "at": "ISO" },
      "enteredAfter": { "name": "ANA GÓMEZ", "at": "ISO" },
      "timesBlocked": 2 }
  ],
  "attempts": [
    { "key": "doctor-050D36", "gate": "doctor",
      "device": "Windows 10 · Chrome 130", "code": "050D36",
      "network": "probable", "location": "Probablemente del negocio",
      "ip": "181.50.1.1", "ipCount": 1,
      "failedAttempts": 8, "firstAttempt": "ISO", "lastAttempt": "ISO",
      "timesBlocked": 2, "blockedNow": true,
      "looksLike": "LUIS PÉREZ", "identification": "ANA GÓMEZ",
      "enteredAfter": null, "unlock": null }
  ]
}
```

Dos pestañas:

- **Bloqueos**: tabla, el más nuevo arriba: fecha y hora (`from`), equipo +
  código, red, pista, "Lo desbloqueó {unlock.by} a las HH:MM" o "Venció
  solo", "Después entró {enteredAfter.name}" (la pista más fiable de quién
  era) y "Bloqueado N veces" si `timesBlocked > 1`.
- **Intentos**: una fila por equipo (usa `key` como clave), ordenada por
  `lastAttempt`: equipo + código, red, última IP (y "+N IP" si `ipCount > 1`),
  `failedAttempts` intentos, primero/último, veces bloqueado, etiqueta roja
  "Bloqueado ahora" si `blockedNow`, pista, identificación y "Después entró".
  Encima, un filtro local (sin pedir nada nuevo): buscar por código o IP
  (máx. 45 caracteres, sin distinguir mayúsculas).

Todo vive en memoria del servidor: tras un reinicio el historial sale vacío.
Pon una línea gris al pie: "El historial se borra si el servidor se reinicia."

## 2. "Turnos en curso": cierres que no llegaron (personal, JWT)

Sección `tickets`. Arriba de la página, un aviso ámbar si hay alguno:

`GET /tickets/unrecorded-closes` (relee cada 30 s)

```json
{ "notices": [
  { "ticketId": "uuid", "code": "C-007", "type": "attended",
    "queuedAt": "ISO", "professional": "ANA GÓMEZ", "office": "CONS 01" }
] }
```

Texto por aviso: "{office} · {professional}: el turno **{code}** se marcó como
{type === 'attended' ? 'atendido' : 'no se presentó'} a las HH:MM
(`queuedAt`), pero el cierre no llegó por un corte de conexión. Revísalo con
el médico." Botón **Ya lo revisé** → `DELETE /tickets/unrecorded-closes/{ticketId}`
→ `{ "dismissed": true }` y lo quitas. Sin avisos, no muestres nada.

## 3. Consultorio: "Siguiente" cuenta lo pendiente (token del médico)

Si la pantalla del consultorio guarda "Atendido" / "No se presentó" en una
cola local cuando no hay red (y los reenvía solos al volver), manda lo que
siga en la cola con **"Siguiente"**:

`POST /doctor/tickets/next`

```json
{ "openTicketId": "uuid-o-null",
  "pendingCloses": [
    { "ticketId": "uuid", "type": "attended", "queuedAt": "2026-12-09T14:02:11.000Z" }
  ] }
```

- `type`: `attended` o `absent`. `queuedAt`: cuándo se encoló (ISO, máx. 40
  caracteres). Máximo **50**; más → `400` sin llamar a nadie. Sin cola, omite
  el campo o manda `[]`.
- No lleves en la cola nombre ni documento del paciente: solo esto.
- No cambia la respuesta de "Siguiente". Si un cierre lleva 10 minutos sin
  entrar, el administrador lo verá en "Turnos en curso"; cuando por fin entra,
  el aviso desaparece solo.

## Prueba final

1. En una pestaña privada abre la entrada del médico y escribe mal el PIN 4
   veces → "Demasiados intentos en este equipo…".
2. Como administrador, en "Equipos bloqueados" aparece la tarjeta con tu
   navegador y su código; si los PIN se parecían al de un médico, sale su
   nombre. Desbloquéalo → en la pestaña privada el PIN correcto entra.
3. En Historial → Bloqueos: "Lo desbloqueó {tú}" y "Después entró {médico}".
   En Intentos: la fila de ese navegador con 4 intentos.
4. Con un operador (aunque tenga "PIN de médicos"): la sección no aparece y la
   ruta da 403.
5. En el consultorio, con un paciente en atención, simula una cola con su
   turno y un `queuedAt` de hace 11 minutos y pulsa "Siguiente": en "Turnos en
   curso" aparece el aviso. Márcalo "Atendido" desde el consultorio (o pulsa
   "Ya lo revisé") → el aviso desaparece.
