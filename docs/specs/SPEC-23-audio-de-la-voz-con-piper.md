# SPEC-23 — Audio de la voz: el servidor genera lo que dice la sala (Piper)

Estado: verificada (2026-12-09, v2; aprobada el 2026-12-09 con D1–D3 como se recomendaron).

> v2 (al implementar, sin cambiar el alcance): la ruta del personal es
> `GET /tickets/board/voice/:id` (junto a la cartelera, con sus mismas
> secciones + `settings`), no `/board/voice/:id`. Regla 8: se precalientan
> los **3 primeros** de la fila del médico cada vez que su fila cambia
> (`queue.changed`: llegada, traslado) y tras cada llamado; no cada llegada
> suelta. Regla 10: la frase de prueba se precalienta al cambiar la voz, **no
> al arrancar**: con muchos negocios, la cola de baja prioridad se llenaba de
> frases que nadie prueba y tapaba a los pacientes. El modelo va fijado a la
> etiqueta `v1.0.0` de `rhasspy/piper-voices`: en `main` lo reentrenaron
> (2026-11-17) con fonemas que Piper `2023.11.14-2` no lee. La caché lleva el
> negocio en la clave (cada negocio vacía la suya). Los textos nunca van al
> log (llevan nombres).

Alcance: módulo 10, parte 2/2. El servidor convierte en audio el texto que
SPEC-22 ya arma (`ticket.called.voice`, `voice.test`) con **Piper** (voz
neuronal, sin internet), lo guarda un rato y lo entrega al televisor y a la
pantalla del personal por el `voice.id`. Si Piper no está, la ruta contesta
503 en el acto y el televisor sigue con su propia voz (como hoy con SPEC-22).
Incluye "Escuchar" en Ajustes y las variables e instrucciones para la VPS.

Monolito: `lib/voz/{servidor,llamados,piper,proceso,turnero,cache-de-audio,codificador,wav,precalentado,voz-en-memoria,acceso}.ts`
(`piper-vivo`, `reserva-de-piper`, `temporales`, `tiempos`: ver D2),
`app/api/pantallas/voz/[id]/route.ts`, `app/api/pantallas/voz/prueba/audio/route.ts`,
`deploy/instalar-voz.sh`, `docs/vps-paso-a-paso.md` ("La voz del llamado").
Pruebas: `tests/{voz-piper,voz-proceso,voz-precalentado,voz-cache-del-dia,voz-llamado-sin-esperas,voz-demostracion,instalar-voz-script}.test.mjs`.

## Problema

Con SPEC-22 cada televisor dice el llamado con la voz que tenga instalada:
un Android sin voz en español queda mudo o habla con acento inglés, y dos
salas oyen voces distintas. El monolito resolvió esto generando el audio en
la VPS con un modelo fijo: todas las salas oyen la misma voz.

## Solución

```
Médico llama ─► ticket.called { voice: { id, text, … } } ─► canal
                     │ (mismo instante, antes de avisar a los TV)
                     ▼
              VoiceRegistry.remember(businessId, id, { text, speed, gender })
              VoiceEngine.generate(text)  ← empieza ya, prioridad "llamado"
TV ─► GET /screens/voice/:id ─► registro (espera ≤ 400 ms) ─► caché / Piper ─► audio
      503 sin Piper → el TV usa su voz · 404 id desconocido o vencido
Llegada ─► VoiceEngine.warm(text)  ← prioridad baja; al llamar ya está hecho
```

### Modelo de datos

Sin tablas. Todo en memoria del proceso (un solo proceso, como el canal de
SPEC-18):

- **Registro de llamados** por negocio: `voice.id → { text, speed, gender }`,
  tope 300 por negocio, vence a los 10 min, se vacía al cambiar el día. Lleva
  el nombre del paciente: nunca va a disco.
- **Caché de audio**: clave = hash(texto + modelo + velocidad), tope 32 MB,
  vida 15 min (lo precalentado vive hasta el cambio de día o hasta que lo
  saque el tope). Se vacía al cambiar el día.

### Contrato de API

| Verbo | Ruta | Quién | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/screens/voice/:id` | Televisor vinculado (Bearer de SPEC-20) | bytes del audio (`audio/mpeg`, `audio/ogg` o `audio/wav`), `Cache-Control: private, max-age=600` | 400 id mal formado, 401, 404 no está o venció, 503 sin voz del servidor |
| GET | `/tickets/board/voice/:id` | Personal con `tickets`, `display`, `open-screen`, `arrivals` o `settings` | igual | igual + 403 |
| POST | `/settings/voice/listen?officeId=` | Sección `settings` (solo ADMIN) | `VoiceSettings` en el cuerpo (sin guardar) → audio del ejemplo (con `officeId`, el ejemplo en ese consultorio), `Cache-Control: no-store` | 400, 403, 503 |

`id`: `^[A-Za-z0-9_-]{1,64}$`. El id de otro negocio responde 404 (el
registro es por negocio).

`GET /settings/voice` (SPEC-22) gana un campo de solo lectura:

```ts
serverVoice: {
  available: boolean;                  // hay Piper y al menos un modelo
  format: 'mp3' | 'opus' | 'wav';      // wav si no hay ffmpeg
  genders: Array<'female' | 'male'>;   // los que tienen modelo propio o el común
}
```

Sin cambios en los eventos: `ticket.called.voice` y `voice.test` ya traen el
`id` que el televisor pide.

### Variables (`.env.template`)

```
PIPER_BIN=               # ruta del ejecutable; vacío = sin voz del servidor
PIPER_MODEL=             # modelo .onnx común (su .onnx.json al lado)
PIPER_MODEL_FEMALE=      # opcional: modelo de la voz de mujer
PIPER_MODEL_MALE=        # opcional: modelo de la voz de hombre
VOICE_FORMAT=mp3         # mp3 (por defecto) u opus; solo si hay ffmpeg
FFMPEG_BIN=ffmpeg        # se detecta al arrancar; si falla, WAV
```

### Reglas de negocio

**Quién oye**

1. El audio lleva el nombre del paciente: nunca por una ruta pública. Solo
   el televisor vinculado del negocio o el personal con la cartelera o los
   ajustes. Ni el nombre ni el texto van en la URL: solo el `id`.

**Apuntar y generar**

2. Al publicar `ticket.called` con `voice` (y `voice.test`), el servidor
   apunta el texto en el registro **antes** de avisar a los canales y
   empieza a generar el audio. Sin Piper no se apunta nada (no se guardan
   nombres que nadie pedirá).
3. Si el televisor pide un id que aún no está, se le espera hasta 400 ms; si
   no aparece, 404.
4. Veinte televisores pidiendo el mismo audio lo generan **una vez** (una
   sola generación en marcha por clave).
5. Como mucho 2 Piper a la vez en todo el servidor (todos los negocios); los
   llamados pasan antes que lo precalentado, y lo precalentado nunca ocupa
   los dos puestos. Un Piper que pasa de 10 s se mata y esa petición
   responde 503 (el televisor ya cayó a su voz).
6. La velocidad va a Piper como `--length_scale = 1 / speed`. El modelo sale
   del género (`PIPER_MODEL_FEMALE`/`MALE`, o `PIPER_MODEL`). El género y la
   velocidad son los del momento del llamado (van en el registro).
7. Con ffmpeg el audio sale en MP3 de 48 kbps (u Opus 24 kbps con
   `VOICE_FORMAT=opus`); sin ffmpeg, o si una conversión falla, en WAV. La
   voz nunca depende de ffmpeg.

**Precalentar** (lo que hace que el audio llegue a tiempo)

8. (v2) Cuando cambia la fila de un médico (`queue.changed`: la llegada de
   SPEC-13, un traslado) se generan, con prioridad baja, los textos de sus 3
   primeros con el consultorio que el médico tiene hoy en la cartelera. Al llamar, si el
   texto es el mismo, el audio ya está; si cambió (otro consultorio), se
   genera en el momento: nunca suena un consultorio viejo.
9. Tras cada llamado, se precalienta el del **siguiente** en la fila de ese
   médico, desde el consultorio desde el que acaba de llamar.
10. (v2) La frase de "Probar en los TV" con la voz guardada queda
    precalentada al cambiar los ajustes (`settings.changed`); no al arrancar.
11. Precalentar nunca falla hacia quien lo pidió: la llegada y el llamado no
    dependen de la voz.

**El día y los ajustes**

12. `day.changed`: se vacían el registro y la caché de cada negocio (nada de
    ayer con nombres queda en memoria).
13. Al apagar el servidor no queda ningún Piper vivo.

**Escuchar**

14. `listen` devuelve el audio del ejemplo (SPEC-22, sin datos de pacientes)
    con la voz que el administrador tiene en pantalla; con `officeId`, el
    ejemplo dicho en ese consultorio. No pasa por el registro ni adelanta a
    un llamado. 503 sin Piper: el navegador usa su propia voz.

Decisión resuelta D1: **¿cómo se verifica aquí, si esta máquina no tiene
Piper?** (a) **Recomendada:** descargar Piper `2023.11.14-2` para Windows y
el modelo `es_MX-ald-medium` (MIT, ~60 MB) en una carpeta **fuera del
repo** (`D:\MVPs\DigiTurno\piper\`), con la sha256 comprobada, y probar en
vivo con audio real; las unitarias usan un lanzador falso. (b) Solo
unitarias con lanzador falso aquí, y la prueba real en la VPS. (c) Probar
con un "Piper falso" (un script que devuelve un WAV fijo) apuntado por
`PIPER_BIN`.

Decisión resuelta D2: **¿cuánto del rendimiento del monolito se copia?**
El monolito tiene además "Piper vivo" (un proceso por modelo que ya cargó
el modelo: ahorra 1,1–1,7 s por audio), un carril dedicado a llamados, una
bitácora de tiempos y descansos tras fallos. (a) **Recomendada:** ahora un
Piper por audio + cola con prioridad + caché + una sola generación +
precalentar llegada, siguiente y prueba (reglas 2–11). Con el precalentado,
casi todo llamado encuentra su audio hecho. "Piper vivo" y la bitácora
quedan para una spec aparte si en la VPS el primer llamado llega tarde.
(b) Copiar todo ahora.

Decisión resuelta D3: **¿la pantalla del personal también pide el audio?**
(a) **Recomendada:** sí, `GET /tickets/board/voice/:id` (v2) (como el monolito: la
cartelera del operador y Ajustes oyen la misma voz que la sala). (b) Solo
los televisores; el personal sigue con la voz del navegador.

## Sin cambios / fuera de alcance

- Los ajustes y el texto: SPEC-22 (no cambian).
- Instalar en la VPS: se deja `docs/VOZ-VPS.md` con los pasos (Piper,
  modelo, sha256, variables, ffmpeg opcional), sin correrlos.
- La cola de voz del televisor, el corte de 9 s, el reintento y el respaldo
  (voz de Android, del navegador o la campana): frontend.
- Demostración: no hay.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/voice/voice.module.ts` | `VoiceEngineModule` (global: el motor) y `VoiceModule` (rutas y oyente) |
| `src/voice/voice-engine.service.ts` | Arma el motor con `ConfigService`, detecta ffmpeg, mata los Piper al apagar, `status()` |
| `src/voice/engine/{piper-engine,process,voice-queue,audio-cache,encoder}.ts` (+ `piper-engine.spec.ts`) | Motor: lanzar Piper, cola con prioridad, caché por negocio, una sola generación, ffmpeg/WAV |
| `src/voice/voice-registry.ts` (+ `.spec.ts`) | Registro por negocio con espera y vencimiento |
| `src/voice/voice-audio.service.ts` (+ `.spec.ts`) | Oyente del canal (`onPublish`, antes de avisar): apuntar, entregar, precalentar, día nuevo |
| `src/voice/voice-audio.controller.ts` | `GET /screens/voice/:id`, `GET /tickets/board/voice/:id` |
| `src/board/board.service.ts` | `upcomingVoices`: el texto de los primeros de la fila, con el mismo `callText` |
| `src/settings/*` | `serverVoice` en GET, `POST /settings/voice/listen` |
| `.env.template`, `docs/VOZ-VPS.md` | Variables y pasos de instalación |

## Para el frontend

- Televisor y pantalla del personal: con `ticket.called.voice` o
  `voice.test`, piden `GET /screens/voice/:id` (o `/tickets/board/voice/:id`) con su
  Bearer y lo reproducen con `voice.volume` (la campana antes si `bell`).
  Con 503, 404 o sin respuesta en 9 s, dicen `voice.text` con su propia voz
  (lo de SPEC-22). No repiten un `voice.id` ya dicho.
- Ajustes → Voz del llamado: botón "Escuchar" (`listen`, también por
  consultorio) y un aviso si `serverVoice.available` es `false` ("La voz del
  servidor no está instalada; cada televisor usa la suya").
- Se entrega un prompt al verificar.

## Criterios de aceptación

1. Sin `PIPER_BIN`: `serverVoice.available = false`; `/screens/voice/:id` →
   503 en el acto; `listen` → 503; los llamados siguen saliendo con
   `voice.text`.
2. Con Piper: llamar → el TV pide el `id` y recibe audio (MP3 con ffmpeg,
   WAV sin él); id ajeno o inventado → 404; id mal formado → 400; sin token
   → 401; personal sin cartelera ni ajustes → 403.
3. Pedir el mismo id muchas veces a la vez genera una sola vez (unitaria con
   lanzador falso: un solo proceso).
4. Con la cola llena de precalentados, un llamado pasa primero; un Piper
   colgado se mata a los 10 s (unitarias).
5. Llegada → el audio queda en caché; al llamar sin cambios, se entrega sin
   lanzar Piper; con otro consultorio, se genera el texto nuevo.
6. `voice.test` → el TV recibe el audio de la frase de ejemplo; `listen` con
   y sin `officeId` devuelve audio; nada de esto crea turnos ni datos.
7. `day.changed` vacía registro y caché: el id de ayer → 404.
8. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3: a, a, a)
- [x] Motor (proceso, cola, caché, codificador) + unitarias
- [x] Registro y entrega (`/screens/voice/:id`, `/tickets/board/voice/:id`)
- [x] Precalentar (fila, siguiente, prueba) y día nuevo
- [x] `serverVoice` y `listen` en Ajustes
- [x] `.env.template` y `docs/VOZ-VPS.md`
- [x] Verificación contra la API
- [x] Prompt para el frontend (`docs/prompts/SPEC-23-frontend.md`)

## Resultado

Verificada el 2026-12-09 con Piper `2023.11.14-2` para Windows y el modelo
`es_MX-ald-medium` (`v1.0.0`) en `D:\MVPs\DigiTurno\piper\` (fuera del
repo; `.env` local apunta ahí). Sin ffmpeg en esta máquina: audio WAV.

- Con Piper **27/27** en vivo (negocio `s23a-mxgv2gow`, script
  `verify-spec23.mjs … piper`): `serverVoice`; el TV y el personal reciben el
  mismo WAV del llamado; precalentado de la fila (llega en < 250 ms), del
  siguiente y de la frase de prueba; 401, 403, 404 (otro negocio, inventado
  tras ~400 ms), 400; 20 pedidos a la vez iguales; texto nuevo → audio nuevo;
  más rápido → audio más corto; `voice.test` con audio; `listen` con y sin
  `officeId`, consultorio ajeno o no UUID → 400, inválido → 400, sin Ajustes
  → 403; no crea turnos ni cambia la voz.
- Sin Piper (`PIPER_BIN=` vacío) **5/5**: `serverVoice.available = false`,
  audio → 503 en el acto, `listen` → 503, el llamado sigue con `voice.text`.
- **20 unitarias** (`piper-engine`, `voice-registry`, `voice-audio.service`):
  una sola generación, cola con prioridad y subida de prioridad, plazo que
  mata el proceso, modelo por género, "Escuchar" fuera de la caché, registro
  por negocio con tope/vencimiento/espera, día nuevo (criterio 7), sin Piper
  no se apunta nada, ffmpeg que falla → WAV.
- `build`, `lint` y las 300 pruebas sin errores. Regresión: SPEC-19 49/49,
  SPEC-20 52/52, SPEC-21 88/88, SPEC-22 47/47 (este último sin devolver
  `serverVoice` en el PUT, ver prompt).

Sin verificar aquí: MP3/Opus con ffmpeg real (no instalado; cubierto el
respaldo a WAV) y los tiempos en la VPS.
