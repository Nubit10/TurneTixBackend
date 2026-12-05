# SPEC-03 — Auditoría y seguridad: registro de eventos, frenos de peticiones y cifrado

Estado: verificada (2026-12-05). Alcance: módulo 2 de `docs/MIGRACION.md`.

Origen en el monolito: `lib/seguridad/{eventos,tipos,registro,guardar-evento,eventos-guardados,cambios,apuntar,limitador,freno-general,freno-consultas,origen,cifrado}.ts`,
`lib/usuarios/auditoria.ts`, `proxy.ts` (tope por IP) y `lib/permissions/session.ts`
(tope por persona). Pruebas: `tests/{eventos-guardados,origen-y-tope-general,tope-limitador-intentos,ip-del-proxy,cifrado-secretos}.test.mjs`.

## Problema

Los módulos que vienen (catálogos, citas, turnos, PIN de médicos y
televisores) necesitan tres cosas que hoy no existen en DigiTurno:

1. **Dejar rastro** de las acciones que después alguien pregunta ("¿quién
   cambió a este médico de consultorio?", "¿quién rellamó este turno?").
2. **Frenar** a un script, una pestaña en bucle o una cuenta robada antes de
   que sature la fila de pacientes.
3. **Cifrar y sacar huellas** de secretos (enlaces de consultorio, PIN).

Es un módulo **de infraestructura**: casi no trae pantallas nuevas para el
frontend. Lo que sí ve el frontend: respuestas **429 con `Retry-After`** si se
pasa de los topes (ver "Para el frontend").

## Solución

### 1. Registro de eventos (`security-events`)

Tabla `security_events` (entidad `SecurityEvent`):

| Campo | Tipo | Notas |
| --- | --- | --- |
| `id` | uuid | |
| `businessId` | uuid, nullable | Negocio del evento. Null solo si lo hizo el super admin sin negocio |
| `occurredAt` | timestamptz | Monolito: `fecha` |
| `type` | text | De un catálogo cerrado (`EVENTS`), nunca cadenas sueltas |
| `success` | bool | |
| `userId` | uuid, nullable | Quien lo hizo |
| `userName` | text, nullable | Nombre de esa persona **en ese momento** (no se resuelve por relación: la cuenta puede renombrarse o desactivarse) |
| `identifier` | text, nullable | Sobre qué se actuó (usuario afectado, cita, turno) |
| `ip` | text, nullable | |
| `detail` | jsonb, nullable | Sin secretos (ver abajo) |

Índices: `(businessId, occurredAt)`, `(businessId, type, occurredAt)`,
`(businessId, userId, occurredAt)` — los del monolito más el negocio.

Reglas copiadas del monolito:

- **Catálogo cerrado** `EVENTS` en `security/interfaces/security-events.ts`
  con todos los tipos del monolito, con el **mismo texto** (incluidos los tres
  antiguos en minúscula: `citas.importadas`, `citas.datos.purgados`,
  `profesionales.jornadas.recalculadas`). Los nuevos van en MAYÚSCULA_SNAKE.
- **Solo se guarda una lista blanca de éxitos** (decisión del hospital: el
  registro completo no se consultaba y ocupaba espacio):
  `TURNO_RECUPERADO`, `TURNO_RETROCEDIDO`, `TURNO_LLAMADO` (solo si
  `fueraDeOrden` y además `llegoTarde` o `antesDeHora`),
  `CONSULTORIO_TEMPORAL_ASIGNADO/CANCELADO`, `PROFESIONAL_ACTUALIZADO` (solo si
  `origen` es `citas_definitivo` o `ficha_profesionales`),
  `CONSULTORIOS_UNIFICADOS` y `PIN_ESCRITO/ASIGNADO/ACTIVADO/DESACTIVADO/ELIMINADO`.
  Es una tabla de reglas: añadir un tipo es añadir una línea.
- **Los fallos nunca se guardan**: se escriben con `Logger.warn` (tipo,
  identificador, ip, detalle). Los éxitos fuera de la lista no dejan nada.
- **Nunca se guarda un secreto**: las claves `pin`, `pinAnterior`, `pinNuevo`,
  `contrasena`, `password`, `token` se quitan del detalle **a cualquier
  profundidad** (objetos anidados y listas).
- **Nunca tumba la acción que audita**: si la base falla al guardar, se
  registra con `Logger.error` y la acción sigue. No entra en la transacción
  de quien llama (usa su propio repositorio).
- Se **espera** (`await`) la escritura.

API interna (no hay ruta HTTP: el monolito no tiene pantalla para leer el
registro; lo lee el módulo de turnos para la columna "Rellamados"):

```ts
securityEventsService.record({ businessId, type, success, userId, userName, identifier, ip, detail })
securityEventsService.recordMany(entries, signature)   // varios apuntes de una misma acción (monolito: apuntar.ts)
changedFields(before, after)                           // { campo: { before, after } } solo de lo que cambió (monolito: cambios.ts)
```

**Cuentas (conecta SPEC-02):** `users` y `auth` llaman a `record` con los
eventos del monolito (`INICIO_SESION`, `USUARIO_CREADO`, `USUARIO_ACTUALIZADO`
con `changedFields`, `USUARIO_RENOMBRADO`, `USUARIO_CONTRASENA_CAMBIADA`). La
ficha auditable de una cuenta es una lista blanca de campos (`fullName`,
`username`, `role`, `area`, `isActive`, `sections`): la contraseña solo
aparece como el hecho de que cambió. Como esos tipos no están en la lista
blanca, hoy solo sus **fallos** quedan en el log; el día que se quieran
guardar, es una línea.

### 2. Limitador común

Se porta `limitador.ts` a `security/helpers/rate-limiter.ts` y el freno de
login de SPEC-02 pasa a usarlo (mismas cifras: 8 / 50 / 300 en 15 min).

- La clave guarda un **hash** (SHA-256) del identificador en minúsculas, no el
  texto: un usuario de un mega en cada intento no puede llenar la memoria.
- Tope de **50 000** ventanas en memoria. Al llenarse borra primero las
  vencidas y luego las más antiguas, de 5 000 en 5 000, **excepto** las
  cuentas de todo el servidor (`*_total`), que nunca se desalojan.
- Dos usos: `hit` (cuenta cada uso) y `isOverFailures` + `addFailure` +
  `clear` (cuenta solo fallos; un acierto limpia).

### 3. Freno general de la API (guard global)

Cifras del monolito (ventana de 1 minuto):

| Cupo | Tope | Cuenta |
| --- | --- | --- |
| Peticiones por IP | 3 000/min | toda `/api` |
| Mutaciones por IP | 600/min | POST, PUT, PATCH, DELETE |
| Mutaciones por persona | 120/min | por `userId` del token (o por profesional, módulo 7) |

- Las rutas de tiempo real (`/stream`, módulo 8) **no cuentan**.
- Al pasarse: **429** con cabecera `Retry-After: <segundos>` y mensaje
  "Se hicieron demasiadas acciones seguidas. Espera N segundos y vuelve a
  intentarlo."
- Ojo multi-negocio: el tope por IP es **de toda la plataforma**, no por
  negocio. Con varios negocios detrás de una misma IP (o del mismo ngrok)
  comparten cupo; 3 000/min sigue siendo holgado.

### 4. Freno de consultas pesadas

Se porta `freno-consultas.ts` como helper listo para los módulos que lo usan
(importar y purgar citas en el módulo 5): cupo por usuario y por IP con las
cifras del monolito (`importar` 20/60 en 10 min, `purga_vista` 60/300,
`purga` 10/30) y un **semáforo global** de 4 consultas pesadas a la vez
(`MAX_HEAVY_QUERIES`); la que no cabe recibe **503** "El servidor está
generando otros informes en este momento…" sin hacer cola. `historico` y
`estadisticas` no se portan (fuera de la migración).

### 5. IP del cliente

- Variable `TRUST_PROXY` (por defecto vacía). Con `TRUST_PROXY=1`, Express usa
  `trust proxy = 1`: la IP es la **última** de `X-Forwarded-For` (la que
  escribe nuestro proxy), nunca la primera, que la inventa el cliente.
- Sin proxy declarado se usa la IP de la conexión. Con ngrok la conexión viene
  del agente local (`127.0.0.1`/`::1`), así que mientras se prueba con ngrok
  **todos los clientes comparten IP** — igual que un hospital detrás de su
  router, que es para lo que están pensados los topes. Para ver la IP real con
  ngrok: `TRUST_PROXY=1`.

### 6. Cifrado y huellas

Se porta `cifrado.ts` a `security/helpers/secrets.ts` (lo usan los módulos 7
y 9):

- `encrypt` / `decrypt`: AES-256-GCM, IV aleatorio de 12 bytes en cada
  llamada, etiqueta de 16; el resultado (base64) lleva IV + etiqueta +
  cuerpo. `decrypt` devuelve `null` si el texto fue manipulado, no es un
  cifrado o la clave cambió.
- `encryptIfPossible`: devuelve `null` (y avisa por log) si no hay clave.
- `fingerprint`: HMAC-SHA256 con la clave del servidor, para buscar un PIN sin
  guardarlo en claro.
- Clave: `SECRETS_KEY`; si falta, `JWT_SECRET`. Pasada por SHA-256 (32 bytes).

## Sin cambios / fuera de alcance

- **Comprobación de `Origin` (CSRF)**: el monolito la necesita porque su sesión
  va en una cookie que el navegador manda solo. Aquí el token va en la
  cabecera `Authorization`, que una página ajena no puede añadir: no aplica.
  CORS sigue como en SPEC-01.
- **Red del hospital, ubicación de IP, equipo legible (User-Agent), frenos y
  bloqueos de PIN, historial de bloqueos**: son de la entrada con PIN (módulos 7
  y 9) y se especifican con ellos.
- **Pantalla para consultar el registro**: el monolito no la tiene.
- Cuenta de demostración (fuera de la migración).

## Para el frontend

- No hay rutas nuevas.
- Cualquier ruta puede responder **429** con `Retry-After` y un mensaje en
  español: mostrar el mensaje tal cual y no reintentar en bucle.
- `/auth/login` sigue igual (sus 429 ya existían).

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/security/**` | Nuevo módulo: entidad `SecurityEvent`, `SecurityEventsService`, catálogo `EVENTS`, lista blanca, `changedFields`, limitador, freno general (guard global), freno de consultas pesadas, cifrado, IP del cliente |
| `src/auth/**` | El freno de login usa el limitador común; registra `INICIO_SESION` y `USUARIO_CONTRASENA_CAMBIADA` |
| `src/users/**` | Ficha auditable y apuntes de cuenta (`helpers/account-audit.ts`) |
| `src/main.ts` | `trust proxy` según `TRUST_PROXY` |
| `.env.template` | `TRUST_PROXY`, `SECRETS_KEY`, `MAX_HEAVY_QUERIES` |

## Criterios de aceptación

1. Un evento de la lista blanca (p. ej. `CONSULTORIOS_UNIFICADOS`, éxito) se
   guarda con su negocio; uno fuera de la lista o un fallo no se guarda.
2. Un `pin`/`token`/`password` en el detalle, aunque venga anidado o dentro de
   una lista, no llega a la tabla.
3. Si la base falla al guardar, `record` no lanza.
4. `TURNO_LLAMADO` y `PROFESIONAL_ACTUALIZADO` solo se guardan con su condición.
5. `changedFields` solo devuelve lo que cambió (listas iguales no cuentan).
6. El limitador no pasa de 50 000 ventanas con identificadores nuevos, sigue
   contando tras hacer sitio y nunca desaloja las `*_total`.
7. La mutación 121 de un usuario en un minuto → 429 con `Retry-After`; sus
   lecturas no gastan ese cupo. La 601 desde una IP → 429.
8. Con `TRUST_PROXY=1`, la IP es la última de `X-Forwarded-For`.
9. Cifrado: ida y vuelta igual; dos cifrados distintos del mismo texto; texto
   o etiqueta manipulados, basura u otra clave → `null`.
10. El login de SPEC-02 sigue frenando igual (9.º fallo → 429) y la regresión
    de SPEC-02 pasa.
11. `npm run build`, `npm run lint`, e2e y las pruebas unitarias nuevas sin errores.

## Progreso

- [x] Aprobada por el dueño
- [x] Catálogo `EVENTS`, lista blanca y limpieza de secretos (con pruebas unitarias)
- [x] Entidad `SecurityEvent` y `SecurityEventsService` (`record`, `recordMany`, `changedFields`)
- [x] Limitador común; freno de login migrado a él
- [x] Freno general (guard global, 429 + `Retry-After`)
- [x] Freno de consultas pesadas y semáforo
- [x] `TRUST_PROXY` e IP del cliente
- [x] Cifrado y huellas
- [x] Apuntes de cuentas en `users` y `auth`
- [x] Verificación de criterios contra Postgres local

## Resultado

Verificada el 2026-12-05. `build` y `lint` sin errores; 23 pruebas unitarias
(`src/security/security.spec.ts`) y e2e en verde; regresión de SPEC-02 38/38;
7 comprobaciones en vivo contra Postgres local (negocios de prueba borrados).

| # | Resultado |
| --- | --- |
| 1 | Unitaria: un `CONSULTORIOS_UNIFICADOS` exitoso se guarda con su `businessId`; `USUARIO_CREADO`, `INICIO_SESION` y cualquier fallo no. En vivo: tras la regresión de SPEC-02 la tabla quedó en 0 filas y los fallos salieron en el log (`[Seguridad] INICIO_SESION {...motivo}`) |
| 2 | `pin`, `pinNuevo`, `token`, `password`, `contrasena` se quitan anidados y dentro de listas; una fecha se conserva |
| 3 | Con la base fallando, `record` resuelve sin lanzar y deja `Logger.error` |
| 4 | `TURNO_LLAMADO` solo con `fueraDeOrden` + (`llegoTarde` o `antesDeHora`); `PROFESIONAL_ACTUALIZADO` solo con `origen` `citas_definitivo`/`ficha_profesionales` |
| 5 | `changedFields` devuelve solo lo cambiado; listas iguales no cuentan |
| 6 | Con tope 1 000 y 5 000 claves nuevas, el mapa no pasa de 1 000; sigue contando tras hacer sitio; `*_total` nunca se desaloja |
| 7 | En vivo: la mutación 121 de un usuario → 429 "Se hicieron demasiadas acciones seguidas. Espera N segundos…" con `Retry-After`; sus GET siguen en 200 y otra persona no queda frenada. Una IP que pasa de 600 mutaciones/min → 429 con `Retry-After`; sus lecturas siguen en 200 |
| 8 | Segunda instancia con `TRUST_PROXY=1`: 8 fallos de login con la misma primera IP pero distinta última → el 9.º da 401; con distinta primera y la misma última → 429. Cuenta la última |
| 9 | Ida y vuelta, IV distinto cada vez, manipulación de cuerpo/etiqueta, basura y otra clave → `null`; la huella depende de la clave |
| 10 | El freno de login sigue: 9.º fallo → 429. Regresión SPEC-02 38/38 |
| 11 | build, lint, 23 unitarias, e2e OK |

Desviaciones y notas:

- El freno por persona es un **interceptor** global (no guard): los guards
  globales corren antes que la autenticación de cada ruta y todavía no saben
  quién es. El de IP sí es guard global.
- Con ngrok sin `TRUST_PROXY`, toda petición llega desde `::1`: el frontend
  y las pruebas locales comparten el cupo por IP (600 mutaciones/min).
- `USUARIO_CREADO` exitoso lleva la ficha auditable (nombre, usuario, rol,
  área, activo, secciones) como detalle; hoy no se guarda (fuera de la lista
  blanca), solo queda listo.
- Hoy ninguna ruta produce eventos de la lista blanca: los producirán
  catálogos (módulo 3), turnos (6) y PIN (7).
