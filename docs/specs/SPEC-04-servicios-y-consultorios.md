# SPEC-04 — Catálogo: servicios y consultorios

Estado: verificada (2026-12-05). Alcance: módulo 3 de `docs/MIGRACION.md`, parte 1 de 3
(SPEC-04 servicios y consultorios · SPEC-05 programas y especialidades ·
SPEC-06 profesionales).

Origen en el monolito: `app/api/turnos/servicios/**`, `app/api/turnos/modulos/route.ts`
y `[id]/route.ts`, `lib/turnos/prisma-repository.ts` (crear/actualizar/eliminar
servicio y módulo, `validar*Libre`, `YA_EXISTE`), `lib/turnos/reglas-catalogo.ts`,
`lib/turnos/nombre-consultorio.ts`. Pruebas:
`tests/{numero-consultorio,nombre-consultorio,borrado-de-servicios-y-programas,servicios-inactivos-en-curso,cambios-del-servicio}.test.mjs`.

## Problema

Todo turno sale de un **servicio** (su prefijo arma el código: `O-001`) y se
llama desde un **consultorio** o ventanilla. Sin este catálogo no hay nada
que agendar, llamar ni mostrar en el televisor. Es el primer módulo con
pantallas para el frontend: Servicios y Consultorios.

## Solución

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Service` (`services`) | `id` | uuid | |
| | `businessId` | uuid | Del token |
| | `name` | text | 3–60, sin espacios en los extremos. **Único por negocio sin distinguir mayúsculas ni espacios** ("Odontología" = "ODONTOLOGÍA ") |
| | `prefix` | text | 1–3 letras, se guarda en MAYÚSCULAS. **Único por negocio**: dos servicios con la misma letra compartirían la numeración del día |
| | `queueMode` | enum `SHARED \| BY_PROFESSIONAL` | Monolito: `modoFila` `COMPARTIDA \| POR_PROFESIONAL`. Por defecto `BY_PROFESSIONAL` |
| | `isActive` | bool | Por defecto `true` |
| | `externalKey` | text, nullable | Cómo lo nombra el reporte de citas. Único por negocio. Solo lo escribe la carga de citas (módulo 5); la API no lo recibe |
| | `createdAt`, `updatedAt` | timestamp | |
| `Office` (`offices`) | `id` | uuid | Monolito: `Modulo` (consultorio o ventanilla) |
| | `businessId` | uuid | |
| | `name` | text | 3–60. **Único por negocio sin distinguir mayúsculas ni espacios**: es lo que lee el paciente para saber a qué puerta entrar |
| | `serviceId` | uuid, nullable | `ON DELETE SET NULL`. Sin servicio = vale para cualquiera |
| | `isActive` | bool | |
| | `number` | int, nullable | Número en pantalla puesto **a mano** (1–999). Manda sobre el que se lee del nombre; `null` lo quita |
| | `externalKey` | text, nullable | Como en `Service` |
| | `createdAt`, `updatedAt` | timestamp | |

Unicidades con índices **en la base** (no solo validación), por dos
administradores creando a la vez: `UNIQUE (businessId, lower(trim(name)))` en
las dos tablas, `UNIQUE (businessId, prefix)`, `UNIQUE (businessId, externalKey)`.
Se valida antes para contestar en español; si aun así choca el índice, el
mismo mensaje.

### Número del consultorio (`offices/helpers/office-number.ts`)

Se porta `nombre-consultorio.ts` (solo lo que necesita el servidor):

- `numberFromName(name)`: normaliza (sin tildes, mayúsculas, `_ . - # °` a
  espacios), descarta ordinales y pisos ("2DO", "1ER PISO", "PLANTA 1", "2°"),
  y si es el "CONS N" de siempre toma ese número; si no, el **único** grupo de
  dígitos. Sin dígitos o con dos números distintos → `null`. Los 21 ejemplos de
  `numero-consultorio.test.mjs` (p. ej. `CONSL 01 _CRONICOS` → 1,
  `CONSULTORIO N° 5` → 5, `SALA 1 CAMA 2` → null, `CONS 05 2DO PISO` → 5) son
  pruebas unitarias.
- `effectiveNumber`: el puesto a mano manda; si no, el del nombre.
- `officeLabel`: "Consultorio N", o el nombre si no hay número.

La respuesta de un consultorio lleva `number` (a mano), `effectiveNumber` y
`label` ya resueltos: el frontend no repite la regla.

### Contrato de API

Todas filtran por el negocio del token; un id de otro negocio → **404**.

| Verbo | Ruta | Quién | Cuerpo / query | Respuesta |
| --- | --- | --- | --- | --- |
| GET | `/api/services` | cualquier cuenta del negocio | `?all=true` incluye inactivos (exige sección `services`, `offices` o `professionals`) | servicios por nombre |
| POST | `/api/services` | sección `services` | `{ name, prefix, queueMode, isActive? }` | servicio |
| PATCH | `/api/services/:id` | sección `services` | parcial de lo anterior | servicio |
| DELETE | `/api/services/:id` | sección `services` | — | 204 |
| GET | `/api/offices` | cualquier cuenta del negocio | `?serviceId=` (trae también los sin servicio) · `?all=true` incluye inactivos (exige `offices` o `professionals`) | consultorios por nombre |
| GET | `/api/offices/:id` | cualquier cuenta del negocio | — | consultorio |
| POST | `/api/offices` | sección `offices` | `{ name, serviceId?, isActive? }` | consultorio |
| PATCH | `/api/offices/:id` | sección `offices` | `{ name?, serviceId? (null = sin servicio), isActive?, number? (null lo quita) }` | consultorio |

`@RequireSection` pasa a aceptar **varias** llaves (basta una), como
`requireSeccion('/admin/servicios', '/admin/modulos', …)` del monolito.

### Reglas de negocio

1. Mensajes del monolito:
   - `Ya existe un servicio llamado "X".`
   - `El prefijo X ya lo usa otro servicio.`
   - `Ya existe "X". El paciente solo tiene ese nombre para saber por qué puerta entrar, así que no puede haber dos iguales.`
   - `El servicio indicado no existe.` / `El consultorio indicado no existe.` (404)
2. Cambiar el prefijo es válido: la numeración del día sigue donde iba el
   prefijo nuevo (eso lo aplica el módulo de turnos).
3. **Borrar un servicio** solo si nunca operó. Sus consultorios **se
   conservan** y quedan sin servicio (en la misma transacción).
4. Se registran `SERVICIO_CREADO/ACTUALIZADO/ELIMINADO` y
   `MODULO_CREADO/ACTUALIZADO` (con `changedFields` y `estado: activado/desactivado`
   cuando cambia `isActive`). No están en la lista blanca: hoy no se guardan.
5. Un `serviceId` de otro negocio al crear o mover un consultorio → 404.

### Reglas que se activan con módulos posteriores

Dependen de tablas que todavía no existen. Se dejan como **comprobaciones
nombradas en el service**, que hoy pasan siempre (no hay nada que contar), y
cada spec futura las completa. Ninguna se olvida: están aquí.

| Regla del monolito | Mensaje | La completa |
| --- | --- | --- |
| No borrar servicio con turnos | `X ya tiene turnos registrados, así que no se puede eliminar. Desactívalo para dejar de usarlo sin perder el histórico.` | Turnos (módulo 6) |
| No borrar servicio con citas no canceladas | `X tiene citas agendadas. Cancélalas o desactiva el servicio.` | Citas (módulo 5) |
| No borrar servicio con profesionales | `X tiene N profesional(es) asignado(s). Muévelos a otro servicio antes de eliminarlo.` | SPEC-06 |
| No borrar servicio con programas / especialidades | `Este servicio no se puede borrar porque tiene programas.` / `…especialidades.` | SPEC-05 |
| No borrar servicio que usa un televisor | `Este servicio no se puede borrar porque lo usa un televisor.` | Televisores (módulo 9) |
| No pasar a `SHARED` con profesionales o citas vivas; ni a `BY_PROFESSIONAL` con turnos sin médico hoy | (textos de `validarCambioDeModoFila`) | SPEC-06, módulos 5 y 6 |
| No desactivar servicio / consultorio con pacientes en sala hoy | `No se puede desactivar X: N paciente(s) … ya están en la sala esperando…` | Turnos (módulo 6) |
| No desactivar consultorio con un turno siendo atendido | `No se puede desactivar: el turno X está siendo atendido ahí…` | Turnos (módulo 6) |
| No mover consultorio a un servicio inactivo con pacientes sin cerrar | (`motivoQueImpideMoverAFueraDeUso`) | Turnos (módulo 6) |

## Sin cambios / fuera de alcance

- **Alias de consultorio** (`alias_consultorio`): los crea la carga de citas y
  la unificación. Van con el módulo 5.
- **Unificar consultorios** y **ocupación de hoy**: mueven y cuentan médicos y
  turnos. Van después de turnos (módulo 6).
- Avisar a las pantallas que el catálogo cambió: tiempo real (módulo 8).
- Orden "Consulta externa primero, Odontología al final" y avisos de números
  repetidos o faltantes: son de las pantallas (cartelera, formulario); se
  portan con el módulo que los muestre.

## Para el frontend

- Pantalla **Servicios**: `GET /api/services?all=true`, `POST`, `PATCH`,
  `DELETE /api/services/:id`. Al crear: `{ "name": "Odontología", "prefix": "O", "queueMode": "BY_PROFESSIONAL" }`.
- Pantalla **Consultorios**: `GET /api/offices?all=true`, `POST`, `PATCH`.
  Mostrar `label` / `effectiveNumber`; el campo "número a mano" es `number`
  (`null` para quitarlo).
- Selectores (citas, agenda, etc.): `GET /api/services` y
  `GET /api/offices?serviceId=…` traen solo los activos.
- Errores: 400 con el mensaje en español (nombre/prefijo repetidos, validación),
  404 si el id no existe, 403 sin la sección, 429 (SPEC-03).

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/services/**` | Nuevo módulo (entidad, DTOs, service, controller) |
| `src/offices/**` | Nuevo módulo + `helpers/office-number.ts` |
| `src/auth/decorators/require-section.decorator.ts`, `guards/user-role.guard.ts` | Varias llaves |
| `docs/MIGRACION.md` | Glosario: `QueueMode`; módulo 3 partido en SPEC-04/05/06 |

## Criterios de aceptación

1. Crear servicio → 201 con `prefix` en mayúsculas; nombre repetido (otra
   mayúscula o espacios) → 400; prefijo repetido → 400; prefijo con números o
   de 4 letras → 400. El mismo nombre y prefijo en **otro negocio** sí se puede.
2. `GET /services` sin `all` no trae inactivos; con `all=true` sí, y sin
   sección de catálogo → 403.
3. Editar nombre, prefijo, modo y activo; cada campo se guarda.
4. Borrar un servicio → 204 y sus consultorios quedan con `serviceId: null`.
5. Crear consultorio con y sin servicio; nombre repetido → 400 con el mensaje
   del paciente; `serviceId` de otro negocio → 404.
6. `GET /offices?serviceId=X` trae los de X y los sin servicio; `all=true`
   trae inactivos.
7. `number` a mano manda en `effectiveNumber`/`label`; con `null` vuelve el
   del nombre. `number` 0, 1000 o decimal → 400.
8. Un id de otro negocio en GET/PATCH/DELETE → 404.
9. Un operador sin la sección → 403; con ella, puede.
10. Pruebas unitarias del número de consultorio (ejemplos del monolito).
11. `build`, `lint`, unitarias y e2e sin errores; regresión SPEC-02 y SPEC-03.

## Progreso

- [x] Aprobada por el dueño
- [x] `@RequireSection` con varias llaves
- [x] Módulo `services` (entidad, índices, CRUD, borrado)
- [x] Módulo `offices` (entidad, índices, CRUD, número)
- [x] Apuntes de auditoría
- [x] Pruebas unitarias y verificación contra Postgres local
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-05 contra Postgres local: 24/24 comprobaciones en vivo,
choque simultáneo, 50 pruebas unitarias (27 del número de consultorio con los
ejemplos del monolito), `build`, `lint`, e2e y regresión de SPEC-02 (38/38).
Negocios de prueba borrados al terminar.

| # | Resultado |
| --- | --- |
| 1 | `prefix: "o"` → `"O"`; `"  ODONTOLOGÍA "` → 400 "Ya existe un servicio llamado…"; prefijo repetido → 400 "El prefijo O ya lo usa otro servicio."; `A1` y `ABCD` → 400. El mismo nombre y prefijo en otro negocio → 201 |
| 2 | Sin `all`: solo activos; con `all=true`: también inactivos. Operador sin sección con `all=true` → 403 |
| 3 | PATCH de nombre, prefijo (a mayúsculas), modo y activo se guardan; a un prefijo tomado → 400 |
| 4 | DELETE → 204 y su consultorio queda `serviceId: null` (FK `ON DELETE SET NULL`); otra vez → 404 |
| 5 | Con y sin servicio → 201 (`CONSL 01 _CRONICOS` sale `effectiveNumber: 1`, `label: "Consultorio 1"`); nombre repetido → 400 con el mensaje de la puerta; servicio de otro negocio → 404 |
| 6 | `?serviceId` trae los del servicio y los sin servicio; `all=true` trae el inactivo |
| 7 | `number: 12` → "Consultorio 12"; `null` → vuelve el 1 del nombre; 0, 1000 y 2.5 → 400 |
| 8 | GET/PATCH/DELETE con ids de otro negocio → 404; la lista de B solo trae lo de B |
| 9 | Operador sin sección: POST 403, `all=true` 403, lista de activos 200. Con `services` + `offices`: crea. Super admin → 403 |
| 10 | 27 casos de `numberFromName`, número a mano y rótulo |
| 11 | build, lint, 50 unitarias, e2e, SPEC-02 38/38 |

Extras: 6 POST simultáneos con el mismo nombre → un 201 y cinco 400 con el
mensaje en español (lo defiende el índice único, no solo la validación).

Desviaciones y notas:

- Se añadió `GET /api/offices/:id` (no estaba en el contrato): lo necesita la
  ficha del consultorio y no cambia el alcance.
- La unicidad sin distinguir mayúsculas va en una columna `nameKey`
  (`lower(trim(name))`, la mantiene la entidad) con índice único
  `(businessId, nameKey)`, en vez de un índice por expresión: TypeORM con
  `synchronize` no los crea.
- Las respuestas no traen `nameKey` ni `externalKey`.
- Las reglas de la tabla "se activan con módulos posteriores" están como
  métodos vacíos con nombre en los services (`ensureCanBeDeleted`,
  `ensureQueueModeCanChange`, `ensureCanBeDeactivated`, `ensureCanMoveTo`).
- La verificación en vivo de SPEC-03 no se repitió (inunda la IP); sus
  pruebas unitarias siguen en verde.
