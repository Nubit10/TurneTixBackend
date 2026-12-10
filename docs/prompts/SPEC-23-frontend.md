# Prompt para el frontend — SPEC-23: audio de la voz desde el servidor

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Con SPEC-22 el televisor ya **dice** el llamado con su propia voz
(`voice.text`). Ahora el **servidor genera el audio** con una voz neuronal
(Piper): todas las salas oyen la misma voz, aunque el Android no tenga voz en
español. La voz propia del equipo queda **de respaldo**.

**URL base de la API:** `https://e9e3-2803-b2a0-82-8c76-7dc1-9051-c28a-223d.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1`. Los errores traen `message` en
español: muéstralo tal cual.

## 1. Pedir el audio de un llamado

Nada cambia en el canal: `ticket.called.voice` y `voice.test` ya traen
`voice.id`. Con ese id:

| Quién | Ruta | Auth |
| --- | --- | --- |
| Televisor vinculado | `GET /screens/voice/:id` | `Authorization: Bearer <token del TV>` |
| Pantalla del personal (cartelera, Ajustes) | `GET /tickets/board/voice/:id` | Bearer del usuario |

Respuesta **200**: bytes de audio. El `Content-Type` dice el formato
(`audio/mpeg`, `audio/ogg` o `audio/wav`; en local sale `audio/wav`).
Reprodúcelo con `voice.volume` (0–1) y, si `voice.bell`, la campana antes.

Como la ruta pide Bearer, **no** sirve `<audio src="…">` directo: usa
`fetch` con la cabecera, `blob()`, `URL.createObjectURL(blob)` y
`new Audio(url)` (en Android, el reproductor que ya uses, con el archivo o
los bytes). Libera la URL (`URL.revokeObjectURL`) al terminar.

| Código | Qué hacer |
| --- | --- |
| 200 | Reproducir el audio. |
| 503 | La voz del servidor no está instalada o falló: **di `voice.text` con tu voz** (lo de SPEC-22), sin reintentar. |
| 404 | El llamado ya no está (vence a los 10 min o cambió el día): di `voice.text` con tu voz. |
| 400 / 401 / 403 | Error de programación o sesión: di `voice.text` con tu voz y registra el error. |
| Sin respuesta en **9 s** | Corta la petición (`AbortController`) y di `voice.text` con tu voz. |

Reglas que siguen igual que en SPEC-22: no repitas un `voice.id` que ya
sonó (la foto trae `voiceId` en cada casilla para saber qué ya se dijo);
`voice.test` suena siempre. Los llamados van **en cola**: no hables dos a la
vez. Pide el audio en cuanto llega el evento, aunque haya otro sonando: el
servidor lo tiene casi siempre listo (lo prepara cuando el paciente llega).

## 2. Ajustes → Voz del llamado

`GET /settings/voice` trae un campo nuevo, **solo de lectura**:

```ts
serverVoice: {
  available: boolean;                 // hay voz del servidor
  format: 'mp3' | 'opus' | 'wav';
  genders: Array<'female' | 'male'>;  // voces disponibles
}
```

- **No lo mandes de vuelta** en `PUT /settings/voice` ni en `preview`,
  `test` o `listen` (igual que `version` fuera del PUT, `previews` y
  `pieceOptions`): el servidor responde 400 "property serverVoice should not
  exist".
- Si `available` es `false`, muestra un aviso: "La voz del servidor no está
  instalada; cada televisor usa la suya."

**Botón "Escuchar"** (oír la voz en el navegador del administrador, no en los
TV), con la configuración que está en pantalla aunque no esté guardada:

```
POST /settings/voice/listen            cuerpo: VoiceSettings (sin version)
POST /settings/voice/listen?officeId=<uuid>   → el ejemplo dicho en ese consultorio
```

Responde los bytes del audio (`Cache-Control: no-store`). Úsalo con `fetch`
+ `blob()` como arriba. Errores: 400 (ajustes inválidos, o consultorio que no
existe: "Ese consultorio no existe. Recarga la página."), 403 (sin Ajustes),
**503** → avisa "La voz del servidor no está disponible" y, si quieres, dilo
con `speechSynthesis`. Pon el botón "Escuchar" también en cada fila de
"cómo se dice cada consultorio" (con `officeId`).

## 3. Prueba final (por el túnel)

1. Ajustes → Voz del llamado: se ve que la voz del servidor está disponible.
   "Escuchar" suena en el navegador; "Escuchar" en una fila de consultorio
   suena con ese consultorio.
2. "Probar en los TV": el televisor reproduce el audio del servidor (no la
   voz de Android).
3. Registrar la llegada de un paciente y que el médico lo llame: el
   televisor y la cartelera del personal suenan con la voz del servidor, casi
   sin espera. Repetir el llamado vuelve a sonar.
4. Respaldo: con la URL del audio forzada a un id inventado (404) o cortando
   la red del audio, el televisor dice el texto con su propia voz.
