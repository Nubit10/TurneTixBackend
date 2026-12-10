# Prompt para el frontend — SPEC-22: voz del llamado

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Añade la **voz del llamado**: cuando el médico llama, la sala oye
"María López, consultorio número 3.". **El servidor arma el texto**; el
televisor y la pantalla del personal solo lo **dicen** con su propia voz
(Android TTS o `speechSynthesis` del navegador, en español). Más adelante
(SPEC-23) el servidor también dará el audio; por ahora, voz del equipo.

**URL base de la API:** `https://fc79-2803-b2a0-82-8c76-78a6-14a9-535e-8b03.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1`. Los errores traen `message` en
español: muéstralo tal cual.

## 1. Tipos

```ts
type VoicePiece = 'patient' | 'code' | 'office' | 'service' | 'professional' | 'program' | 'specialty';

interface VoiceSettings {
  enabled: boolean;
  pieces: VoicePiece[];             // en orden, sin repetir, al menos 1
  nameFormat: 'short' | 'full';     // short = primer nombre + primer apellido
  speed: number;                    // 0.6 – 1.6
  volume: number;                   // 0 – 1
  bell: boolean;                    // "tin tin" antes de hablar
  gender: 'female' | 'male';
  officePhrase: string;             // ≤ 80, con {number}. Vacía = la de partida
  officePhraseByService: Record<string /* serviceId */, string>; // ≤ 80 c/u; opcional por servicio
  officeSaidAs: Record<string /* officeId */, string>;           // ≤ 40 c/u: "7" o "ruta materna"
}

interface VoicePreviews {
  example: string;                  // con datos de ejemplo (nunca de un paciente)
  byService: Record<string, string>; // un ejemplo por servicio activo
  byOffice: Record<string, string>;  // cómo se dice cada consultorio activo
}

interface CallVoice {               // lo que se dice
  id: string;                       // identidad del llamado
  text: string;
  volume: number;
  bell: boolean;
  gender: 'female' | 'male';
  speed: number;
}
```

## 2. Ajustes → "Voz del llamado"

Todas con `Authorization: Bearer <jwt del personal>` y la sección
`settings` (sin ella → 403).

### `GET /settings/voice` → `VoiceSettings & { version, pieceOptions, previews }`

De partida: encendida, `['patient','office']`, `short`, velocidad 1,
volumen 1, sin campana, mujer, `"consultorio número {number}"`.

Pantalla:

- Interruptor **Voz encendida**.
- **Qué se dice y en qué orden**: lista ordenable de `pieces` (arrastrar,
  quitar, botón "+" con las que faltan de `pieceOptions`). Nombres: Nombre
  del paciente, Turno, Consultorio, Servicio, Médico, Programa, Especialidad.
  Explica bajo la lista: "Si falta el nombre se dice el turno; si el médico
  no tiene un solo programa (o especialidad), se dice el servicio".
- **Nombre**: corto / completo. **Voz**: mujer / hombre. **Velocidad** y
  **Volumen** (deslizadores). **Campana antes de hablar**.
- **Frase del consultorio** (general) con la ayuda "`{number}` es el número
  del consultorio". Debajo, "Frase para un servicio" (opcional): servicio
  (`GET /services`) + frase; ejemplo "consultorio número {number},
  odontología".
- **Cómo se dice cada consultorio**: tabla de consultorios
  (`GET /offices`) con un campo opcional: un número ("7") reemplaza el
  número en la frase; un texto ("ruta materna") se dice tal cual. Al lado,
  `previews.byOffice[officeId]`.
- **Vista previa** (ver abajo) y botones **Guardar** y **Probar en los TV**.

### `PUT /settings/voice` — cuerpo `VoiceSettings & { version }` → igual que GET

Manda el objeto entero con la `version` que leíste. 409 = otro
administrador guardó antes: recarga. 400 con mensaje (piezas vacías o
repetidas, frase larga, servicio o consultorio que ya no existe: "Recarga
la página."). Al guardar, todas las pantallas reciben `settings.changed`.

### `POST /settings/voice/preview` — cuerpo `VoiceSettings` (sin `version`) → `{ previews }`

Lo que se diría **con lo que hay en pantalla, sin guardar**. Llámala con
un retardo (~400 ms) cada vez que cambie algo y pinta `previews.example`
grande y `previews.byService` en una lista ("Odontología: …"). También
puedes decir `previews.example` con la voz del navegador en un botón ▶.

### `POST /settings/voice/test` — cuerpo `VoiceSettings` (sin `version`) → `{ ok: true }`

"Probar en los TV": manda a **todos** los televisores y pantallas del
personal del negocio un `voice.test` con el ejemplo y la configuración en
pantalla (aunque la voz esté apagada o sin guardar). No deja datos de
pacientes.

## 3. Televisor y pantalla del personal: decir el llamado

En el canal en vivo (`/screens/stream` en el televisor, `/realtime/stream`
en el personal):

```ts
{ type: 'ticket.called', slot, repeated, voice?: CallVoice } // voice solo si la voz está encendida
{ type: 'voice.test', voice: CallVoice }                     // nuevo
```

Y en la foto (`GET /screens/board`, `GET /tickets/board`) cada casilla con
código trae **`voiceId`** (sin texto): es el `voice.id` de su último
llamado.

Reglas:

1. Con `ticket.called.voice`: si `voice.bell`, suena la campana y luego
   dice `voice.text` con `rate = speed`, `volume`, y una voz `es-*` del
   género pedido si el equipo la tiene (si no, cualquier `es-*`; si no hay
   español, solo la campana).
2. **No repetir**: guarda los `voice.id` ya dichos (en memoria y en
   `localStorage`, los últimos ~200). Si llega uno ya dicho, no lo digas.
   Al cargar la foto, marca como dichos todos los `voiceId` de sus casillas:
   así recargar o reconectar **no** vuelve a decir llamados viejos. Repetir
   el llamado trae otro `id`: se dice otra vez.
3. **Cola**: uno a la vez, en orden. Si un llamado espera más de ~20 s sin
   decirse, descártalo (ya es viejo).
4. `voice.test` se dice **siempre** (no lo marques ni lo filtres), con su
   propia configuración.
5. Sin `voice` en `ticket.called` (voz apagada): como hoy, solo la campana
   si `settings.soundEnabled`.
6. Si en el navegador hay varias pantallas abiertas, que hable solo una
   (por ejemplo, la que tenga el foco o un `BroadcastChannel` que elija una).
7. Navegador: `speechSynthesis` necesita un primer toque del usuario; pon un
   botón "Activar sonido" si aún no lo hubo.

**Privacidad:** el nombre del paciente viaja en `voice.text` solo si la voz
lo dice; `slot.patientName` sigue dependiendo de la columna Paciente de la
cartelera. No guardes ni registres `voice.text`.

## Prueba final

1. En Ajustes → Voz, cambia a "Turno, Consultorio, Servicio": la vista
   previa cambia sin guardar. Guarda; recarga y sigue igual.
2. Pon en Odontología la frase "consultorio número {number}, odontología" y
   en un consultorio sin número el texto "sala rosa": míralos en la vista
   previa.
3. "Probar en los TV": suena en el televisor y en la pantalla del personal.
4. Llama un turno desde el consultorio: el televisor lo dice una vez.
   Recarga el televisor: **no** lo repite. "Repetir" en el consultorio: lo
   dice otra vez.
5. Apaga la voz y llama: solo la campana (si el sonido está encendido).
