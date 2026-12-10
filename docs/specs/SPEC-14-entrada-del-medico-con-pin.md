# SPEC-14 — Entrada del médico con PIN y su sesión

Estado: verificada (2026-12-08, v1; aprobada el 2026-12-08: D1 token Bearer,
D2 cabecera `X-Device-Id`, D3 freno por negocio + tope global). Alcance: módulo 7, parte 1. PIN de 6
dígitos por médico (gestión del administrador), entrada del médico con el
código del negocio y su PIN, su sesión (una por médico, cierre por 3 h sin
uso) y el guard que usarán sus acciones. Llamar y cerrar turnos desde el
consultorio: SPEC-15; fin de jornada: SPEC-16 (antes numeradas 14 y 15 en
SPEC-13; el dueño eligió el 2026-12-08 hacer primero la entrada con PIN).

## Problema

Al paciente lo llama **su médico** desde el consultorio; el operador no pasa
turnos (la ventanilla está fuera de alcance). El médico no tiene cuenta: entra
con un PIN. Sin esta entrada no hay quién llame los turnos que SPEC-13 ya pone
en la fila.

Fuente de verdad: `lib/turnos/{reglas-pin,forma-pin,pin-parecido}.ts`,
`lib/consultorio/{sesion-pin,freno-pin,inactividad-reglas,actividad-del-medico}.ts`,
`app/api/medico/pin`, `app/api/profesionales/pines`,
`app/api/profesionales/[id]/pin`, `app/api/consultorio/{sesion,actividad}` y
en el repositorio `asignarPin`, `escribirPin`, `cambiarEstadoPin`,
`eliminarPin`, `profesionalPorPin`, `abrirSesionDeMedico`,
`validarAccesoProfesional`.

## Solución

### Modelo de datos

**`professional_pins`** (uno por médico):

| Campo | Tipo | Notas |
| --- | --- | --- |
| `professionalId` | uuid PK, FK `CASCADE` | |
| `businessId` | uuid | |
| `fingerprint` | text | HMAC del PIN (`SecretsService.fingerprint`) con el negocio: único por (`businessId`, `fingerprint`). Es lo único que valida la entrada |
| `encrypted` | text | Copia cifrada, para volver a dictarlo |
| `isActive` | bool | |
| `createdAt`, `updatedAt` | timestamptz | |

**`professional_sessions`** (monolito: `AccesoProfesional`, sin enlaces):

| Campo | Tipo | Notas |
| --- | --- | --- |
| `id` | uuid | |
| `businessId`, `professionalId` | uuid FK `CASCADE` | |
| `tokenHash` | text único | SHA-256 del token; el token solo viaja al médico |
| `createdAt` | timestamptz | |
| `revokedAt` | timestamptz null | |
| `lastActivityAt` | timestamptz | Lo último que HIZO el médico (no las recargas) |

### Contrato de API

Administrador (sección `professional-pins`; lo que cambia el PIN pide además
la llave `action:manage-pins`, que el administrador tiene siempre):

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/api/professional-pins` | — | 200 `[{ professionalId, name, isActive, shift, office, attendsToday, pin: null \| { isActive, value } }]` | 403 |
| POST | `/api/professionals/:id/pin` | — | 201 `{ pin }` (sorteado) | 400, 404 |
| PUT | `/api/professionals/:id/pin` | `{ pin }` | 200 `{ ok: true }` | 400, 404 |
| PATCH | `/api/professionals/:id/pin` | `{ isActive }` | 200 `{ isActive }` | 400, 404 |
| DELETE | `/api/professionals/:id/pin` | — | 204 | 404 |

`value` (el PIN en claro) solo con la llave; si sale, se apunta
`PIN_CONSULTADO`. Arriba los médicos que atienden hoy, en el orden de sus
consultorios; abajo los demás por nombre.

Médico (sin cuenta):

| Verbo | Ruta | Auth | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/doctor/session/lock` | — | — | 200 `{ blockedUntil: null \| ISO }` (para no dejar escribir un PIN que se va a rechazar) | |
| POST | `/api/doctor/session` | — | `{ businessCode, pin }` | 201 `{ token, professional: { id, name } }` | 400, 401, 429 |
| GET | `/api/doctor/session` | token del médico | — | 200 `{ professional: { id, name, businessId } }` | 401 |
| POST | `/api/doctor/activity` | token del médico | — | 204 | 401 |
| DELETE | `/api/doctor/session` | token del médico | — | 204 | — |

### Reglas de negocio

**El PIN**

1. Seis dígitos, solo números, **uno por médico y único dentro del negocio**
   (el PIN solo ya dice quién es). Dos negocios pueden tener el mismo PIN: la
   entrada lleva el código del negocio.
2. Por defecto lo **sortea** el sistema con el generador criptográfico, nunca
   uno fácil (todos iguales o en escalera: 111111, 123456, 654321). Si sale el
   de otro médico, se vuelve a sortear (hasta 20 veces; si no, 400 "No se pudo
   sortear un PIN libre. Vuelve a intentarlo.").
3. Escrito a mano (`PUT`): 400 "El PIN debe tener 6 dígitos, solo números.",
   400 "Ese PIN es demasiado fácil de adivinar (todos iguales o en escalera).
   Escribe otro.", 400 "Ese PIN ya lo tiene otro médico. Escribe otro.".
4. Sortear, escribir, desactivar o eliminar el PIN **cierra en el acto las
   sesiones abiertas** del médico. Activar no abre ninguna. `PATCH`/`DELETE`
   sin PIN → 400 "Ese médico todavía no tiene PIN." / 204.
5. Desactivar al médico (`PATCH /professionals/:id` con `isActive: false`)
   también cierra sus sesiones.
6. Auditoría, nunca con el PIN: `PIN_ASIGNADO`, `PIN_ESCRITO`, `PIN_ACTIVADO`,
   `PIN_DESACTIVADO`, `PIN_ELIMINADO`, `PIN_CONSULTADO`.

**La entrada**

7. Se busca el negocio por su código (activo) y el PIN por su huella en ese
   negocio. Falla si no existe el negocio, el PIN, está inactivo o el médico
   está inactivo: **siempre el mismo 401** "PIN incorrecto. Te quedan N
   intentos." (no se delata qué falló).
8. El médico tiene que **atender** (servicio y consultorio del día activos,
   `whyNotAttending` con uso `attend`): si no, 400 con el motivo, para no
   dejarlo en una pantalla desde la que no puede llamar.
9. **Una sesión por médico:** entrar cierra la anterior (el otro equipo sale).
   Entrar cuenta como actividad.
10. **Frenos** (nunca por IP: todo el negocio sale por una sola):
    - Por equipo: 4 PIN equivocados seguidos en el mismo equipo lo bloquean 5
      minutos desde el cuarto → 429 con `Retry-After` y "Demasiados intentos
      en este equipo. Espera 5 minutos…".
    - En total: 30 fallos en 15 minutos bloquean 5 minutos a los equipos
      **nuevos**; los equipos donde ya entró un médico siguen entrando.
      Apunta `PIN_FRENO_GLOBAL`.
    - Un acierto limpia los fallos de ese equipo y lo vuelve de confianza.
    - Cada intento apunta `ACCESO_POR_PIN` (éxito o fallo, sin el PIN).

Decisión D2 (2026-12-08): el equipo se reconoce por la cabecera
`X-Device-Id` que genera el frontend (id al azar en `localStorage`); sin ella
cuenta como equipo nuevo.

Decisión D3 (2026-12-08): el freno total es **por negocio** (30 fallos en
15 min) más un tope de servidor de 300 fallos en 15 min.

**La sesión**

11. El token es aleatorio (32 bytes); en la base solo su SHA-256. No vence por
    tiempo; se cierra si el médico sale, entra en otro equipo, le cambian o
    desactivan el PIN, lo desactivan, o pasan **3 horas sin que haga nada**
    → 401 `{ code: 'session_inactive', message: "Tu sesión se cerró por 3
    horas sin uso. Escribe tu PIN para volver." }` y se apunta
    `SESION_MEDICO_INACTIVA`. Cualquier otro token inválido → 401 "Tu sesión
    del consultorio se cerró. Escribe tu PIN para volver.".
12. Actividad: sus acciones (SPEC-15) y `POST /doctor/activity`, que la
    pantalla manda como mucho cada 2 minutos cuando el médico hace clic o
    escribe. Las recargas solas **no** cuentan.
13. `DoctorSessionGuard` + `@GetDoctor()` dan `{ sessionId, professionalId,
    businessId }` a las rutas del consultorio. El token del médico no sirve en
    rutas del personal ni el JWT del personal en las del médico.

Decisión D1 (2026-12-08): el token viaja en el cuerpo y luego en
`Authorization: Bearer`, como el personal.

## Sin cambios / fuera de alcance

- Panel "Equipos bloqueados" (ver y desbloquear equipos, pista del médico con
  PIN parecido): spec propia del módulo 7 después de SPEC-15.
- Enlaces de consultorio (`ACCESO_PROFESIONAL_*`): retirados en el monolito.
- PIN de demostración: no hay demostración.
- La pantalla del consultorio (su fila y su agenda) y llamar: SPEC-15.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/doctor-access/entities/professional-pin.entity.ts`, `professional-session.entity.ts` | Nuevos |
| `src/doctor-access/helpers/pin.ts` (+ `.spec.ts`) | Forma, fácil, sorteo, motivo para no elegir (puros) |
| `src/doctor-access/helpers/pin-brake.ts` (+ `.spec.ts`) | Frenos por equipo y total sobre `RateLimiter` |
| `src/doctor-access/pins.service.ts`, `pins.controller.ts` | Gestión del administrador |
| `src/doctor-access/doctor-session.service.ts`, `doctor-session.controller.ts` | Entrada, sesión, actividad, salida |
| `src/doctor-access/guards/doctor-session.guard.ts`, `decorators/get-doctor.decorator.ts` | Para SPEC-15 |
| `src/doctor-access/doctor-access.module.ts` | Nuevo |
| `src/professionals/professionals.service.ts` | Desactivar cierra sus sesiones |

## Criterios de aceptación

1. Sortear da 6 dígitos no fáciles; escribir uno fácil, mal formado o de otro
   médico del negocio → 400; el mismo PIN en otro negocio sí.
2. Entrar con código + PIN → token; `GET /doctor/session` con él → el médico.
   Entrar en otro equipo cierra la sesión anterior (401).
3. Sortear/escribir/desactivar/eliminar el PIN y desactivar al médico cierran
   su sesión. PIN inactivo o médico inactivo → 401 igual que un PIN malo.
4. Médico sin consultorio del día activo → 400 con el motivo.
5. 4 fallos en un equipo → 429 con `Retry-After`; otro equipo sigue. 30
   fallos en 15 min → equipo nuevo 429, uno de confianza entra.
6. Actividad: con `lastActivityAt` puesto 3 h atrás (SQL) → 401
   `session_inactive`; `POST /doctor/activity` lo mantiene.
7. Sin la llave no sale `value`; con ella sí y se apunta `PIN_CONSULTADO`.
   Otro negocio → 404. Token del médico en una ruta del personal → 401.
8. `npm run build`, `npm run lint` y unitarias sin errores.

## Progreso

- [x] Aprobación del dueño (D1 Bearer, D2 `X-Device-Id`, D3 por negocio + global)
- [x] Entidades y helpers puros + unitarias
- [x] Gestión del PIN
- [x] Entrada, sesión, guard y frenos
- [x] build, lint, unitarias; verificación contra la base

## Para el frontend

- **PIN de médicos** (admin, sección `professional-pins`): `GET
  /api/professional-pins`; botones Sortear (`POST`), Escribir (`PUT { pin }`),
  Activar/Desactivar (`PATCH { isActive }`) y Eliminar (`DELETE`) sobre
  `/api/professionals/:id/pin`. `pin.value` solo llega con la llave de acción.
- **Entrada del médico** (pantalla pública): código del negocio + PIN →
  `POST /api/doctor/session` con la cabecera `X-Device-Id` (id al azar
  guardado en `localStorage`). Guardar `token` y mandarlo como
  `Authorization: Bearer` en las rutas `/api/doctor/*`. Antes de mostrar el
  teclado, `GET /api/doctor/session/lock?businessCode=` con la misma cabecera.
- 401 con `code: 'session_inactive'` o cualquier 401 en `/api/doctor/*` →
  volver a la pantalla del PIN. 429 → mostrar el mensaje y la espera
  (`Retry-After`).
- Mandar `POST /api/doctor/activity` como mucho cada 2 minutos cuando el
  médico hace clic o escribe; "Cambiar de médico" → `DELETE
  /api/doctor/session`.

## Resultado

Verificada el 2026-12-08 contra la base local (negocios `s14a/b/c-mxffv5oi`):
43 comprobaciones en vivo correctas y 9 unitarias (PIN y frenos). Cubre: sorteo,
escritos rechazados (mal formado, fácil, de otro médico), mismo PIN en otro
negocio, nada del PIN en claro en la base; entrada, una sesión por médico,
tokens que no se cruzan con el personal; cierre por 3 h sin uso, por sortear,
desactivar o eliminar el PIN, por desactivar al médico y al salir; 400 a quien
no atiende ("Tu consultorio… Habla con el administrador."); freno por equipo
(3 avisos, 429 con `Retry-After` al cuarto, otro equipo sigue), freno del
negocio (30 fallos: equipo nuevo 429, el de confianza entra, otro negocio no se
bloquea; `PIN_FRENO_GLOBAL` visto en el log), lista con y sin la llave,
permisos y 404 de otro negocio.

Una comprobación del script falló por una expectativa equivocada: esperaba
`PIN_CONSULTADO` guardado. Igual que `ACCESO_POR_PIN`, `PIN_FRENO_GLOBAL` y
`SESION_MEDICO_INACTIVA`, se emite y va al log, pero no está en la lista de
eventos que se guardan (SPEC-03, como el monolito). Sí se guardan
`PIN_ASIGNADO/ESCRITO/ACTIVADO/DESACTIVADO/ELIMINADO`, sin el PIN.

Notas: los frenos viven en memoria (se pierden al reiniciar; ventana de
minutos). Los equipos de confianza también. El tope del servidor (300) solo se
probó en unitarias.
