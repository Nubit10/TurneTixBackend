# SPEC-37 — Entrar sin el código del negocio: el televisor muestra su código y el médico entra con su PIN

Estado: verificada (2026-12-13, v2; aprobada 2026-12-11 con D1–D4 recomendadas). Alcance: vincular televisores (SPEC-20/30)
y entrada del médico (SPEC-14, SPEC-17). Retoma la idea de SPEC-25
(descartada) con un PIN nuevo. No toca la sesión del televisor ya vinculado
ni la del médico una vez dentro.

## Problema

Hoy, para vincular un televisor, alguien escribe con el **control remoto** el
código del negocio y un PIN de 3 dígitos. Para entrar al consultorio, el
médico escribe el código del negocio y su PIN de 6 dígitos. El código del
negocio es un dato que nadie recuerda y teclearlo en un televisor es lo más
incómodo de todo el sistema. El dueño pide (2026-12-11):

- **Televisor:** que no haya que escribir nada en él. Que muestre un código de
  6 dígitos (y un QR) que **se renueve solo cada 10 minutos**, y que el
  administrador lo vincule desde el panel. Una vez vinculado, la sesión **no
  se cierra**.
- **Médico:** entrar **solo con su PIN**, sin el código del negocio. El PIN
  lleva **3 iniciales del médico y 6 dígitos** (`JPG-482193`), así casi nunca
  se repite entre hospitales y es más difícil acertarlo al azar.

## Solución

### Televisor: el código lo muestra el TV (como Netflix o YouTube)

```
TV sin vincular                         Panel (administrador con sesión)
───────────────                         ────────────────────────────────
POST /screens/pairing  ──► { code: 482193, expiresAt, pairingId, secret }
muestra 482 193 + QR
cada 3 s: GET /screens/pairing/:id      Salas → "Vincular televisor"
          (con su secret)               escribe 482193 o escanea el QR
          ◄── { status: 'waiting' }     POST /rooms/:id/screens/pair { code, name }
                                          o POST /screens/:id/pair { code }
          ◄── { status: 'linked',       ──► el código se consume
                token, screen }
pasa a la cartelera (token de siempre)
a los 10 min sin vincular: pide otro código solo
```

- El **negocio sale de la sesión del administrador**, no de lo que muestra el
  TV: por eso el TV no necesita el código del negocio.
- El código es de **un solo uso**, **vence a los 10 minutos** y es **único
  entre los códigos vigentes de toda la plataforma**. Se guarda su huella,
  nunca el número.
- Al vencer, el TV pide uno nuevo **solo**, sin que nadie toque nada.
- Al vincular, el TV recibe el **mismo token que hoy** (no vence). Renovar
  códigos no afecta a los televisores ya vinculados.
- El QR lo arma el frontend con su propia dirección
  (`<frontend>/televisores/vincular?codigo=482193`): el administrador lo
  escanea con el celular, entra al panel (si no tiene sesión, primero inicia
  sesión) y solo elige sala y televisor.

### Médico: solo su PIN, de 3 iniciales y 6 dígitos

- El PIN se ve `JPG-482193`: **3 letras** sacadas del nombre del médico y **6
  dígitos al azar**. Se escribe sin distinguir mayúsculas, con o sin guion o
  espacios (`jpg482193` sirve).
- El PIN es **único en toda la plataforma**: con él solo se sabe qué médico es
  y de qué negocio. `POST /doctor/session` ya no pide el código del negocio.
- **Lo sortea el sistema** (no se escribe a mano): así un administrador no
  puede descubrir PINs de médicos de otros hospitales con un "ese PIN ya está
  en uso".
- Las iniciales **no son secretas** (el nombre del médico sale en la
  cartelera): el secreto son los 6 dígitos. Para un médico concreto la
  seguridad es la de hoy (1 entre un millón por intento, con frenos); para
  quien prueba al azar es mucho mejor, porque además tiene que acertar las
  iniciales de un médico que exista.

#### Las 3 iniciales (D1)

Del nombre como está en la ficha del médico, en mayúsculas, sin tildes
(Ñ → N), quitando títulos (`DR`, `DRA`, `DOCTOR`, `DOCTORA`) y partículas
(`DE`, `DEL`, `LA`, `LAS`, `LOS`, `Y`, `SAN`):

| Palabras que quedan | Iniciales | Ejemplo |
| --- | --- | --- |
| 3 o más | 1.ª palabra + las 2 últimas | Juan Carlos Pérez Gil → `JPG` |
| 2 | 1.ª + 2.ª + 2.ª letra de la 2.ª | Juan Pérez → `JPE` |
| 1 | sus 3 primeras letras (rellena con `X`) | Odo → `ODO` |

Si el médico cambia de nombre, su PIN **sigue sirviendo**; el nuevo sorteo ya
usa las iniciales nuevas.

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `screen_pairings` (nueva) | `id` | uuid | |
| | `codeHash` | text | HMAC del código; único entre los vigentes |
| | `secretHash` | text | SHA-256 del secreto con que el TV pregunta |
| | `deviceId` | text | `X-Device-Id` del TV |
| | `expiresAt` | timestamptz | ahora + 10 min |
| | `screenId` | uuid \| null | al vincular |
| | `tokenEncrypted` | text \| null | el token para entregarlo una vez al TV; se borra al entregarlo |
| | `createdAt` | timestamptz | |
| `professional_pins` | `fingerprint` | text | HMAC del PIN normalizado **sin negocio**: único global (índice nuevo) |
| | `format` | enum `v1` \| `v2` | `v1` = 6 dígitos con código (transición, D2) |

Los vínculos vencidos y no usados se borran solos (al crear uno nuevo y con
una limpieza cada hora).

### Contrato de API

**Televisor (público, sin sesión):**

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| POST | `/screens/pairing` | — (cabecera `X-Device-Id`) | 201 `{ pairingId, code: "482193", expiresAt, secret }` | 429 freno (10 por equipo cada 15 min) |
| GET | `/screens/pairing/:id` | cabecera `X-Pairing-Secret` | `{ status: 'waiting', expiresAt }` · `{ status: 'expired' }` · `{ status: 'linked', token, screen }` (una sola vez) | 404 |

**Panel (sección `screens`):**

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| POST | `/rooms/:id/screens/pair` | `{ code, name, showAll?, coverage? }` | 201 `{ screen }` — crea el TV y lo vincula | 400 código · 404 sala |
| POST | `/screens/:id/pair` | `{ code }` | `{ screen }` — vincula (o cambia el aparato de) un TV existente | 400 código · 404 |

Código que no existe, ya se usó o venció → 400 `Ese código no existe o ya
venció. Escribe el que muestra el televisor ahora.` Freno: 10 fallos por
usuario cada 15 min → 429 con `Retry-After`. La respuesta del panel incluye
el aparato (`device: { agent, ip, linkedAt }`) para que el administrador vea
qué acaba de vincular.

**Médico:**

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| POST | `/doctor/session` | `{ pin }`; `businessCode` opcional e ignorado (D2) salvo para PIN viejos. La respuesta suma `business: { id, name, code, logoUrl }` |
| GET | `/doctor/session/lock` | Sin `businessCode` |
| POST | `/professionals/:id/pin` | Sortea un PIN nuevo `AAA-999999` (único global) |
| PUT | `/professionals/:id/pin` | **Se quita** (escribir a mano, D3): 410 `Los PIN ahora los genera el sistema.` |
| GET | `/professional-pins` | Muestra el PIN con guion y `format` (`v1` = hay que sortearle uno nuevo) |

### Reglas de negocio

**Televisor**

1. Un TV sin token, o con un token que ya no sirve, pide un código al abrir la
   página. Lo muestra en grande (`482 193`) con su QR y la cuenta atrás.
2. A los 10 minutos sin vincular, el TV pide otro (el anterior deja de
   servir). Si se pierde la conexión, vuelve a pedir uno al volver.
3. El administrador vincula **creando** un TV en una sala o **eligiendo** uno
   existente; en este caso el aparato anterior queda desvinculado
   (`screen.unlinked`), como al cambiar el PIN hoy (SPEC-30 D2).
4. El código sirve una vez. El TV recibe el token en su siguiente consulta y el
   vínculo se borra.
5. El token del TV no vence (igual que hoy): **no hay que volver a vincularlo**
   por renovar códigos. Se pierde solo si el administrador lo desvincula o
   vincula otro aparato a ese TV.
6. Se registra `PANTALLA_VINCULADA` con quién lo vinculó, el aparato y la IP.

**Médico**

7. El PIN es `AAA` + 6 dígitos, sorteado, único en toda la plataforma; no
   se aceptan los "fáciles" (`111111`, `123456`…), como hoy.
8. Entrada: se normaliza (mayúsculas, sin guion ni espacios), se busca su
   huella global y se entra al negocio de ese médico. Todo lo demás de
   SPEC-14 sigue igual (una sesión por médico, 3 h sin uso, equipo con
   `X-Device-Id`).
9. **Frenos:** por equipo como hoy (4 fallos → 5 min) y **nuevo por IP**
   (10 fallos en 15 min → 15 min), más el del servidor (300 en 15 min). El de
   "por negocio" desaparece para los PIN nuevos (no se sabe el negocio hasta
   acertar). Los bloqueos se ven en "Equipos bloqueados" (SPEC-17) como hoy.
10. Antes de entrar, la pantalla no sabe el negocio: muestra el logo y el
    nombre de DigiTurno; al entrar, los del negocio (`business`).

**Transición (D2)**

11. Los PIN actuales (6 dígitos) quedan como `v1` y **siguen entrando con el
    código del negocio** durante 15 días. En "PIN de médicos" se marcan
    "Cambiar al PIN nuevo" y hay un botón "Generar los PIN nuevos" para todos.
12. Los televisores ya vinculados **no cambian**. `POST /screens/link` (código
    del negocio + PIN de 3 dígitos) sigue 15 días y luego responde 410.

### Decisiones

> Decisión D1 (resuelta 2026-12-11: **(a)**): **¿de dónde salen las 3 iniciales?**
> (a) **Recomendada:** la tabla de arriba (1.ª palabra + las 2 últimas del
> nombre de la ficha, sin títulos ni partículas). Si el reporte trae el
> nombre al revés ("PÉREZ GIL JUAN"), las iniciales salen `PGJ`: no rompe nada,
> solo se recuerdan distinto. (b) Que el administrador las escriba al generar
> el PIN (más control, un paso más).

> Decisión D2 (resuelta 2026-12-11: **(a)**): **transición.** (a) **Recomendada:** 15 días en que
> sirven los PIN viejos con código y la vinculación vieja de los TV. (b) Corte
> inmediato: todos los médicos reciben PIN nuevo el mismo día.

> Decisión D3 (resuelta 2026-12-11: **(a)**): **¿se puede escribir un PIN a mano?**
> (a) **Recomendada:** no; solo sortear (si no, el "ya está en uso" delata
> PINs de otros hospitales). (b) Sí, pero el rechazo no dice por qué.

> Decisión D4 (resuelta 2026-12-11: **(a)**): **¿cómo se entera el TV de que ya lo vincularon?**
> (a) **Recomendada:** pregunta cada 3 s (funciona en cualquier navegador de
> TV y detrás de cualquier red). (b) Canal en vivo (SSE), más inmediato pero
> más frágil en navegadores de TV viejos.

## Sin cambios / fuera de alcance

- La sesión del TV vinculado, su cartelera, sus salas y su diseño (SPEC-30,
  31, 35, 36).
- La sesión del médico ya dentro, su pantalla (SPEC-15) y el cierre de
  sesión.
- El login del personal (usuario y contraseña, SPEC-02) y SPEC-33.
- Códigos por correo, SMS o app de autenticación.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/screens/entities/screen-pairing.entity.ts` | Nueva |
| `src/screens/screen-pairing.service.ts`, controller | Pedir código, preguntar, vincular desde el panel |
| `src/screens/helpers/screen-pairing.ts` | Código de 6 dígitos, vencimiento, huella (puras) |
| `src/rooms/rooms.controller.ts`, `src/screens/screens.controller.ts` | `pair` |
| `src/doctor-access/helpers/pin.ts` | Formato `AAA-999999`, iniciales, normalizar |
| `src/doctor-access/pins.service.ts`, `pins.controller.ts` | Huella global, sorteo único global, quitar `PUT` |
| `src/doctor-access/doctor-session.service.ts`, `dto/pin.dto.ts` | Entrada solo con PIN, `business` en la respuesta, PIN `v1` con código |
| `src/doctor-access/helpers/pin-brake.ts` | Freno por IP |
| `src/blocked-devices/**` | Bloqueos por IP en el panel |

## Para el frontend

- **TV sin vincular:** pantalla completa con el código enorme (`482 193`), el
  QR al lado, "Abre el panel de DigiTurno → Salas → Vincular televisor" y la
  cuenta atrás. Al vencer, cambia solo, sin parpadeo. Al vincular, pasa solo
  a la cartelera.
- **Panel → Salas:** botón "Vincular televisor" en cada sala: un campo de 6
  dígitos grande (pegar, autoavanzar), el nombre del TV y listo. Desde el QR,
  llega con el código puesto y solo elige la sala. En cada TV ya creado,
  "Cambiar aparato" con el mismo campo.
- **Médico:** un solo campo "Tu PIN" que acepta `JPG-482193` en cualquier
  forma, con las letras en mayúscula mientras escribe y el guion puesto solo.
  Sin campo de código del negocio.
- **PIN de médicos:** el PIN con guion, "Imprimir" y "Generar los PIN nuevos".

## Criterios de aceptación

1. Un TV pide código, lo ve vencer y recibe otro; el administrador lo vincula
   con el código y el TV recibe su token una sola vez y entra a la cartelera.
2. Código vencido, usado o inventado → 400; diez fallos → 429.
3. Vincular un aparato nuevo a un TV existente desvincula el anterior.
4. Los TV vinculados antes siguen funcionando sin tocarlos.
5. El médico entra solo con `jpg482193`, `JPG-482193` o `JPG 482193`, y la
   respuesta trae su negocio. Un PIN que no existe → 401; los frenos por
   equipo y por IP actúan.
6. Dos negocios nunca reciben el mismo PIN; `PUT /professionals/:id/pin` → 410.
7. Un PIN viejo entra con el código del negocio durante la transición.
8. `npm run build`, `npm run lint` y las pruebas sin errores.

## Progreso

- [x] Decisiones del dueño (D1–D4: todas (a), las recomendadas)
- [x] Aprobación del dueño (2026-12-11)
- [x] Vínculo del TV con código en pantalla
- [x] PIN del médico de 3 iniciales y 6 dígitos, único global
- [x] Entrada del médico solo con PIN y frenos por IP
- [x] Transición (PIN `v1`, `POST /screens/link`)
- [x] Verificación contra la API
- [x] Prompt para el frontend (`docs/prompts/SPEC-37-frontend.md`)

## v2 (2026-12-13, al implementar; no cambia el alcance)

- `screen_pairings` guarda además `agent`, `ip` y `linkedAt` del televisor:
  los pide la respuesta del panel (`device`). `codeHash` pasa a null al
  usarse (el índice único es parcial, solo los no usados).
- Pedir un código nuevo desde el mismo `X-Device-Id` borra el que ese TV
  tenía pendiente (si no, el administrador podría vincular un código que ya
  nadie mira).
- Si crear el TV falla (nombre repetido, sala), el código **no se gasta**.
- "Generar los PIN nuevos" es `POST /professional-pins/upgrade` →
  `{ upgraded }`: sortea `AAA-999999` a cada médico con PIN `v1` (conserva si
  estaba activo) y cierra sus sesiones.
- Fin de la transición: variable `LEGACY_ACCESS_UNTIL` (fecha ISO; vacía =
  `2026-12-28T23:59:59-05:00`). Después, el PIN `v1` ya no entra (401) y
  `POST /screens/link` responde 410.
- El freno por IP, como el de negocio, no frena a los equipos de confianza
  (donde ya entró un médico). Un fallo sin negocio se muestra en "Equipos
  bloqueados" del **único** negocio cuyo personal entró desde esa IP en los
  últimos 7 días; si hay varios o ninguno, solo queda en el log.
- `PANTALLA_VINCULADA` (éxito) va al log, no a `security_events`, como hoy
  (la lista blanca de SPEC-03 no la guarda).
- `POST /screens/:id/pair` responde 200; `POST /rooms/:id/screens/pair`, 201.

## Resultado (2026-12-13)

44/44 en vivo contra la API real (`localhost:3010`, negocio `prueba`; una 45.ª
comprobación buscaba `PANTALLA_VINCULADA` en `security_events`, donde por
diseño no se guarda: era del script, no del código) + 10
unitarias nuevas; 389 en total, `build` y `lint` sin errores. Probado:
código, espera, secreto equivocado (404), código guardado solo como huella;
vincular creando TV (201 con `screen` y `device`) y con el código con espacio;
código inventado, usado y vencido (400); nombre repetido no gasta el código;
token una sola vez (2.ª consulta 404) y entra a la cartelera; cambiar el
aparato desvincula el anterior (`screen_unlinked`); código anterior del mismo
TV inválido; 11.º código del mismo TV → 429; 10 códigos equivocados en el
panel → 429 con `Retry-After`. Médico: `PUT` → 410; PIN `v1` + código entra en
la transición; "Generar los PIN nuevos" pasa 17 PIN a `v2`; entra con
`amz782852`, `AMZ-782852` y `AMZ 782852` con `business` en la respuesta;
`businessCode` ignorado; PIN inexistente y 6 dígitos sin código → 401; 4.º
fallo del equipo → 429; 10 fallos de la IP → 429 "desde esta red";
`lock` sin código; huellas únicas en toda la plataforma (índice
`professional_pins_fingerprint_unique`). `POST /screens/link` sigue vivo en la
transición. En la base local los médicos de `hospital-chinu` siguen con PIN
`v1` (entran con el código hasta el fin de la transición).
