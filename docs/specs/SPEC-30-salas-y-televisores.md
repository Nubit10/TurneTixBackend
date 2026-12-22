# SPEC-30 — Salas y televisores: cada sala con sus televisores, cada televisor con su PIN

Estado: verificada (2026-12-10, v1; aprobada el 2026-12-10 con D1–D5 recomendadas). Alcance: módulo 9
(televisores). **Reemplaza** los grupos de TV de SPEC-21 y el PIN general de
SPEC-20. Toca `src/screens`, `src/screen-groups` (pasa a ser solo el filtro por
televisor), `src/rooms` (nuevo), el canal en vivo y el catálogo (regla de no
borrar lo que usa un televisor). El diseño de la pantalla de cada televisor va
en SPEC-31.

## Problema

En el monolito (y en SPEC-20/21) el televisor se vincula primero con un PIN
general o con el PIN de un "grupo", y después se acomoda. Un grupo es una
lista de cobertura con un PIN compartido: todos sus televisores muestran lo
mismo, y el panel no se parece a lo que el negocio tiene en el edificio.

El dueño lo quiere como es en la realidad: un negocio tiene **salas** (por
ejemplo "Sala de espera Odontología", en el piso 1), y **dentro de cada sala
hay televisores**. Cada televisor tiene **su propio PIN** y decide **qué
muestra** (qué servicios, programas y especialidades). Se pueden crear n salas
y n televisores en cada una, y ordenar las salas por piso.

## Solución

```
Admin  POST /rooms { name, floor }                    ──► sala
Admin  POST /rooms/:id/screens { name, showAll, coverage } ──► televisor + PIN de 3 dígitos
TV     POST /screens/link { businessCode, pin }        ──► ESE televisor queda conectado (token)
TV     GET /screens/board, /screens/stream             ──► filtrado por lo que muestra ESE televisor
Admin  PATCH /screens/:id { … }                        ──► cambia en vivo (`screen.changed`)
```

El televisor **existe antes** de conectar el aparato: el administrador lo crea
en una sala, el sistema le da un PIN, y quien instala la app Turnos TV escribe
el código del negocio y ese PIN. Si el aparato se daña, se instala otro con el
mismo PIN y reemplaza al anterior (D2).

### Modelo de datos

**`rooms`** (nueva)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `id` | uuid PK | |
| `businessId` | uuid FK → `businesses` (CASCADE) | |
| `name` | text | 1–60, único por negocio sin mayúsculas ni espacios de más (`nameKey`) |
| `nameKey` | text | Único (`businessId`, `nameKey`) |
| `floor` | text null | 1–40, texto libre ("Piso 1", "Sótano"). Null = sin piso (D1) |
| `position` | int | Orden en el panel (0, 1, 2…) |
| `createdBy` | uuid null | |
| `createdAt`, `updatedAt` | timestamptz | |

**`screens`** (cambia: el televisor nace en el panel)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `id` | uuid PK | Va en el token (`<id>.<secreto>`) |
| `businessId` | uuid FK (CASCADE) | |
| `roomId` | uuid FK → `rooms` (RESTRICT) | **Nuevo**. Siempre en una sala |
| `name` | text | 1–60, único dentro de la sala (`nameKey`) |
| `nameKey` | text | **Nuevo**. Único (`roomId`, `nameKey`) |
| `position` | int | **Nuevo**. Orden dentro de la sala |
| `pinHash` | text null | **Nuevo**. Huella con clave del PIN (mismo esquema de SPEC-20). Único (`businessId`, `pinHash`) |
| `pinEncrypted` | text null | **Nuevo**. Cifrado (SPEC-03), para mostrarlo en el panel |
| `tokenHash` | text null | **Ahora null** = sin aparato conectado. Único cuando no es null |
| `linkedAt` | timestamptz null | **Nuevo**. Cuándo se conectó el aparato actual |
| `lastConnectionAt`, `appVersion` | | Como SPEC-20 |
| `showAll` | boolean | **Nuevo**. true = muestra todo el negocio (D3) |
| `presentation` | jsonb null | **Nuevo**. La columna Servicio de este televisor (antes del grupo, SPEC-21 regla 14) |
| `layout`, `media` | jsonb null | SPEC-31 |
| `createdBy` | uuid null | **Nuevo** |
| `createdAt`, `updatedAt` | timestamptz | `updatedAt` nuevo |

Se quitan: `screens.revokedAt` (desvincular ahora deja `tokenHash` en null),
`screens.groupId`, y las tablas `screen_groups`, `screen_pins`,
`screen_pin_cessions`.

**`screen_coverage_services`**, **`screen_coverage_programs`**,
**`screen_coverage_specialties`** — las mismas columnas que las de grupo de
SPEC-21 (`all`, `generalConsultation`; FK al catálogo con **RESTRICT**), pero
con `screenId` (FK → `screens`, CASCADE) en lugar de `groupId`.

### Contrato de API

Todas las del administrador con la sección `screens`. Un id de otro negocio →
404.

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/rooms` | — | `{ rooms: Room[] }` | 401, 403 |
| POST | `/rooms` | `{ name, floor? }` | 201 `{ room }` | 400 |
| PATCH | `/rooms/:id` | `{ name?, floor? }` (al menos uno) | `{ room }` | 400, 404 |
| DELETE | `/rooms/:id` | — | `{ ok: true }` | 400 con televisores, 404 |
| PUT | `/rooms/order` | `{ roomIds: uuid[] }` (todas, en el orden nuevo) | `{ rooms: Room[] }` | 400 |
| POST | `/rooms/:id/screens` | `{ name, showAll?, coverage?, presentation? }` | 201 `{ screen, pin }` | 400, 404 |
| PUT | `/rooms/:id/screens/order` | `{ screenIds: uuid[] }` (todos los de la sala) | `{ room }` | 400, 404 |
| PATCH | `/screens/:id` | `{ name?, roomId?, showAll?, coverage?, presentation? }` (al menos uno) | `{ screen }` | 400, 404 |
| POST | `/screens/:id/pin` | — | `{ screen, pin }` | 400, 404 |
| POST | `/screens/:id/unlink` | — | `{ screen }` | 404 |
| DELETE | `/screens/:id` | — | `{ ok: true }` | 404 |
| GET | `/screens/uncovered-doctors` | — | `{ applies, professionals: { id, name, serviceId }[] }` | — |

```ts
interface Room {
  id: string;
  name: string;
  floor: string | null;
  position: number;
  createdAt: string;
  screens: RoomScreen[];          // ordenados por position
}
interface RoomScreen {
  id: string;
  roomId: string;
  name: string;
  position: number;
  pin: string | null;             // descifrado, para dictarlo. null solo en los que vienen de antes sin PIN
  linked: boolean;                // hay un aparato conectado con su token
  linkedAt: string | null;
  connected: boolean;             // tiene el canal en vivo abierto AHORA
  lastConnectionAt: string | null;
  appVersion: string | null;
  showAll: boolean;
  coverage: Coverage[];           // [] si showAll
  presentation: Presentation | null;
  layout: ScreenLayout;           // SPEC-31 (nunca null: si no se tocó, el de fábrica)
  media: ScreenMedia;             // SPEC-31
  createdAt: string;
}
// Coverage y Presentation: los mismos de SPEC-21.
```

Rutas del televisor (la app Turnos TV):

| Ruta | Cambio |
| --- | --- |
| `POST /screens/link` | `{ businessCode, pin }` igual. El PIN es el de **un televisor**. Respuesta `{ token, screenId, name, roomName, floor }` (se quita `groupName`) |
| `GET /screens/link`, `/screens/app-version` | Sin cambios |
| `GET /screens/board` | Filtrada por lo que muestra ese televisor; suma `screen` (SPEC-31) |
| `GET /screens/stream` | Filtrado igual; aviso nuevo `screen.changed` (regla 16) |
| `GET /screens/voice/:id` | Sin cambios |

Se quitan: `GET /screens`, `POST /screens/pin`, `PATCH /screens/:id` con solo
`{ name }` (ahora es el PATCH de arriba), `PUT /screens/:id/group`,
`DELETE /screens/:id` como "desvincular" (ahora **borra** el televisor; para
solo desconectar el aparato está `POST /screens/:id/unlink`) y todas las
`/screen-groups…`.

### Reglas de negocio

**La sala**

1. Nombre 1–60, sin repetir en el negocio sin distinguir mayúsculas ni
   espacios: 400 `Ya existe una sala llamada "X".`
2. Piso (D1): texto libre de 1–40 caracteres, con espacios de más quitados;
   `null` o `""` = sin piso. El panel agrupa por él.
3. Como mucho **100 salas** por negocio: 400 `Llegaste al máximo de 100
   salas.`
4. Una sala nueva va al final (`position` = la mayor + 1). `PUT /rooms/order`
   recibe **todas** las salas del negocio, cada una una vez; si falta o sobra
   alguna, 400 `La lista de salas no coincide. Recarga la página.`
5. Borrar una sala solo si **no tiene televisores**: 400 `Esta sala tiene
   televisores. Bórralos o muévelos a otra sala primero.`

**El televisor**

6. Nombre 1–60, sin repetir **dentro de la sala**: 400 `Ya hay un televisor
   llamado "X" en esta sala.` Como mucho **300 televisores** por negocio: 400
   `Llegaste al máximo de 300 televisores.`
7. Al crearlo nace con su **PIN de 3 dígitos** (D2), sorteado con la regla de
   SPEC-20 (nunca fácil), que **no repite** el de otro televisor del negocio
   (se re-sortea hasta 200 veces; si no, 400 `No se encontró un PIN libre.
   Vuelve a intentarlo.`). Va al final de la sala.
8. Qué muestra (D3): `showAll: true` (por defecto) = todo el negocio, como un
   televisor sin grupo de SPEC-21; la cobertura se guarda vacía.
   `showAll: false` exige una cobertura válida con las reglas 2 de SPEC-21
   (mensajes con "televisor" en vez de "grupo"); sin cobertura, 400 `Elige qué
   muestra este televisor: todo, o al menos un servicio.` Cambiar la
   cobertura la **reemplaza entera** en una transacción. "Copiar de otro
   televisor" lo hace el frontend: lee la cobertura del otro en `GET /rooms` y
   la manda en el PATCH.
9. `presentation`: la columna Servicio de este televisor, con las reglas 14 y
   15 de SPEC-21 (`null` o `{}` = la general de Ajustes; consultorio de otro
   negocio → 400). La privacidad no cambia: el programa o la especialidad
   viajan solo al televisor cuyas columnas los piden.
10. `PATCH /screens/:id` acepta varios cambios a la vez; sin ninguno, 400
    `Indica qué quieres cambiar del televisor.` `roomId` mueve el televisor a
    otra sala del negocio (va al final de ella; el nombre tiene que estar
    libre allí). Sala de otro negocio → 404 `La sala indicada no existe.`
11. `PUT /rooms/:id/screens/order` recibe **todos** los televisores de la
    sala, cada uno una vez: si no, 400 `La lista de televisores no coincide.
    Recarga la página.`

**El PIN y el aparato**

12. `POST /screens/:id/pin`: PIN nuevo (regla 7). El aparato ya conectado
    **sigue** conectado; el PIN viejo ya no conecta. El PIN viaja solo en la
    respuesta y en `GET /rooms` (descifrado), nunca en el registro.
13. `POST /screens/link` (público, el freno de SPEC-20 sin cambios: 4 por
    equipo, 20 por negocio, mismo 401 `PIN incorrecto…`). Busca el televisor
    del negocio con esa huella. Si lo hay: token nuevo, `linkedAt` = ahora,
    `lastConnectionAt` y `appVersion` en null. Si ya tenía un aparato, **el
    nuevo lo reemplaza** (D2): el token viejo deja de valer y su canal se
    corta con `screen.unlinked`. El PIN **sigue siendo el mismo** (sirve para
    volver a conectar). Registro `PANTALLA_VINCULADA` con el `pantallaId` y
    `reemplazo: true|false`, nunca el PIN.
14. `POST /screens/:id/unlink`: el token muere y el canal se corta en el acto
    con `screen.unlinked`; el televisor y su PIN se quedan. Sin aparato
    conectado responde igual (no es un error).
15. `DELETE /screens/:id`: corta el aparato (como la 14) y borra el televisor
    con su cobertura. No se puede deshacer.

**Qué ve cada televisor y el canal**

16. La foto y el canal se filtran **por televisor** con las mismas reglas
    11–13 de SPEC-21 (cobertura por servicio, programa, especialidad,
    consulta general, casilla libre por sus médicos), usando la cobertura del
    televisor en vez de la del grupo. `showAll` = sin filtro, la misma foto
    que `/tickets/board`. Cualquier cambio de un televisor desde el panel
    (nombre, sala, qué muestra, columna Servicio, diseño de SPEC-31) publica
    `{ type: 'screen.changed', screenIds: [...] }`: el televisor que está en
    la lista vuelve a pedir `GET /screens/board`; los demás televisores no lo
    reciben. El canal del personal sí lo recibe (el panel puede refrescar).
    Renombrar o cambiar el piso de una sala lo publica con todos sus
    televisores.
17. `GET /screens/uncovered-doctors`: sin ningún televisor con aparato
    conectado, `{ applies: false, professionals: [] }`. Si alguno conectado
    muestra todo, `applies: true` y lista vacía. Si no, los médicos activos
    que no salen en ningún televisor conectado (regla 18 de SPEC-21).
18. Un servicio, programa o especialidad que algún televisor muestra **no se
    borra**: 400 `Este servicio no se puede borrar porque lo usa un
    televisor.` (y "Este programa…", "Esta especialidad…").

**Registro:** `SALA_CREADA`, `SALA_ACTUALIZADA` (qué cambió),
`SALA_BORRADA`, `SALAS_REORDENADAS`, `PANTALLA_CREADA`,
`PANTALLA_ACTUALIZADA` (qué cambió), `PANTALLA_PIN_CAMBIADO`,
`PANTALLA_VINCULADA`, `PANTALLA_DESVINCULADA`, `PANTALLA_BORRADA`. Nunca el
PIN. Los tipos viejos (`GRUPO_TV_*`, `PANTALLA_PIN_CREADO`,
`PANTALLA_GRUPO_CAMBIADO`, `PANTALLA_RENOMBRADA`) quedan solo para leer
registros antiguos.

### Datos que ya existen (migración local)

`scripts/sql/spec30-salas.sql`, a correr **con la API apagada** y antes de
arrancar el código nuevo (después `synchronize` termina índices y llaves):

- Copia de seguridad previa de `screens`, `screen_groups*`, `screen_pins`,
  `screen_pin_cessions` con `pg_dump` (fuera del repo).
- Cada grupo pasa a ser una **sala** con su nombre; sus televisores
  vinculados entran en ella con `showAll = false` y **la cobertura y la
  columna Servicio del grupo copiadas**. Los vinculados sin grupo van a una
  sala **"General"** con `showAll = true`. Los desvinculados se borran.
- Los televisores que vienen de antes **siguen conectados** (su token vale),
  pero **sin PIN** (`pin: null`): el panel muestra "Crear PIN". Los grupos
  sin televisores quedan como salas vacías.
- Se borran `screen_groups*`, `screen_pins` y `screen_pin_cessions`.

En la VPS no hay datos de televisores todavía: allí basta `synchronize` (o la
migración que se escriba al subir).

## Decisiones (aprobadas el 2026-12-10, todas las recomendadas)

- **D1 Piso:** texto libre en la sala; el frontend agrupa. Sin tabla de pisos.
- **D2 PIN por televisor:** 3 dígitos, únicos en el negocio, siempre
  visibles en el panel; sirven para volver a conectar y el aparato nuevo
  reemplaza al anterior. El mismo freno de SPEC-20.
- **D3 Qué muestra:** por televisor (`showAll` o cobertura), con "copiar de
  otro televisor" en el frontend. La sala no filtra nada.
- **D4 y D5:** en SPEC-31.

## Sin cambios / fuera de alcance

- Las columnas, abreviaturas y fondo de la cartelera (SPEC-19), la voz
  (SPEC-22/23), el logo (SPEC-24) y la galería (SPEC-26): siguen por negocio.
- `/tickets/board` del personal y su canal: sin filtro.
- El diseño de la pantalla (secciones, tamaños, videos e imágenes): SPEC-31.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/rooms/*` | Nuevo: entidad, DTO, servicio y controlador de salas y de crear/ordenar televisores |
| `src/screens/entities/screen.entity.ts` | Campos nuevos, sin `revokedAt` ni `groupId` |
| `src/screens/entities/screen-coverage-*.entity.ts` | Nuevas (de las de grupo) |
| `src/screens/screens.service.ts`, `.controller.ts`, `dto/*` | PATCH, PIN, desconectar, borrar, `uncovered-doctors`, sesión |
| `src/screens/screen-link.service.ts` | Vincular a un televisor existente |
| `src/screen-groups/` → `src/screen-filter/` | Solo el filtro por televisor y sus puros |
| `src/realtime/interfaces/realtime-event.ts` | `screen.changed` |
| `src/services|programs|specialties/*.service.ts` | Regla 18 con las tablas nuevas |
| `scripts/sql/spec30-salas.sql` | Migración local |

## Para el frontend

Prompt detallado en `docs/prompts/SPEC-30-31-frontend.md` (junto con
SPEC-31): la sección "Grupos de televisores" y el bloque "PIN de los
televisores" desaparecen y se reemplazan por **Salas**, con cada sala como
tarjeta y sus televisores dibujados como pantallas (nombre, qué muestra, PIN,
conectado).

## Criterios de aceptación

1. Crear sala (nombre repetido con otras mayúsculas → 400), renombrar,
   cambiar piso, ordenar (lista incompleta → 400), borrar con televisores →
   400 y sin ellos → ok.
2. Crear televisor → 201 con PIN de 3 dígitos no fácil y distinto de los
   demás del negocio; nombre repetido en la sala → 400; en otra sala → ok.
3. Vincular con el PIN → `{ token, screenId, name, roomName, floor }`; en
   `GET /rooms` sale `linked: true`. Vincular otro aparato con el mismo PIN:
   el primero recibe `screen.unlinked` y su token da 401.
4. Cambiar el PIN: el aparato sigue conectado; el PIN viejo da 401.
5. `showAll: false` con cobertura: la foto solo trae lo cubierto; `showAll:
   true`, idéntica a `/tickets/board`. Un llamado no cubierto no llega por el
   canal. Cambiar la cobertura publica `screen.changed` solo para ese
   televisor y vale sin reconectar.
6. Desconectar: canal cortado, token 401, PIN intacto, vuelve a vincular con
   el mismo PIN. Borrar: el televisor desaparece y su token da 401.
7. Mover de sala (nombre ocupado → 400). Ordenar televisores (lista
   incompleta → 400).
8. `uncovered-doctors` con las tres situaciones de la regla 17. Borrar un
   servicio/programa/especialidad que muestra un televisor → 400.
9. Otro negocio → 404 en todas las rutas con id.
10. Migración: los datos locales de `hospital-chinu` quedan como salas con
    sus televisores, y el televisor conectado sigue conectado.
11. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3)
- [x] Entidades nuevas y filtro por televisor (`src/screen-filter`)
- [x] Salas (`/rooms…`) y televisores (`/rooms/:id/screens`, `/screens/:id…`)
- [x] Vincular al televisor existente, desconectar, borrar
- [x] Catálogo (regla 18) y `uncovered-doctors`
- [x] Migración local con copia de seguridad
- [x] Verificación contra la API
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-10 junto con SPEC-31: **118/118** en vivo (negocio
`s30a-mxi9zk3k`, script `verify-spec30.mjs` en el scratchpad de la sesión,
con el cliente SSE de SPEC-18) + unitarias del filtro por televisor
(`src/screen-filter/helpers/screen-filter.spec.ts`, incluye que
`screen.changed` solo llega al televisor de la lista) y de salas
(`src/rooms/helpers/room.spec.ts`). `build`, `lint` y las **351** pruebas
sin errores. Regresión: SPEC-19 49/49.

Criterios: 1 (salas: nombre repetido con otras mayúsculas, piso "" = null,
orden incompleto o con repetidos → 400, borrar con TV → 400, vacía sí), 2
(PIN de 3 dígitos no fácil y distinto, cifrado; nombre repetido en la sala
→ 400, en otra sala sí; las reglas de cobertura → 400), 3 (vincular →
`{ token, screenId, name, roomName, floor }`; otro aparato con el mismo PIN
reemplaza al primero: `screen.unlinked` y 401 `screen_unlinked`), 4 (PIN
nuevo: el aparato sigue, el viejo da 401), 5 (foto filtrada por PYM,
consulta general y servicio entero; `showAll` = mismas casillas y ajustes
que `/tickets/board`; llamado ajeno no llega, tampoco al reanudar;
`screen.changed` solo al TV cambiado y al personal), 6 (desconectar y volver
con el mismo PIN; borrar → `screen.unlinked`, 401 y cobertura borrada), 7
(mover con nombre ocupado → 400, mover y renombrar a la vez, ordenar), 8
(`uncovered-doctors` en sus tres casos; programa, especialidad y servicio
que muestra un TV no se borran), 9 (otro negocio → 404 en todas), 10
(migración: `prueba` quedó con las salas "consulta externa" y "entrega
resultado"), 11.

Migración local: `scripts/sql/spec30-salas.sql` corrida el 2026-12-10 con
copia previa (`pg_dump`) en el scratchpad de la sesión: 35 televisores con
grupo pasaron a su sala con la cobertura copiada; los desvinculados se
borraron.

Desviaciones (sin cambio de contrato):
- `screen.changed` también se publica al conectar un aparato y al
  desconectarlo, para que el panel refresque `linked`. Abrir el canal no
  avisa: el panel refresca cada 30 s para `connected`.
- La columna Servicio de un televisor que muestra todo también se aplica
  (antes solo existía en los grupos).
