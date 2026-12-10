# SPEC-22 — Voz del llamado: qué se dice y cómo llega a la sala

Estado: verificada (2026-12-09, v2; aprobada el 2026-12-09 con D1–D3 como se recomendaron).

> v2 (al implementar, sin cambiar alcance): sin número, con la frase
> general se dice el nombre del consultorio (decir solo "consultorio" no
> guía; como el monolito en consulta externa); con la frase de su servicio,
> esa frase sin el número. Los nombres recuperan su tilde para la voz
> ("MARIA LOPEZ" → "María López", monolito `tildes-de-nombres.ts`). `GET`
> trae también `pieceOptions`. `CONFIGURACION_ACTUALIZADA` pasa por el
> registro pero la lista blanca de SPEC-03 no la guarda (igual que la
> cartelera). Alcance: módulo 10, parte 1/2. Los
ajustes de la voz (qué datos se dicen, frase del consultorio, nombre corto o
completo, velocidad, volumen, voz de mujer u hombre, campana antes), el
**texto** de cada llamado armado en el servidor y enviado en `ticket.called`,
la vista previa y "Probar en los TV". **No** incluye generar el audio en el
servidor (Piper): eso es SPEC-23 (D1). Con esta spec el televisor ya habla
con su propia voz (Android / navegador).

Monolito: `lib/turnos/voz-del-llamado.ts` (la frase), `lib/turnos/ajustes-de-voz.ts`
(vista previa), `lib/catalogo-del-medico/anunciado.ts` (programa y
especialidad en la voz), `lib/voz/llamados.ts` (identidad y registro),
`app/api/pantallas/voz/prueba/{route,audio/route}.ts`,
`app/api/turnos/configuracion/route.ts` (`vozLlamado`).
Pruebas: `tests/{voz-del-llamado,ajustes-de-voz,voz-frase-por-ala,voz-frase-por-ala-ruta,voz-consultorio-dicho,programa-en-voz-y-cartelera,especialidad-en-voz-y-cartelera,voz-una-sola-vez,voz-registro-del-llamado}.test.mjs`.

## Problema

Hoy la cartelera muestra el llamado y, como mucho, suena la campana. En la
sala mucha gente no mira la pantalla: el monolito **dice** el llamado
("María López, consultorio número 3"). Lo que se dice lo decide el
administrador en Ajustes, y tiene que ser lo mismo en todas las salas.

## Solución

```
Admin   GET/PUT /settings/voice ─────────► business_settings.voice (jsonb)
Médico  llama ─► BoardService.slotOf ─► ticket.called { slot, repeated, voice? }
                                          voice = { id, text, volume, bell, gender, speed }
TV      recibe ticket.called ─► dice voice.text (SPEC-23: pide el audio por voice.id)
Admin   POST /settings/voice/test ─► voice.test por el canal ─► los TV lo dicen
```

### Modelo de datos

`business_settings` (SPEC-07): columna nueva `voice` jsonb null. Null o roto
= la voz de partida (regla 2). Se lee validando: lo que no sirve se
descarta, como las columnas de la cartelera.

```ts
interface VoiceSettings {
  enabled: boolean;                 // de partida: true
  pieces: VoicePiece[];             // en orden, sin repetir, ≥ 1. De partida: ['patient', 'office']
  nameFormat: 'short' | 'full';     // short = primer nombre + primer apellido
  speed: number;                    // 0.6 – 1.6, de partida 1
  volume: number;                   // 0 – 1, de partida 1
  bell: boolean;                    // "tin tin" antes de hablar, de partida false
  gender: 'female' | 'male';        // de partida 'female'
  officePhrase: string;             // ≤ 80, de partida 'consultorio número {number}'
  officePhraseByService: Record<string /* serviceId */, string>;  // D2
  officeSaidAs: Record<string /* officeId */, string>;            // ≤ 40 c/u, ≤ 300
}
type VoicePiece = 'patient' | 'code' | 'office' | 'service' | 'professional' | 'program' | 'specialty';
```

### Contrato de API

| Verbo | Ruta | Quién | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/settings/voice` | Sección `settings` | — | `VoiceSettings & { version, pieceOptions, previews }` | 401, 403 |
| PUT | `/settings/voice` | Sección `settings` (solo ADMIN) | `VoiceSettings & { version }` | igual que GET | 400, 409 versión |
| POST | `/settings/voice/preview` | Sección `settings` | `VoiceSettings` (sin guardar) | `{ previews }` | 400 |
| POST | `/settings/voice/test` | Sección `settings` (solo ADMIN) | `VoiceSettings` (sin guardar) | `{ ok: true }` | 400 |

```ts
interface VoicePreviews {
  example: string;                          // con el consultorio de ejemplo
  byService: Record<string, string>;        // un ejemplo por servicio activo
  byOffice: Record<string, string>;         // cómo se dice cada consultorio (solo la pieza del consultorio)
}
```

En el canal (SPEC-18):

```ts
// ticket.called gana `voice` SOLO si la voz está encendida:
{ type: 'ticket.called', slot, repeated, voice?: CallVoice }
// nuevo, a todos los canales del negocio (personal, televisores):
{ type: 'voice.test', voice: CallVoice }

interface CallVoice {
  id: string;        // identidad del llamado (hash): puesto + código + veces + hora
  text: string;      // "María López, consultorio número 3."
  volume: number;
  bell: boolean;
  gender: 'female' | 'male';
  speed: number;
}
```

### Reglas de negocio

**Los ajustes**

1. Validación: al menos una pieza, sin repetir; frases ≤ 80, "dicho" ≤ 40 y
   ≤ 300 consultorios; los servicios y consultorios de los mapas, del
   negocio (si no, 400 "… no existe. Recarga la página."). Las frases se
   sanean (sin saltos de línea ni caracteres invisibles, espacios simples).
   Frase vacía = la de partida.
2. Lo guardado se valida al leerlo; roto o ausente, la voz de partida.
3. `PUT` con `version` (como `/settings/board`): otra versión → 409. Registra
   `CONFIGURACION_ACTUALIZADA` (`detalle.cambio = 'voz'`). Publica
   `settings.changed`.

**El texto** (monolito: `textoDelLlamado`)

4. Las piezas en orden, separadas por coma, con mayúscula inicial y punto
   final:
   - `patient`: el nombre con mayúscula en cada palabra (partículas "de",
     "del", "la", "y"… en minúscula). `short`: con 3 palabras, la 1.ª y la
     2.ª; con 4 o más, la 1.ª y la 3.ª.
   - `code`: "turno C 7" (sin ceros a la izquierda).
   - `office`: la frase del consultorio con `{number}` = el número efectivo
     (SPEC-04). Sin número (v2): con la frase de su servicio, esa frase sin
     "número {number}" ni su coma; con la general, el nombre del
     consultorio; si no queda nada, el nombre. Si el consultorio tiene "dicho":
     solo dígitos = ese número en la frase; con letras = se dice tal cual.
   - `service`: el nombre del servicio, salvo que la pieza del consultorio
     ya lo nombre (palabras completas).
   - `professional`: "con Carlos Ramírez".
   - `program` / `specialty`: el vigente si tiene **uno solo**.
5. Lo que falta se cambia: sin nombre → el turno; sin programa (o
   especialidad) único → el servicio. Una pieza no se dice dos veces.
6. El texto se arma en el servidor (`BoardService.slotOf` ya trae la
   casilla) y viaja en `ticket.called.voice`. El televisor **no** arma
   textos: los dice.
7. **Privacidad**: el nombre del paciente viaja (en `voice.text`) solo si la
   voz lo dice; el `slot.patientName` sigue la regla de las columnas
   (SPEC-19). El programa y la especialidad, igual (SPEC-21 D2).
8. `voice.id`: hash del puesto, el código, las veces llamado y la hora del
   llamado. Repetir sube las veces → otro id → suena otra vez. Reconectar o
   la foto traen el mismo id → el televisor no lo repite. En la foto
   (`/tickets/board`, `/screens/board`) cada casilla con código trae
   `voiceId` (sin texto) para que el televisor sepa qué ya se dijo.
9. Televisor de grupo (SPEC-21): recibe solo sus llamados; el texto es el
   mismo de todos (la presentación del grupo cambia lo que se ve, no lo que
   se dice).

**Probar**

10. `preview`: los textos con la configuración que el administrador tiene en
    pantalla, sin guardar, con datos de ejemplo (nunca de un paciente) y con
    los servicios y consultorios reales del negocio.
11. `test`: publica `voice.test` con el texto de ejemplo y esa
    configuración. No deja datos de pacientes. Registra
    `CONFIGURACION_ACTUALIZADA` con `accion: 'probar-voz'`.

Decisión resuelta D1: **¿partir el módulo 10 en dos?**
(a) **Recomendada:** sí. SPEC-22 (esta): ajustes y texto; el televisor
habla con su voz (Android/navegador). SPEC-23: el audio con **Piper** en el
servidor (`GET /screens/voice/:id`, caché, cola con prioridad, 503 si no
está instalado), que pide instalar Piper y un modelo en la VPS (aquí no está
instalado, ni ffmpeg). (b) Todo en una spec ahora.

Decisión resuelta D2: **la frase del consultorio en multi-negocio.** El
monolito tiene dos "alas" fijas (consulta externa y odontología, reconocida
por el nombre). (a) **Recomendada:** una frase general + una **por
servicio** opcional (`officePhraseByService`): odontología del hospital
queda como "consultorio número {number}, odontología" en su servicio, y
sirve a cualquier negocio. (b) Copiar las dos alas del monolito.

Decisión resuelta D3: **¿quién recibe `voice.test`?** (a) **Recomendada:**
todos los canales del negocio (televisores y la pantalla del personal), como
el monolito. (b) Solo los televisores.

## Sin cambios / fuera de alcance

- El audio del servidor, su caché y su cola: SPEC-23 (D1).
- La cola de voz del televisor, "una sola pantalla habla por navegador", los
  reintentos y la campana de respaldo: son del frontend (se describen en el
  prompt).
- Demostración: no hay.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/settings/helpers/voice.ts` (+ `.spec.ts`) | Puros: validar y leer la voz, el texto, la identidad, los ejemplos |
| `src/settings/entities/business-settings.entity.ts` | Columna `voice` |
| `src/settings/dto/voice-settings.dto.ts`, `settings.service.ts`, `settings.controller.ts` | `GET/PUT /settings/voice`, `preview`, `test` |
| `src/board/board.service.ts`, `helpers/board-photo.ts` | El nombre viaja si la voz lo dice; `voiceId` en la foto |
| `src/doctor-desk/ticket-calls.service.ts` | `voice` en `ticket.called` |
| `src/realtime/interfaces/realtime-event.ts` | `voice?` y `voice.test` |
| `src/screen-groups/helpers/group-filter.ts` | `voice.test` pasa siempre |

## Para el frontend

- Ajustes → "Voz del llamado": encendida, piezas (ordenar, quitar, "+"),
  nombre corto/completo, velocidad, volumen, voz de mujer/hombre, campana,
  frase general y por servicio, cómo se dice cada consultorio, la vista
  previa (`preview`) y "Probar en los TV" (`test`).
- Televisor y pantalla del personal: con `ticket.called.voice` dicen
  `voice.text` con su voz (velocidad, volumen, género), la campana antes si
  `bell`; no repiten un `voice.id` ya dicho; `voice.test` se dice siempre.
- Se entrega un prompt al verificar.

## Criterios de aceptación

1. GET de partida: encendida, `['patient','office']`, short, 1, 1, sin
   campana, mujer, "consultorio número {number}".
2. PUT válido guarda todo; piezas vacías o repetidas, frases largas,
   servicio/consultorio ajeno → 400; versión vieja → 409; sin ser ADMIN →
   403.
3. Textos: nombre corto/completo con partículas, turno "C 7", consultorio sin
   número, "dicho" con dígitos y con letras, servicio no repetido, programa
   único o servicio, sin nombre → turno.
4. `ticket.called` trae `voice` con el texto y la configuración; apagada → sin
   `voice`; repetir → otro `id`; la foto trae `voiceId` igual al del llamado.
5. El nombre viaja en `voice.text` aunque la columna Paciente esté apagada;
   con la voz sin `patient` y sin la columna, no viaja en ningún lado.
6. `preview` devuelve ejemplo, por servicio y por consultorio; `test`
   publica `voice.test` en el canal del personal y del televisor (también de
   grupo).
7. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3: a, a, a)
- [x] Puros (validar, texto, identidad, ejemplos) + unitarias
- [x] Ajustes (`/settings/voice`, `preview`, `test`)
- [x] `voice` en `ticket.called` y `voiceId` en la foto
- [x] Verificación contra la API
- [x] Prompt para el frontend (`docs/prompts/SPEC-22-frontend.md`)

## Resultado

Verificada el 2026-12-09: **47/47** en vivo (negocio `s22a-mxge2zrw`,
script `verify-spec22.mjs` con el cliente SSE de SPEC-18) + 12 unitarias
(`src/settings/helpers/voice.spec.ts`). `build`, `lint` y las 280 pruebas
sin errores. Regresión: SPEC-19 49/49, SPEC-20 52/52, SPEC-21 88/88.

Criterios: 1 (GET de partida, con `pieceOptions` y vista previa), 2 (PUT
guarda y sanea todo; piezas vacías, repetidas o inexistentes, frase de 81,
dicho de 41, velocidad y voz fuera de rango, servicio y consultorio de otro
negocio → 400; versión vieja → 409; operador sin Ajustes → 403;
`settings.changed`; guardado roto → campos de partida), 3 (unitarias: corto
y completo con partículas y tildes, "C 7", sin número, dicho con dígitos y
con letras, frase por servicio, servicio no repetido, programa único o
servicio, sin nombre → turno), 4 (`ticket.called.voice` con texto y
configuración en el personal y el televisor; el TV de otro grupo no lo
recibe; repetir → otro id; `voiceId` igual en `/tickets/board` y
`/screens/board`; apagada → sin `voice`), 5 (sin columna Paciente el nombre
va solo en `voice.text`; sin `patient` en la voz no viaja en ningún lado), 6
(`preview` sin guardar con ejemplo y por servicio; `test` llega al personal,
al TV y al TV de grupo, con id distinto cada vez, sin crear turnos; operador
→ 403; inválido → 400).

Archivos: `src/settings/helpers/{voice,name-accents}.ts`,
`src/settings/dto/voice-settings.dto.ts`, `settings.{service,controller}.ts`,
columna `business_settings.voice`; `src/board/board.service.ts` (la voz se
calcula con la foto, aparte de las casillas; `voiceFor` para el consultorio
fuera de la cartelera), `helpers/board-photo.ts` (`voiceId`);
`src/doctor-desk/ticket-calls.service.ts`; `realtime-event.ts` (`CallVoice`,
`voice.test`); `screen-group-filter.service.ts` (`voice.test` no tira la
caché; `eventForScreen` ya lo deja pasar).
