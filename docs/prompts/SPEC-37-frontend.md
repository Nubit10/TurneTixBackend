# Prompt para el frontend — SPEC-37: Entrar sin el código del negocio

> **Estado del backend:** SPEC-37 está **implementada y verificada**. Se puede
> probar por el túnel (`docs/NGROK.md`; cabecera `ngrok-skip-browser-warning: 1`).
> Spec completa: `docs/specs/SPEC-37-entrar-sin-codigo-del-negocio.md`.

Este prompt **se suma** a `SPEC-30-31-frontend.md` (salas y televisores) y a
`SPEC-15-frontend.md` / SPEC-14 (entrada del médico). Solo cambia lo que se
dice aquí.

## 0. Qué cambia, en una frase

- **Televisor:** ya no se escribe nada en él. Muestra un **código de 6
  dígitos + QR** que se renueva solo cada 10 minutos; el administrador lo
  escribe (o escanea el QR) en el panel y el TV entra solo a la cartelera.
- **Médico:** entra **solo con su PIN** `AAA-999999` (3 letras + 6 dígitos).
  Ya no hay campo "código del negocio".

## 1. Televisor sin vincular (`/tv`, público)

Cuando el TV no tiene token, o el token responde 401 con
`code: 'screen_unlinked'`:

```
POST /api/screens/pairing           (cabecera X-Device-Id, la misma de siempre)
→ 201 { pairingId: uuid, code: "482193", expiresAt: ISO, secret: string }
→ 429 con Retry-After (más de 10 códigos en 15 min desde ese TV)

GET /api/screens/pairing/:pairingId (cabecera X-Pairing-Secret: <secret>)
→ { status: 'waiting', expiresAt }
→ { status: 'expired' }                 → pide otro código (POST) sin avisar
→ { status: 'linked', token, screen: { id, name, roomName, floor } }  ← UNA sola vez
→ 404                                   → pide otro código (POST)
```

- Guarda `pairingId` y `secret` **solo en memoria** (no en localStorage).
- Pregunta **cada 3 s** (D4). Con `linked`: guarda `token` como hoy
  (el mismo token de siempre, no vence) y pasa a la cartelera.
- Pantalla: el código enorme partido en dos (`482 193`), el QR al lado, el
  texto "Abre el panel de DigiTurno → Salas → Vincular televisor" y la cuenta
  atrás hasta `expiresAt`. **Al vencer, pide otro código solo**, sin
  parpadeo (pide el nuevo un poco antes y cambia el número cuando llegue).
- Si se pierde la red, al volver pide un código nuevo.
- El QR lo arma el frontend con **su propia dirección**:
  `<origen del frontend>/televisores/vincular?codigo=482193`.
- Antes de vincular no se sabe el negocio: logo y nombre de **DigiTurno**.
- `POST /screens/link` (código del negocio + PIN de 3 dígitos) **sigue hasta
  el 2026-12-28** y después responde **410**. Quita esa pantalla del TV.

## 2. Panel → Salas (sección `screens`)

**Vincular un televisor nuevo** (botón "Vincular televisor" en cada sala):

```
POST /api/rooms/:roomId/screens/pair
{ code: "482193", name: "TV entrada", showAll?: boolean, coverage?: CoverageDto[], presentation?: ... }
→ 201 { screen: RoomScreen, device: { agent: string|null, ip: string|null, linkedAt: ISO } }
```

Mismo cuerpo que `POST /rooms/:id/screens` más `code`. Crea el TV y le
conecta el aparato del código. Si el nombre está repetido (400) **el código no
se gasta**: corrige el nombre y vuelve a enviar.

**Cambiar el aparato de un TV que ya existe** ("Cambiar aparato"):

```
POST /api/screens/:screenId/pair   { code: "482193" }
→ 200 { screen: RoomScreen, device: { agent, ip, linkedAt } }
```

El aparato anterior queda desvinculado al instante (le llega
`screen.unlinked` y su token deja de servir).

**Errores (los dos):**
- 400 `Ese código no existe o ya venció. Escribe el que muestra el televisor ahora.`
- 429 con `Retry-After` tras 10 códigos equivocados en 15 min (por usuario).
- 404 sala o televisor de otro negocio.

**Campo del código:** 6 casillas grandes, solo dígitos, que aceptan pegar
`482 193` o `482-193` (el backend también los acepta), autoavance.
Muestra `device.agent` / `device.ip` en la confirmación ("Vinculaste: Chrome
en Android TV, 190.x.x.x").

**Ruta del QR** `/televisores/vincular?codigo=482193`: si no hay sesión, al
login y de vuelta; con sesión, el código ya puesto y solo elegir **sala +
nombre** (o un TV existente para "Cambiar aparato").

El PIN de 3 dígitos de cada TV (`pin` en `RoomScreen`) sigue existiendo
solo para la transición: escóndelo o márcalo "solo para TV viejos".

## 3. Médico: entrar solo con su PIN

```
POST /api/doctor/session   { pin: "JPG-482193" }   (X-Device-Id como hoy)
→ 201 {
    token,
    professional: { id, name },
    business: { id, name, code, logoUrl: string|null }   ← NUEVO
  }
→ 401 "PIN incorrecto. Te quedan N intentos."
→ 429 con Retry-After:
    "Demasiados intentos en este equipo…"   (4 fallos seguidos, 5 min)
    "Demasiados intentos desde esta red…"   (10 fallos de la IP en 15 min, 15 min)
→ 400 si el médico no atiende hoy (como antes)

GET /api/doctor/session/lock          ← ya SIN businessCode
→ { blockedUntil: ISO | null }
```

- **Un solo campo "Tu PIN"**: acepta `jpg482193`, `JPG-482193`,
  `JPG 482193`. Pon las letras en mayúscula mientras escribe y el guion solo
  tras la 3.ª letra. Teclado: letras para las 3 primeras, números después.
- **Sin campo de código del negocio.** Antes de entrar, logo y nombre de
  DigiTurno; después, los de `business`.
- **Transición hasta el 2026-12-28:** un médico con PIN viejo (6 dígitos)
  entra mandando además `businessCode`. Si el campo trae solo 6 dígitos,
  muestra debajo "¿Tienes un PIN viejo? Escribe el código del hospital" y
  manda `{ pin, businessCode }`. Con PIN nuevo, `businessCode` se ignora.

## 4. Panel → PIN de médicos

```
GET /api/professional-pins
→ [{ ..., pin: { isActive, format: 'v1' | 'v2', value: "JPG-482193" | "482913" | null } }]

POST /api/professionals/:id/pin      → { pin: "JPG-482193", format: 'v2' }   (sortear)
POST /api/professional-pins/upgrade  → { upgraded: number }   ← "Generar los PIN nuevos"
PUT  /api/professionals/:id/pin      → 410 "Los PIN ahora los genera el sistema."
```

- Quita "Escribir PIN a mano".
- Marca los `format: 'v1'` con "Cambiar al PIN nuevo" y pon arriba el botón
  **"Generar los PIN nuevos"** (confirma antes: cierra la sesión de esos
  médicos y su PIN viejo deja de servir).
- Muestra el PIN con guion y un botón "Imprimir".

## 5. Prueba final (por el túnel)

1. Abre `/tv` en una pestaña sin token: ves un código de 6 dígitos y su QR.
2. En el panel (admin.prueba), Salas → "Vincular televisor", escribe el
   código y un nombre: en ≤ 3 s la pestaña del TV pasa sola a la cartelera.
3. En otra pestaña sin token, pide código y úsalo en "Cambiar aparato" de ese
   TV: la primera pestaña vuelve a la pantalla del código.
4. Escribe un código inventado: 400 con el mensaje de arriba.
5. PIN de médicos → "Generar los PIN nuevos"; copia el de un médico que
   atienda hoy y entra en la pantalla del médico escribiéndolo en minúsculas
   y sin guion: entra y ves el logo/nombre del negocio.
