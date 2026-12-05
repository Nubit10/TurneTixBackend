# SPEC-02 — Negocios y cuentas: multi-negocio, login con usuario y contraseña, roles y secciones

Estado: verificada (v3, 2026-12-05). Alcance: módulo 1 de `docs/MIGRACION.md`.
Reemplaza el `User` provisional de SPEC-01 (email + `admin`/`user`) por el
modelo de cuentas del monolito, con negocio. No toca catálogos ni turnos.

> v3 (2026-12-05): D3 cambia. El personal entra **solo con usuario y
> contraseña**: el `username` es **único en toda la plataforma** (no por
> negocio) y el negocio sale de la cuenta. Sale `businessCode` del login.
> Motivo del dueño: los usuarios son nombres de personas, cada una con su
> contraseña. Televisores y médicos (PIN) siguen indicando el código del
> negocio al vincularse.
>
> v2: aplica D1 (rutas nuevas en inglés, error de Nest) y D3 (código del
> negocio en el login). v1 escribía el contrato del monolito.

Origen en el monolito: `lib/usuarios/*` (sobre todo `politica-permisos.ts` y
`contrasenas.ts`), `lib/permissions/rutas.ts`, `lib/auth*.ts`,
`app/api/usuarios/*`, `app/api/cuenta/contrasena`, y pruebas
`tests/{usuarios-*,escalada-permisos,ultimo-administrador,credenciales-cuenta,contrasena-sin-delatar,revocacion-accesos,sesion-personal,permisos-secciones,limite-ingreso}.test.mjs`.

## Problema

Todo módulo que se migre necesita saber **de qué negocio es** cada dato y
**quién** hace cada acción. El monolito supone un solo hospital; SPEC-01 tiene
un usuario genérico con email que no corresponde a cómo entra el personal
(por **nombre de usuario**).

## Solución

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Business` (`businesses`) | `id` | uuid | |
| | `name` | text | |
| | `code` | text, único | Código corto (slug): `[a-z0-9-]`, 3–40. Lo usan televisores y médicos al vincularse (D3) |
| | `timeZone` | text | Por defecto `America/Bogota`. Sustituye la hora de Colombia fija del monolito |
| | `isActive` | bool | Un negocio inactivo no deja entrar a nadie |
| | `createdAt`, `updatedAt` | timestamp | |
| `User` (`users`) | `id` | uuid | |
| | `business` | ManyToOne `Business`, nullable | Null solo para `SUPER_ADMIN` |
| | `fullName` | text | Nombre completo (monolito: `nombre`) |
| | `username` | text | En minúsculas. **Único en toda la plataforma** (v3) |
| | `password` | text, `select:false` | bcrypt **coste 12** (como el monolito) |
| | `role` | enum `SUPER_ADMIN \| ADMIN \| OPERATOR` | |
| | `area` | text, nullable | |
| | `isActive` | bool | |
| | `sections` | text[] | Vacío = las de su rol. Se ignora para ADMIN |
| | `credentialsVersion` | int | Sube al cambiar contraseña; tokens con otra versión caen |
| | `createdAt`, `updatedAt` | timestamp | |
| `RevokedSession` (`revoked_sessions`) | `sessionId` (PK), `userId`, `expiresAt`, `createdAt` | | "Cerrar sesión" invalida el token aunque no haya vencido |

No se migran `esDemostracion` (fuera de alcance) ni la relación con
`Professional` (llega con el módulo de catálogos).

### Token

JWT con `{ id, businessId, role, credentialsVersion, sessionId }`, vigencia
máxima **12 h** (como el monolito). La estrategia JWT rechaza si: el usuario no
existe, está inactivo, su negocio está inactivo, la versión de credenciales
cambió o el `sessionId` está revocado.

Todo service de dominio obtiene el negocio **del token**
(`@GetUser('businessId')`), nunca del cuerpo ni de la URL.

### Secciones y permisos

- Catálogo de secciones portado de `lib/permissions/rutas.ts` (solo las
  vigentes; las comentadas quedan fuera) a `auth/interfaces/sections.ts`. Las
  llaves pasan de hrefs del monolito (`/admin/usuarios`) a llaves estables en
  inglés (`users`, `appointments`, `arrivals`…), con su etiqueta en español.
- Se mantiene `@Auth(...roles)` y se añade `@RequireSection('users')`,
  equivalente a `requireSeccion`.
- `GET /api/auth/sections` devuelve el catálogo, para que el frontend arme el
  menú y el formulario de permisos.
- La política de `lib/usuarios/politica-permisos.ts` se porta **como función
  pura** (`users/helpers/permission-policy.ts`) con sus reglas: un operador con
  la sección Usuarios solo crea/edita cuentas que no alcancen más lejos que la
  suya; solo un administrador crea administradores; toda cuenta debe tener
  dónde entrar; no se puede dejar al negocio sin su último administrador.

### Contrato de API

| Verbo | Ruta | Quién | Cuerpo | Respuesta |
| --- | --- | --- | --- | --- |
| POST | `/api/auth/login` | público | `{ username, password }` | usuario sin password + `business` + `{ token, expiresAt }` |
| POST | `/api/auth/logout` | autenticado | — | 204; revoca la sesión |
| GET | `/api/auth/check-status` | autenticado | — | usuario + token renovado |
| GET | `/api/auth/sections` | autenticado | — | catálogo de secciones |
| PATCH | `/api/auth/password` | autenticado | `{ currentPassword, newPassword }` | 204; sube `credentialsVersion` |
| GET | `/api/users` | sección `users` | `?limit&offset` | usuarios del negocio |
| GET | `/api/users/:id` | sección `users` | — | usuario |
| POST | `/api/users` | sección `users` | `{ fullName, username, role, area?, password, sections? }` | usuario creado |
| PATCH | `/api/users/:id` | sección `users` | parcial (+ `isActive`) | usuario |
| GET | `/api/businesses` | `SUPER_ADMIN` | — | negocios |
| POST | `/api/businesses` | `SUPER_ADMIN` | `{ name, code, timeZone?, admin: { fullName, username, password } }` | negocio + su primer administrador |
| PATCH | `/api/businesses/:id` | `SUPER_ADMIN` | `{ name?, timeZone?, isActive? }` | negocio |

Todos (también `SUPER_ADMIN`) entran igual: usuario y contraseña. Se elimina
`POST /api/auth/register` de SPEC-01: las cuentas las crea un administrador (o
el super admin al crear el negocio). No hay borrado de usuarios: se desactivan.

### Reglas de negocio

1. `username`: 3–40 caracteres, solo `[a-zA-Z0-9._-]`, se guarda en
   minúsculas. `fullName` 3–80. Contraseña 8–200.
2. El login no delata si falló el usuario o la contraseña (ni si el negocio
   está inactivo): mismo mensaje y 401.
3. Intentos de login limitados por usuario+IP (portar
   `limite-ingreso`). Mientras no exista el módulo de seguridad, limitador en
   memoria.
4. Un negocio no puede quedar sin administrador activo.
5. Ninguna ruta devuelve usuarios de otro negocio: un id de otro negocio
   responde **404**, no 403.

## Sin cambios / fuera de alcance

- Cuenta de demostración, PIN de médicos y de televisores (módulos 7 y 9).
- Registro de eventos de auditoría: se deja el punto de llamada listo; el
  registro persistente llega con el módulo 2.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/businesses/**` | Nuevo módulo (entidad, CRUD solo super admin) |
| `src/auth/**` | `User` con negocio y rol; login con usuario y contraseña (v3), logout, cambio de contraseña, sesiones revocadas, secciones, `@RequireSection` |
| `src/users/**` | Nuevo módulo: CRUD de cuentas del negocio + política de permisos |
| `src/seed/**` | Super admin + negocio de prueba (valores de `.env`) |
| `.env.template` | `SEED_SUPER_ADMIN_USERNAME`, `SEED_SUPER_ADMIN_PASSWORD` |

## Criterios de aceptación

1. Super admin crea un negocio con su primer administrador.
2. (v3) Un `username` no se repite entre negocios: crear una cuenta (o el
   primer administrador de un negocio) con un usuario ya tomado en otro
   negocio → 400. Cada usuario entra a su negocio solo con usuario y
   contraseña; enviar `businessCode` → 400.
3. Usuario o contraseña incorrectos → 401 con el mismo mensaje.
4. Cambiar contraseña invalida los tokens anteriores; logout invalida ese token.
5. Operador con sección `users` no puede crear un administrador ni dar
   secciones que no tiene (403).
6. No se puede desactivar ni degradar al último administrador (400).
7. Usuario del negocio A pidiendo `/api/users/:id` del negocio B → 404.
8. Negocio inactivo → sus tokens y su login dan 401.
9. `npm run build`, `npm run lint`, e2e sin errores.

## Progreso

- [x] Decisiones D1 y D3 resueltas y reflejadas aquí
- [x] Entidad `Business` + módulo `businesses`
- [x] `User` con negocio, rol, secciones, versión de credenciales
- [x] Token, estrategia JWT, sesiones revocadas, logout
- [x] Secciones + `@RequireSection` + política de permisos
- [x] Módulo `users` (CRUD) y cambio de contraseña
- [x] Seed
- [x] Verificación de criterios contra Postgres local
- [x] v3: `username` único global, login sin `businessCode`, seed y datos locales
- [x] v3: verificación de criterios 2 y 3 y regresión del resto

## Resultado

**v3** (2026-12-05): 38/38 comprobaciones contra Postgres local (negocios de
prueba borrados al terminar); `build`, `lint` y `test:e2e` sin errores.

- C2: cada admin entra a su negocio solo con usuario y contraseña (sin
  distinguir mayúsculas). Primer admin de un negocio con usuario ya tomado en
  otro → 400 "El usuario del administrador ya está en uso. Elige otro." y el
  negocio no queda creado a medias. Crear en B una cuenta con usuario de A →
  400. Login con `businessCode` → 400.
- C3: usuario o contraseña malos → 401 "Usuario o contraseña incorrectos."
- Regresión de C1, C4–C8 y extras: igual que en v2.
- Datos locales: el admin del negocio `prueba` se renombró a `admin.prueba`
  (es el valor por defecto del seed: `admin.<código>`); `hospital-chinu`
  conserva `admin`. La tabla `users` queda con un único índice UNIQUE en
  `username`.

**v2** (resultados originales):

Verificada el 2026-12-05 contra Postgres local con un script de 34 comprobaciones
(negocios de prueba creados y borrados al terminar). `build`, `lint` y
`test:e2e` sin errores.

| # | Resultado |
| --- | --- |
| 1 | Super admin entra sin `businessCode` y crea negocio + primer ADMIN (201). Código repetido → 400 |
| 2 | Dos negocios con usuario `admin`; cada uno entra al suyo (sin distinguir mayúsculas) |
| 3 | Negocio, usuario o contraseña malos → 401 "Negocio, usuario o contraseña incorrectos." (mismo mensaje) |
| 4 | Cambiar contraseña → 204 y los tokens anteriores (incluidos renovados) dan 401. Logout → 204 y ese token da 401 |
| 5 | Operador con `users`: no crea ADMIN (403), no da secciones que no tiene (403), no toca la cuenta de un ADMIN (403); sí crea cuentas dentro de su alcance. Sin la sección → 403 |
| 6 | Nadie se quita su propio acceso de ADMIN (400); con otro ADMIN activo sí se puede desactivar/degradar al primero. El token de un ADMIN degradado ya no actúa como ADMIN |
| 7 | Usuario del negocio B pidiendo uno de A → 404; las listas solo traen su negocio |
| 8 | Negocio inactivo → sus tokens y su login dan 401 |
| 9 | build, lint, e2e OK |

Extras verificados: `/businesses` → 403 para un ADMIN de negocio; SUPER_ADMIN → 403 en
`/users` (no tiene negocio); catálogo de 16 secciones; `/auth/register` ya no
existe (404); el 9.º intento fallido de login de una cuenta desde la misma IP → 429.

Desviaciones y notas:

- `sections` es **nullable**: `null` = las de su rol (como el monolito). La
  spec decía "vacío"; una lista vacía en un operador la rechaza la política
  ("Selecciona al menos una sección").
- El catálogo no incluye Reportes ni Historial de turnos (vigentes en el
  monolito) porque están fuera de la migración (`PRODUCT.md`). Se añaden con
  su módulo.
- Al promover a ADMIN, `sections` pasa a `null`. Un ADMIN que cambia la
  contraseña de OTRA cuenta también sube su `credentialsVersion`.
- El freno de login no trae la "espera creciente sin IP de fiar" del monolito:
  Nest siempre da una IP (`req.ip`). Detrás de un proxy habrá que activar
  `trust proxy` para que la IP sea la del cliente (módulo de seguridad).
- La auditoría (registro de eventos) queda para el módulo 2.
- Seed: con `STAGE=dev` crea el negocio `prueba` con usuario `admin.prueba` (v3); el
  super admin se crea siempre que haya credenciales en `.env` y no exista uno.
