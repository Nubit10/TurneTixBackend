# SPEC-17 — Equipos bloqueados por PIN y cierres que no llegaron

Estado: verificada (2026-12-08, v2; aprobada el 2026-12-08: D1 en memoria, D2 sin `geoip-lite` ni redes registradas, D3 cierres aquí). Alcance: módulo 7, parte 3 (panel
"Equipos bloqueados") y el aviso de cierres del consultorio sin red que quedó
fuera de SPEC-15 (D3). Toca `src/doctor-access` (freno de PIN), una carpeta
nueva `src/blocked-devices`, `src/doctor-desk` (lo que manda "Siguiente") y
`src/tickets` (avisos para "Turnos en curso"). No toca televisores (módulo 9).

> v2 (2026-12-08, al implementar): qué cierres se anotan (regla 15) y que el
> barrido no quita el aviso (regla 18), como el monolito (`faltaElCierre`).

## Problema

1. Cuando un médico escribe mal el PIN 4 veces seguidas, su equipo queda
   bloqueado 5 minutos (SPEC-14). Hoy nadie del negocio se entera ni puede
   hacer nada: el médico espera o llama a soporte. En el monolito el
   administrador ve los equipos bloqueados, sabe **qué computador** es (todo
   el negocio sale por una sola IP, así que la IP no sirve), a **qué médico
   se parecían** los PIN equivocados, y lo puede **desbloquear** antes de
   tiempo. También ve el historial de intentos de las últimas 72 h, aunque no
   lleguen a bloquear.
2. Si el consultorio pierde la red, la pantalla del médico guarda
   "Atendido" / "No se presentó" en una cola del navegador y los reenvía al
   volver (eso es del frontend; el backend ya los acepta repetidos, regla 17
   de SPEC-15). Si uno no entra nunca, el turno acaba cerrado por el barrido
   (SPEC-16) y nadie se entera. El monolito avisa al administrador cuando un
   cierre lleva más de 10 minutos sin llegar.

## Solución

```
PIN equivocado → DoctorSessionService.reject → PinBrake.fail
     │                                   └─ 4º fallo → DeviceBlocks.block (rastro + pista)
     └─ intento apuntado en PinAttempts (por equipo, 72 h)

Admin → GET  /api/blocked-devices                 → bloqueos vigentes de SU negocio
Admin → GET  /api/blocked-devices/history         → historial de bloqueos + intentos por equipo
Admin → POST /api/blocked-devices/:id/unlock      → levanta el bloqueo (idempotente)

Médico → POST /api/doctor/tickets/next { …, pendingCloses } → UnrecordedCloses.note
Personal → GET    /api/tickets/unrecorded-closes            → los que pasan de 10 min
Personal → DELETE /api/tickets/unrecorded-closes/:ticketId  → ya lo revisó
```

### Modelo de datos

Sin tablas nuevas (D1): todo vive en memoria del proceso, acotado, como en el
monolito. Es un freno de ritmo y un aviso del día, no un registro clínico; lo
que importa queda en el log y en `security_events`.

| Estructura (memoria) | Clave | Contenido | Tope |
| --- | --- | --- | --- |
| Bloqueos de equipo | `id` al azar (16 bytes, base64url, 22 caracteres) | `businessId`, `gate`, `deviceKey` (nunca sale), `ip`, `from`, `until`, `identification`, `trace`, `looksLike`, `unlocked` | 500; se purgan al vencer |
| Historial de bloqueos | `id` del bloqueo | lo anterior + `unlock { by, at }` + `enteredAfter { name, at }` | 2 000 |
| Intentos por equipo | `businessId:gate:code` | fallos (momentos), bloqueos (momentos), IPs (máx. 20), `blockedUntil`, `looksLike`, `identification`, `enteredAfter`, `unlock` | 2 000 equipos, 500 momentos por equipo, 72 h |
| Nombre del equipo | `gate:deviceKey` | último médico que entró ahí | 2 000 |
| Pistas de PIN | `gate:deviceKey` | cuenta de intentos parecidos por médico (solo nombre) | 2 000 |
| IP de confianza del negocio | `businessId:ip` | último acceso bueno y cuántos (D2) | 200 por negocio, 7 días |
| Cierres sin registrar | `ticketId` | `businessId`, `professionalId`, código, tipo, `queuedAt`, médico, consultorio, `audited` | se limpian al cambiar de día |

### Contrato de API

| Verbo | Ruta | Rol | Cuerpo / query | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/blocked-devices` | `@RequireSection('blocked-devices')` (solo ADMIN) | — | `{ blocks: Block[] }`, más nuevo primero, `Cache-Control: no-store` | 401, 403 |
| GET | `/blocked-devices/history` | igual | `hours` 1–168 (def. 72), `limit` 1–200 (def. 100) | `{ history: HistoryRow[], attempts: AttemptRow[], hours }` | 400 "El rango del historial no es válido." |
| POST | `/blocked-devices/:id/unlock` | igual | — | `{ unlocked: true }` (también si ya estaba) | 400 "El aviso de bloqueo no es válido." (forma del id), 404 "Ese bloqueo ya no existe: el equipo ya puede intentarlo." (no existe, venció o es de otro negocio) |
| POST | `/doctor/tickets/next` | sesión del médico (SPEC-15) | **nuevo, opcional:** `pendingCloses: { ticketId: uuid, type: 'attended' \| 'absent', queuedAt: ISO }[]`, máx. 50 | igual que hoy | 400 si pasa de 50 o la forma no vale, **sin llamar a nadie** |
| GET | `/tickets/unrecorded-closes` | `@RequireSection('tickets')` | — | `{ notices: { ticketId, code, type, queuedAt, professional, office }[] }`, más viejo primero | 401, 403 |
| DELETE | `/tickets/unrecorded-closes/:ticketId` | igual | — | `{ dismissed: boolean }` | 400 (no es uuid) |

```ts
type Gate = 'doctor';              // 'screen' llega con el módulo 9
type Network = 'local' | 'probable' | 'outside' | 'unknown';
interface Trace {
  device: string;    // "Windows 10 · Chrome 130", o "Equipo desconocido"
  code: string;      // 6 caracteres, estable por navegador y puerta
  network: Network;
  location: string;  // "Red local", "Probablemente del negocio", "Fuera del negocio", "Ubicación no disponible"
}
interface Block {
  id: string; gate: Gate; ip: string | null;
  from: string; until: string;          // ISO
  identification: string | null;        // último médico que entró en ese equipo
  looksLike: string | null;             // pista: nombre del médico, nunca el PIN
  device: string; code: string; network: Network; location: string;
}
interface HistoryRow extends Block {
  unlock: { by: string; at: string } | null;
  enteredAfter: { name: string; at: string } | null;
  timesBlocked: number;                 // del mismo navegador en la ventana
}
interface AttemptRow {
  key: string;                          // `${gate}-${code}`
  gate: Gate; device: string; code: string; network: Network; location: string;
  ip: string | null; ipCount: number;
  failedAttempts: number; firstAttempt: string; lastAttempt: string;
  timesBlocked: number; blockedNow: boolean;
  looksLike: string | null; identification: string | null;
  enteredAfter: { name: string; at: string } | null;
  unlock: { by: string; at: string } | null;
}
```

### Reglas de negocio

**Bloqueo de un equipo**

1. El bloqueo nace en el 4º PIN equivocado seguido del mismo equipo
   (`X-Device-Id`, SPEC-14) y dura **5 minutos desde ese fallo**. Lleva un id
   al azar que es lo único que ve el panel: el `X-Device-Id` nunca sale del
   servidor, tampoco el PIN intentado. Si el equipo ya está bloqueado, no se
   crea otro (el aviso sale una sola vez).
2. El bloqueo es del **negocio del intento** que lo disparó (por el código
   del negocio). Un intento con un código de negocio que no existe no crea
   bloqueo visible en ningún panel: solo el freno de SPEC-14 y el log.
3. Un equipo sin `X-Device-Id` no se bloquea (no hay a quién), como hoy.
4. Apunta `PIN_EQUIPO_BLOQUEADO` (fallo; va al log, no a la base) con el id
   del bloqueo, minutos, hasta, rastro y pista. Nunca el PIN ni el equipo.

**Cómo se reconoce el equipo (rastro)**

5. `device`: sistema y navegador del `User-Agent` con un analizador propio de
   tablas (Windows 10/8.1/8/7, Android N, iOS N.N, macOS N.N, ChromeOS, Linux;
   Edge, Opera, Firefox, WebView, Chrome, Safari; primera regla que coincide).
   Máx. 512 caracteres. Se puede falsear: sirve para reconocer, no de prueba.
6. `code`: 6 caracteres en mayúscula de la huella HMAC
   (`SecretsService`, SPEC-03) de `codigo-de-navegador:<gate>:<deviceId>`.
   Mismo navegador → mismo código; desde el código no se llega al id.
7. `network` / `location` (D2): IP vacía o inválida → `unknown` "Ubicación no
   disponible"; privada (10/8, 127/8, 172.16/12, 192.168/16, 169.254/16,
   100.64/10, `::1`, `fc`/`fd`, `fe8`–`feb`, IPv4 mapeada) → `local` "Red
   local"; IP con un acceso bueno de ese negocio en los últimos 7 días →
   `probable` "Probablemente del negocio"; cualquier otra → `outside` "Fuera
   del negocio". Acceso bueno = login del personal o PIN correcto de ese
   negocio.

**Pista: a quién se parecía el PIN**

8. Un PIN equivocado "se parece" al de un médico activo del negocio si
   difiere en **una cifra**, o en **dos vecinas cambiadas de sitio**. Solo
   cuenta si se parece a **un solo** médico. Cada intento parecido suma uno
   al nombre de ese médico en ese equipo; al bloquearse, el bloqueo se lleva
   el nombre con más intentos (empate → ninguno) y la cuenta vuelve a cero.
9. Es una pista, no una prueba: nunca sale el PIN intentado, ni el del
   médico, ni cuántas cifras acertó; solo el nombre. Un acierto borra las
   pistas de ese equipo.

**Quién entró ahí**

10. Un PIN correcto recuerda el nombre del médico en ese equipo
    (`identification` de bloqueos futuros) y anota `enteredAfter` en los
    bloqueos de ese mismo navegador de las **12 h anteriores** que no lo
    tengan, y en su fila de intentos si su último fallo es de esas 12 h.
    Si después vuelve a fallar, ese `enteredAfter` ya no se muestra en la fila
    de intentos.

**El panel**

11. Solo el ADMIN del negocio (`blocked-devices` es `adminOnly`: ni un
    operador con "PIN de médicos"). Cada negocio ve solo sus bloqueos e
    intentos; el super admin, 403 (no tiene negocio).
12. Desbloquear: el id debe tener la forma (22 caracteres `A-Za-z0-9_-`) o
    400. Si no existe, venció o es de otro negocio → 404. Si existe: se marca
    levantado (se conserva hasta vencer, para que repetir responda igual),
    se borran los fallos de ese equipo y el equipo puede volver a intentar
    al instante. La primera vez apunta `PIN_EQUIPO_DESBLOQUEADO` (éxito, **se
    guarda** en `security_events`: se añade a la lista blanca) con el usuario,
    el id del bloqueo y la identificación; repetirlo no apunta nada.
13. El historial muestra, del más nuevo al más viejo, los bloqueos de la
    ventana con quién lo levantó y cuándo, quién entró después y cuántas
    veces se bloqueó ese mismo navegador en la ventana. Los intentos: una
    fila por equipo (puerta + código) con al menos un fallo en la ventana
    (nunca más atrás de 72 h aunque se pidan 168), ordenadas por el último
    intento, con conteo de fallos, primera y última vez, última IP y cuántas
    IP distintas, veces bloqueado y si lo está ahora.
14. Todo en memoria: un reinicio libera los equipos y vacía el historial. El
    log conserva cada bloqueo con su rastro.

**Cierres que no llegaron**

15. `POST /doctor/tickets/next` puede traer `pendingCloses` (lo que la cola
    del navegador aún no logró mandar). No se cree: solo se anota un cierre
    si el turno es **de ese médico, de hoy y le falta su cierre**: está
    `CALLED` o `IN_SERVICE`, o `ATTENDED` con `autoClosed` (lo cerró solo un
    llamado o el barrido, no el médico). Se anota **antes** de llamar: el
    llamado cierra solo al paciente de adentro. Anotar nunca frena el llamado: si falla, va al log y
    "Siguiente" sigue.
16. Un turno se anota una sola vez: el primer reporte manda la hora. La hora
    del navegador (`queuedAt`) no se cree si es inválida o del futuro: se
    cuenta desde que llegó el reporte.
17. Se avisa cuando lleva **10 minutos** sin entrar. Al pasar los 10 minutos
    se apunta `CIERRE_SIN_REGISTRAR` una sola vez por turno (al log) con
    código, tipo, médico y consultorio.
18. El cierre del médico que por fin entra (`attended`, `absent` o
    `confirm-close`) quita el aviso; el barrido de SPEC-16 **no** (es un
    cierre automático: el del médico sigue sin llegar). El personal con "Turnos en curso" lo puede descartar.
    Lo de días anteriores (día del negocio) se limpia solo.
19. Los avisos no llevan nombre ni documento del paciente: código, tipo,
    médico, consultorio y hora. Cada negocio ve solo los suyos.
20. En memoria de un solo proceso: un reinicio borra los avisos (limitación
    aceptada, igual que en el monolito).

Decisión D1 (2026-12-08): bloqueos, historial y avisos en **memoria**, como
el monolito.

Decisión D2 (2026-12-08): **sin** `geoip-lite` ni redes registradas en
Ajustes; solo local / probable (aprendida de accesos buenos del negocio) /
fuera.

Decisión D3 (2026-12-08): los cierres que no llegaron van **en esta spec**.

## Para el frontend

Prompt listo en `docs/prompts/SPEC-17-frontend.md`:

- Página "Equipos bloqueados" (solo ADMIN): `GET /blocked-devices` cada 20 s,
  tarjetas con equipo, código, red, pista y cuenta regresiva; botón
  Desbloquear (`POST /blocked-devices/:id/unlock`). Historial con dos
  pestañas (bloqueos e intentos por equipo) y filtro local por código o IP.
- "Turnos en curso": aviso de `GET /tickets/unrecorded-closes` con "Ya lo
  revisé" (`DELETE`).
- Consultorio: "Siguiente" manda `pendingCloses` con lo que siga en la cola
  sin red.

## Sin cambios / fuera de alcance

- La cola del navegador (guardar y reenviar cierres): es del frontend. Aquí
  solo lo que el backend recibe y avisa.
- Televisores (`gate: 'screen'`): con el módulo 9; el código ya deja la puerta.
- El aviso del panel que relee cada 20 s (es del frontend; aquí solo `GET
  /blocked-devices`). Avisos en vivo: módulo 8.
- Redes registradas en Ajustes y ubicación por base de IP (si D2 queda como
  se recomienda).
- Filtro por puerta / búsqueda por código o IP del historial: el monolito lo
  hace en el navegador sobre lo que ya llegó; queda al frontend.
- PIN de demostración y cuenta de demostración: no hay demostración.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/blocked-devices/blocked-devices.module.ts`, `.controller.ts`, `.service.ts` | Nuevos. Rutas del panel |
| `src/blocked-devices/dto/history-query.dto.ts` | Nuevo. `hours`, `limit` |
| `src/blocked-devices/helpers/device-blocks.ts` | Nuevo, puro. Bloqueos vigentes, desbloqueo idempotente, topes |
| `src/blocked-devices/helpers/block-history.ts`, `pin-attempts.ts` | Nuevos, puros. Historial y fila por equipo |
| `src/blocked-devices/helpers/device-trace.ts`, `user-agent.ts`, `trusted-ips.ts` | Nuevos, puros. Rastro, equipo legible, IP de confianza |
| `src/blocked-devices/helpers/similar-pin.ts`, `pin-hints.ts` | Nuevos, puros. PIN parecido y pistas |
| `src/blocked-devices/helpers/*.spec.ts` | Nuevos. Unitarias de lo puro |
| `src/doctor-access/helpers/pin-brake.ts` | Desbloquear un equipo (borra sus fallos) |
| `src/doctor-access/doctor-session.service.ts` | En fallo: intento, pista, bloqueo y su evento; en acierto: nombre, `enteredAfter`, IP de confianza. Pasa `User-Agent` |
| `src/doctor-access/pins.service.ts` | Comparar el PIN intentado con los del negocio (descifrados, nunca salen) |
| `src/auth/auth.service.ts` | Login bueno apunta la IP de confianza del negocio |
| `src/security/helpers/saved-events.ts` | `PIN_EQUIPO_DESBLOQUEADO` a la lista blanca |
| `src/tickets/unrecorded-closes.service.ts`, `helpers/unrecorded-closes.ts` (+ spec) | Nuevos. Registro de avisos |
| `src/tickets/tickets.controller.ts` (o nuevo controller) | `GET`/`DELETE /tickets/unrecorded-closes` |
| `src/doctor-desk/dto/doctor-desk.dto.ts`, `ticket-calls.service.ts` | `pendingCloses` en "Siguiente"; los cierres resuelven el aviso |
| `src/app.module.ts` | Registra `BlockedDevicesModule` |

## Criterios de aceptación

1. 4 PIN equivocados en un equipo → el 5º, aunque sea correcto, 429; `GET
   /blocked-devices` lo muestra con `device`, `code`, `network`, `until` ≈
   5 min, sin PIN ni `X-Device-Id` en la respuesta.
2. Desbloquear → el equipo entra con el PIN correcto al instante; repetir →
   200 `{ unlocked: true }` y un solo `PIN_EQUIPO_DESBLOQUEADO` en la base.
3. Id con otra forma → 400; id inexistente → 404; id de otro negocio → 404,
   y su panel no lo lista.
4. Operador (aunque tenga "PIN de médicos") → 403; super admin → 403; sin
   token → 401.
5. 4 intentos parecidos al PIN de un médico → `looksLike` con su nombre;
   parecidos a dos médicos o a ninguno → `null`.
6. Después el mismo navegador acierta → `enteredAfter` en su bloqueo y en su
   fila de intentos; otro navegador que acierta no lo anota.
7. Un fallo sin bloqueo aparece en `attempts` con 1 intento; varios del mismo
   equipo, una fila; dos equipos, dos filas, la del último intento arriba.
8. IP privada → `local`; IP pública con login bueno del negocio →
   `probable`; sin ninguno → `outside`.
9. `hours=0` o `limit=500` → 400.
10. "Siguiente" con un cierre pendiente de su paciente → a los 10 min aparece
    en `GET /tickets/unrecorded-closes` con código, consultorio, médico y
    tipo, sin nombre del paciente; el de otro médico o ya cerrado no se anota;
    51 pendientes → 400 sin llamar a nadie; el cierre que entra lo quita;
    `DELETE` lo descarta.
11. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3 como se recomendaron)
- [x] Helpers puros + unitarias
- [x] Bloqueos, pistas y rastro en el freno de PIN
- [x] Rutas del panel
- [x] Cierres que no llegaron
- [x] Verificación contra la base
- [x] Prompt para el frontend
- [ ] El frontend lo prueba por el túnel

## Resultado

Verificada el 2026-12-08.

- `npm run build` y `npm run lint` limpios; Jest 17 suites, 215 pruebas
  (19 nuevas: rastro, PIN parecido, pistas, IP de confianza, bloqueos,
  historial, intentos y avisos de cierres).
- En vivo, **61/61** (negocio `s17a-mxfk7e84`, script `verify-spec17.mjs`
  del scratchpad). Cubre: 4 fallos → 429 y el 5º correcto también; tarjeta
  con equipo, código de 6, red `probable` (IP con login bueno del admin),
  pista "ANA", 5 min, sin `X-Device-Id`/PIN/negocio en la respuesta; log del
  bloqueo; operador con "PIN de médicos" 403 en las tres rutas, super admin
  403, sin token 401; otro negocio no lo ve y su desbloqueo da 404; id mal
  formado 400, inexistente 404; desbloquear 200 dos veces con un solo
  `PIN_EQUIPO_DESBLOQUEADO` en la base y entrada inmediata; historial con
  quién desbloqueó y "después entró"; intentos (fila por equipo, red
  `outside`, Android, la última arriba); bloqueo desde red local sin pista;
  el mismo navegador de ANA parecido a LUIS (identificación + pista, 2 veces,
  "después entró" se apaga al volver a fallar); `hours`/`limit` fuera de
  rango 400; código de negocio inexistente bloquea pero no sale en ningún
  panel. Cierres: se anota el turno llamado (no el de otro médico ni el en
  espera), aviso sin nombre del paciente, operador sin `tickets` 403, otro
  negocio vacío, `CIERRE_SIN_REGISTRAR` en el log, el cierre del médico lo
  quita, hora del futuro no avisa, 51 pendientes 400 sin llamar, mal formado
  400, `DELETE` (malo 400, otro negocio `false`, propio `true`), un cierre a
  mano no se anota.

Notas:
- Las IP `probable`/`outside` se probaron con la API arrancada con
  `TRUST_PROXY=1` (para mandar `X-Forwarded-For`); en local sin proxy todo
  llega como `::1` → "Red local". La API se dejó otra vez sin esa variable.
- El freno de SPEC-14 (`PinBrake`) ahora vive en `DeviceTrackerService`
  (`doctorBrake`), para que el desbloqueo del panel lo limpie
  (`PinBrake.release`). `BlockedDevicesModule` es global para que la entrada
  con PIN y el login del personal lo usen sin ciclo con `AuthModule`.
- El barrido de fin de jornada no se tocó (regla 18, v2).
