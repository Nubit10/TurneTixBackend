# SPEC-20 — Televisores: vincular con PIN, su cartelera y su canal en vivo

> **El PIN general y el vincular sin panel los reemplaza SPEC-30 (2026-12-10):**
> el televisor nace en el panel, dentro de una sala, con su propio PIN. El
> token, el freno, la foto, el canal y la versión de la app siguen igual.

Estado: verificada (2026-12-09, v1; aprobada el 2026-12-09: D1 Bearer, D2 3 dígitos por negocio con los frenos de la regla 6, D3 `GET /screens/app-version`). Alcance: módulo 9, parte 2/3. El PIN de
los televisores de cada negocio, vincular un televisor con él, su sesión, la
foto de la cartelera (`BoardService`, SPEC-19) y el canal en vivo para el
televisor, y el panel "Televisores" del administrador (listar, renombrar,
desvincular). **No** incluye los grupos de TV ni su PIN (SPEC-21), la
demostración, ni la voz (módulo 10).

Monolito: `lib/pantallas/{reglas,vinculacion,sesion,ingreso,freno-pin,conexiones,version-app}.ts`,
`app/api/pantallas/{route,pin,ingresar,estado,stream,[id],version}`.
Pruebas: `tests/{pantalla-tv,cache-pantalla,pantalla-sin-red}.test.mjs`.

## Problema

La cartelera ya existe (SPEC-19), pero solo la ve el personal con usuario y
contraseña. El televisor de la sala no tiene cuenta: en el monolito se
vincula **una vez** con un PIN de 3 dígitos que el administrador dicta, y
desde entonces muestra la cartelera sola, en vivo, sin volver a pedir nada
hasta que lo desvinculen. Sin esta pieza, la sala no ve los llamados.

## Solución

```
Admin  POST /screens/pin ──► PIN de 3 dígitos del negocio (sorteado, cifrado)
TV     POST /screens/link { businessCode, pin } + X-Device-Id
         └─► freno (gate 'screen') ─► Screen nueva "Televisor N" + token
TV     GET  /screens/board   (Bearer del TV) ──► BoardService.photo(businessId)
TV     GET  /screens/stream  (Bearer del TV) ──► el canal del negocio (SPEC-18)
Admin  DELETE /screens/:id ──► token muerto + `screen.unlinked` por el canal
```

### Modelo de datos

**`screens`** (monolito: `Pantalla`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `id` | uuid PK | |
| `businessId` | uuid FK → `businesses` (CASCADE) | |
| `name` | text | "Televisor N" al nacer; 1–60 letras |
| `tokenHash` | text, único | SHA-256 del secreto; nunca el secreto |
| `createdAt` | timestamptz | |
| `lastConnectionAt` | timestamptz null | Al abrir el canal, como mucho 1 vez por minuto |
| `appVersion` | text null | De `TurnosTV/<versión>` en el `User-Agent` |
| `revokedAt` | timestamptz null | Desvinculado: el token ya no vale |

**`screen_pins`** (monolito: `PinPantalla`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `id` | uuid PK | |
| `businessId` | uuid FK (CASCADE) | |
| `pinHash` | text | Huella con clave (`SecretsService.fingerprint`) de `screen:<pin>` |
| `pinEncrypted` | text | Cifrado (SPEC-03) para mostrárselo al administrador |
| `createdBy` | uuid null | |
| `createdAt` | timestamptz | |
| `cancelledAt` | timestamptz null | Uno vigente por negocio (índice único parcial) |

### Contrato de API

| Verbo | Ruta | Quién | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/screens` | Sección `screens` | — | `{ screens: Screen[], pin: { pin, createdAt } \| null }` | 401, 403 |
| POST | `/screens/pin` | Sección `screens` | — | `{ pin, createdAt }` | 401, 403 |
| PATCH | `/screens/:id` | Sección `screens` | `{ name }` | `Screen` | 400, 404 |
| DELETE | `/screens/:id` | Sección `screens` | — | `{ ok: true }` | 404 |
| GET | `/screens/link` | Pública + `X-Device-Id` | — | `{ blocked: false }` o `{ blocked: true, until, message }` | — |
| POST | `/screens/link` | Pública + `X-Device-Id` | `{ businessCode, pin }` | 201 `{ token, name }` | 401 PIN, 429 + `Retry-After` |
| GET | `/screens/board` | Token del televisor | — | `{ slots, settings, now }` (SPEC-19) | 401 `screen_unlinked` |
| GET | `/screens/stream` | Token del televisor | — | SSE (SPEC-18) | 401 `screen_unlinked`, 503 aforo |
| GET | `/screens/app-version` | Pública | — | `{ versionCode, version, url }` (D3) | — |

```ts
interface Screen {
  id: string;
  name: string;
  createdAt: string;
  lastConnectionAt: string | null;
  appVersion: string | null;
  connected: boolean;   // tiene el canal abierto AHORA en este servidor
}
```

### Reglas de negocio

**El PIN** (monolito: `reglas.ts`, `vinculacion.ts`)

1. Un PIN **fijo de 3 dígitos por negocio** (se escribe con el control remoto).
   Lo sortea el sistema con el generador criptográfico, **nunca** uno fácil
   (tres iguales, escaleras 012/123… y al revés). No vence y sirve para
   todos los televisores del negocio.
2. Crear otro PIN anula el anterior (los televisores ya vinculados siguen; el
   viejo ya no vincula nuevos). Se guarda su huella para comparar y una copia
   cifrada para mostrarla en el panel (decisión del hospital: el
   administrador lo ve y lo dicta). Apunta `PANTALLA_PIN_CREADO`.
3. Sin PIN creado, ningún televisor se vincula (mismo 401 que un PIN malo).

**Vincular** (monolito: `ingresar/route.ts`)

4. Pública: el televisor manda el **código del negocio** y el PIN (decisión
   global: televisores y médicos usan el código del negocio). Código que no
   existe, negocio inactivo, PIN mal formado o equivocado: **la misma**
   respuesta, 401 "PIN incorrecto. Revisa el número con el administrador
   (menú Televisores)." — no se delata qué falló.
5. Al acertar: nace un televisor `Televisor N` (N = televisores vinculados
   alguna vez en el negocio + 1) y su token `<id>.<secreto>` (secreto de 32
   bytes al azar; en la base solo su SHA-256). El PIN **no se gasta**.
   Apunta `PANTALLA_VINCULADA` (éxito o fallo, **nunca** el PIN).
6. **Frenos** (`PinBrake` de SPEC-14 con la puerta `screen`, nunca por IP),
   como el monolito (`freno-pin.ts`):
   - por equipo (`X-Device-Id`): 4 fallos seguidos lo bloquean 5 minutos →
     429 con `Retry-After`;
   - por negocio: 20 fallos en 15 minutos frenan 5 minutos a los equipos
     **nuevos**; un equipo donde ya se vinculó un televisor sigue entrando;
   - tope del servidor: 300 fallos en 15 minutos (contra quien recorre
     códigos de negocio).
   El bloqueo sale en el panel "Equipos bloqueados" (SPEC-17) con la puerta
   `screen` y se puede levantar desde ahí. Un acierto limpia los fallos de
   ese equipo.
7. `GET /screens/link` dice si este equipo está bloqueado y hasta cuándo, para
   que la pantalla del PIN arranque quieta.

**La sesión del televisor**

8. El token **no vence** por tiempo: deja de valer solo al desvincular. Token
   mal formado, de nadie o desvinculado → 401
   `{ code: 'screen_unlinked', message: "Este televisor no está vinculado. Escribe el PIN que te dé el administrador." }`.
   El token del televisor no sirve en rutas del personal ni del médico, ni
   al revés.
9. `GET /screens/board`: la **misma foto** de `BoardService` (SPEC-19), del
   negocio del televisor, con la misma caché y la misma regla de privacidad
   (lo que no se muestra no viaja).

**El canal del televisor** (monolito: `stream/route.ts`, `conexiones.ts`)

10. El mismo canal del negocio que el personal (SPEC-18): mismos avisos,
    aforo, latido, reciclado y reanudación con `Last-Event-ID`.
11. **Como mucho 2 conexiones por televisor**: la tercera cierra la más vieja
    (casi siempre la fantasma que dejó un corte de internet).
12. Desvincular corta **en el acto** sus conexiones con el mensaje de control
    `screen.unlinked`: el televisor vuelve a la pantalla del PIN y no
    reconecta.
13. Al abrir el canal se anota `lastConnectionAt` (como mucho una vez por
    minuto, o antes si llega otra `appVersion`) sin retrasar el canal.

**El panel** (monolito: `pantallas/route.ts`, `[id]/route.ts`)

14. `GET /screens`: los vinculados (no los desvinculados), del más nuevo al más
    viejo, con `connected` (canal abierto ahora; es una foto) y el PIN
    vigente descifrado.
15. Renombrar: 1–60 letras, apunta `PANTALLA_RENOMBRADA`. Desvincular:
    `revokedAt`, corta el canal (regla 12), apunta `PANTALLA_DESVINCULADA`.
    Un id de otro negocio o ya desvinculado → 404 "Ese televisor ya no está
    vinculado. Vuelve a cargar la lista.".

Decisión D1 (2026-12-09, aprobada (a)): **cómo viaja la sesión del televisor.**
(a) **Recomendada:** `Authorization: Bearer <token>`, guardado por la app
del televisor (como el médico, SPEC-14 D1). Funciona entre orígenes (el
frontend va por otro dominio y por ngrok) y con el canal sobre `fetch`
(SPEC-18 D1). (b) Cookie `HttpOnly` como el monolito: protege mejor el
token de un script, pero entre orígenes exige `SameSite=None`, CORS con
credenciales y un origen fijo (hoy `CORS_ORIGINS=*`), y el canal tendría
que aceptar cookies.

Decisión D2 (2026-12-09, aprobada la recomendada): **el PIN y sus frenos.** Recomendada: 3 dígitos
por negocio, como el monolito, con los frenos de la regla 6 (20 fallos por
negocio). Con el código del negocio en la mano son 1000 combinaciones,
pero el freno lleva un barrido completo a ~12 horas y un televisor
vinculado solo puede **leer** la cartelera. Alternativa: 4 dígitos.

Decisión D3 (2026-12-09, aprobada la recomendada): **la versión de la app del televisor.**
Recomendada: sí, `GET /screens/app-version` pública con tres variables de
entorno (`SCREEN_APK_VERSION_CODE`, `SCREEN_APK_VERSION`,
`SCREEN_APK_URL`, solo `https`), como el monolito: la app la consulta al
arrancar para avisar que hay que actualizarla. Alternativa: dejarla para
cuando exista la app Android de DigiTurno.

## Sin cambios / fuera de alcance

- Grupos de TV: su PIN, qué muestra cada grupo y su presentación: **SPEC-21**.
  `/screens/board` y el canal ya leen del televisor lo necesario para que
  SPEC-21 filtre por grupo sin cambiar el contrato.
- Demostración (PIN fáciles reservados, hospital de demostración): no hay
  demostración en DigiTurno (como SPEC-14).
- La voz del llamado y su prueba (`/pantallas/voz/*`): módulo 10.
- La cartelera sin red guardada en el televisor (`pantalla-sin-red`): es del
  frontend; esta spec solo entrega la foto y el canal.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/screens/entities/screen.entity.ts`, `screen-pin.entity.ts` | Nuevas |
| `src/screens/helpers/screen-pin.ts` (+ `.spec.ts`) | Puros: forma del PIN, PIN fácil, sorteo, token, versión de la app |
| `src/screens/screens.service.ts`, `screens.controller.ts` | Panel y PIN (`/screens`, `/screens/pin`, `/screens/:id`) |
| `src/screens/screen-link.service.ts`, `screen-link.controller.ts` | Vincular (público), su freno, versión de la app |
| `src/screens/guards/screen-session.guard.ts`, `decorators/get-screen.decorator.ts`, `dto/screen.dto.ts` | Token del televisor y DTOs |
| `src/screens/screen-board.controller.ts` | `GET /screens/board`, `GET /screens/stream` |
| `src/screens/screens.module.ts`, `src/app.module.ts` | Nuevo módulo |
| `src/blocked-devices/helpers/device-trace.ts`, `device-tracker.service.ts` | Puerta `screen` y su freno (`screenBrake`) |
| `src/doctor-access/helpers/pin-brake.ts` | `PinBrake` acepta su tope por negocio (`SCREEN_FAILS_PER_BUSINESS = 20`) |
| `src/realtime/realtime.service.ts`, `interfaces/realtime-event.ts` | Tope por televisor, corte al desvincular, `screen.unlinked` |
| `.env.template` | Variables de D3 |

## Para el frontend

- Panel **Televisores** (sección `screens`): lista con conectado/última
  conexión/versión, PIN vigente con botón "Crear/cambiar PIN", renombrar y
  desvincular.
- App del televisor: pantalla del PIN (código del negocio + 3 dígitos, con
  `X-Device-Id`), guarda el token, pide `/screens/board` y abre
  `/screens/stream`; con `screen.unlinked` o 401 `screen_unlinked`, borra el
  token y vuelve al PIN.
- Se entrega un prompt al verificar.

## Criterios de aceptación

1. Sin PIN, vincular → 401. Crear PIN → 3 dígitos no fáciles; otro PIN anula
   el anterior; los televisores vinculados siguen.
2. PIN correcto con el código del negocio → 201, "Televisor N", token; PIN de
   otro negocio o código inexistente → 401 con el mismo mensaje.
3. 4 fallos en el mismo equipo → 429 con `Retry-After`, y aparece en
   `GET /blocked-devices` con la puerta `screen`; desbloquear lo deja entrar.
4. `/screens/board` con el token → la misma foto que `/tickets/board`; sin
   token o con uno desvinculado → 401 `screen_unlinked`; con el JWT del
   personal → 401.
5. Canal: recibe `ticket.called`; una tercera conexión cierra la primera;
   desvincular → `screen.unlinked` y el token ya no abre nada.
6. Panel: lista con `connected`, renombrar, 404 de otro negocio.
7. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3)
- [x] Entidades y puros (PIN, token) + unitarias
- [x] PIN y panel (`/screens`, `/screens/pin`, `/screens/:id`)
- [x] Vincular y su freno (puerta `screen`)
- [x] Guard del televisor, `/screens/board`
- [x] Canal del televisor: tope, corte, `screen.unlinked`, última conexión
- [x] Verificación contra la API
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-09: **52/52** en vivo (negocio `s20a-mxgckobt`, script
`verify-spec20.mjs` con el cliente SSE sobre `fetch` de SPEC-18) + 10
unitarias (`src/screens/helpers/screen-pin.spec.ts`: forma, fáciles, sorteo,
token, versión de la app, anotar la conexión y el freno de 20 por negocio).
`build`, `lint` y las 254 pruebas, sin errores.

Criterios: 1 (sin PIN → 401; PIN de 3 dígitos no fácil, uno vigente, el
viejo no vincula y los vinculados siguen), 2 ("Televisor 1/2/3", código en
mayúsculas; PIN malo, mal formado, código inexistente → el mismo 401), 3 (4º
fallo → 429 con `Retry-After`, `GET /screens/link` bloqueado, sale en
`GET /blocked-devices` con `gate: 'screen'`, desbloquear deja vincular), 4
(misma foto que `/tickets/board`; sin token, JWT del personal, token alterado
o desvinculado → 401 `screen_unlinked`; el token del televisor no abre
`/tickets/board` ni `/doctor/desk`), 5 (recibe `settings.changed`; la
tercera conexión cierra la primera; desvincular → `screen.unlinked` y cierre,
el otro televisor sigue), 6 (`connected`, `lastConnectionAt`, `appVersion`
de `TurnosTV/1.2.3`, renombrar con 400/404, otro negocio 404), 7. Además
`GET /screens/app-version` pública.

Sin desviaciones de la spec. Prompt del frontend:
`docs/prompts/SPEC-20-frontend.md`.
