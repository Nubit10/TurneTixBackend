# SPEC-21 — Grupos de TV: cada televisor muestra solo lo suyo

> **Reemplazada por SPEC-30 (2026-12-10).** Los grupos y el PIN general ya no
> existen: ahora hay salas con televisores, cada uno con su PIN y su
> cobertura. Las reglas de cobertura, visibilidad y columna Servicio (11–15,
> 18, 21) siguen valiendo, por televisor.

Estado: verificada (2026-12-09, v1; aprobada el 2026-12-09: D1 sí, D2 la regla 15, D3 `screens.groupId`). Alcance: módulo 9, parte 3/3. Grupos de
televisores del negocio (nombre, PIN propio, cobertura por servicio /
programa / especialidad / consulta general), vincular un televisor con el
PIN de un grupo, mover un televisor de grupo, la foto y el canal filtrados
por grupo, la columna "Servicio" por grupo, el aviso de médicos que no salen
en ningún televisor y pasar el PIN general a un grupo. **No** incluye la voz
(módulo 10) ni la demostración.

Monolito: `lib/pantallas/grupos/{reglas,visibilidad,filtro,televisor,presentacion,pin-general,gestion,administracion,aviso,filas,carga-del-filtro,cache-del-hospital}.ts`,
`lib/pantallas/vinculacion.ts`, `lib/validators/grupos-tv.ts`,
`app/api/pantallas/grupos/{route,[id],[id]/pin,[id]/pin-general,[id]/presentacion,aviso}`,
`app/api/pantallas/[id]/grupo`.
Pruebas: `tests/grupos-tv-*.test.mjs`, `tests/contrato-grupos-tv.mjs`.

## Problema

Con SPEC-20 todo televisor muestra la cartelera entera del negocio. En un
hospital con varias salas (consulta externa, PYM, odontología…) cada sala
quiere ver solo sus consultorios y oír solo sus llamados. En el monolito eso
se resuelve con **grupos de TV**: el administrador arma un grupo ("Sala PYM"),
elige qué cubre y le da un PIN propio; los televisores que se vinculan con
ese PIN quedan en el grupo y ven solo lo suyo. Un televisor **sin grupo**
sigue mostrando todo, exactamente como hoy.

## Solución

```
Admin  POST /screen-groups { name, coverage } ──► grupo + PIN de 3 dígitos
TV     POST /screens/link { businessCode, pin }
         ├─ PIN de un grupo activo ──► televisor nuevo EN ese grupo
         └─ PIN general sin ceder  ──► televisor nuevo sin grupo (todo)
TV     GET /screens/board  ──► foto de BoardService ─► filtro del grupo
TV     GET /screens/stream ──► canal del negocio ─► `ticket.called` filtrado
Admin  PUT /screens/:id/group { groupId | null } ──► se mueve sin reconectar
```

### Modelo de datos

**`screen_groups`** (monolito: `GrupoTv`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `id` | uuid PK | |
| `businessId` | uuid FK → `businesses` (CASCADE) | |
| `name` | text | 1–60; único por negocio sin mayúsculas ni espacios de más (`nameKey`) |
| `nameKey` | text | `lower(trim)` con espacios colapsados; único (`businessId`, `nameKey`) |
| `pinHash` | text | Huella con clave, mismo esquema que el PIN general (SPEC-20) |
| `pinEncrypted` | text | Copia cifrada (SPEC-03) para mostrarla en el panel |
| `isActive` | boolean | No se borra: se desactiva |
| `presentation` | jsonb null | Qué muestra la columna Servicio (regla 14); null = la general |
| `createdBy` | uuid null | |
| `createdAt`, `updatedAt` | timestamptz | |

Único (`businessId`, `pinHash`): dos grupos del mismo negocio nunca comparten
PIN (activos o no).

**`screen_group_services`** (monolito: `GrupoTvServicio`) — PK (`groupId`, `serviceId`)

| Campo | Tipo | Notas |
| --- | --- | --- |
| `groupId` | uuid FK (CASCADE) | |
| `serviceId` | uuid FK → `services` (RESTRICT) | |
| `all` | boolean | El servicio entero, presente y futuro |
| `generalConsultation` | boolean | Médicos del servicio **sin** programa **ni** especialidad vigentes |

**`screen_group_programs`** / **`screen_group_specialties`** — PK
(`groupId`, `programId` / `specialtyId`), FK al catálogo con **RESTRICT**.

**`screens`** (de SPEC-20): columna nueva `groupId` uuid null FK →
`screen_groups` (RESTRICT). Null = sin grupo, muestra todo (D3).

**`screen_pin_cessions`** (monolito: `PinGeneralCedido`) — solo si D1 = sí

| Campo | Tipo | Notas |
| --- | --- | --- |
| `pinId` | uuid PK FK → `screen_pins` | Un PIN general se cede una sola vez |
| `groupId` | uuid FK → `screen_groups` | |
| `cededBy` | uuid null | |
| `createdAt` | timestamptz | |

### Contrato de API

Todas las del administrador con la sección `screens`. Un id de otro negocio
→ 404.

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/screen-groups` | — | `{ groups: ScreenGroup[] }` | 401, 403 |
| POST | `/screen-groups` | `{ name, coverage }` | 201 `{ group, pin }` | 400 |
| PATCH | `/screen-groups/:id` | **uno** de `{ name }`, `{ coverage }`, `{ isActive }` | `{ group }` | 400, 404 |
| POST | `/screen-groups/:id/pin` | — | `{ group, pin }` | 400 desactivado, 404 |
| POST | `/screen-groups/:id/general-pin` | — | `{ group, pin }` | 400, 404 (D1) |
| GET | `/screen-groups/:id/presentation` | — | `{ presentation }` | 404 |
| PUT | `/screen-groups/:id/presentation` | `{ presentation: Presentation \| null }` | `{ presentation }` | 400, 404 |
| GET | `/screen-groups/uncovered-doctors` | — | `{ applies, professionals: { id, name, serviceId }[] }` | — |
| PUT | `/screens/:id/group` | `{ groupId: uuid \| null }` | `{ groupId }` | 400 grupo desactivado, 404 |

Cambios en rutas de SPEC-20 (compatibles, solo se añade):

| Ruta | Cambio |
| --- | --- |
| `GET /screens` | Cada `Screen` trae `groupId`. `pin` trae `cededTo: string \| null` (nombre del grupo) y `cededInUse: boolean` (D1) |
| `POST /screens/pin` | El PIN general nuevo nunca repite el de un grupo del negocio |
| `POST /screens/link` | Acepta también el PIN de un grupo activo; la respuesta suma `groupName: string \| null` |
| `GET /screens/board` | Con grupo: solo sus casillas y las columnas con la presentación del grupo |
| `GET /screens/stream` | Con grupo: `ticket.called` de otros grupos no llega (tampoco al reanudar) |

```ts
interface Coverage {            // una entrada por servicio
  serviceId: string;
  all: boolean;                 // con true, lo demás se ignora y se guarda vacío
  generalConsultation: boolean;
  programIds: string[];         // ≤ 100
  specialtyIds: string[];       // ≤ 100; falta = []
}
interface ScreenGroup {
  id: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  coverage: Coverage[];         // ≤ 50 servicios
  screens: number;              // televisores vinculados en el grupo
  pin: string | null;           // descifrado, para dictarlo
  presentation: Presentation | null;
}
interface Presentation {        // mismas opciones que la columna Servicio (SPEC-19)
  show?: 'program' | 'specialty' | 'programOrSpecialty';
  showByOffice?: Record<string, 'service' | 'program' | 'specialty' | 'programOrSpecialty'>; // ≤ 60
}
```

### Reglas de negocio

**El grupo** (monolito: `reglas.ts`, `validators/grupos-tv.ts`)

1. Nombre 1–60, sin repetir en el negocio sin distinguir mayúsculas ni
   espacios: 400 `Ya existe un grupo de televisores llamado "X".`
2. Cobertura: al menos un servicio (`Elige al menos un servicio para el
   grupo.`); un servicio una sola vez (`Un servicio aparece dos veces en el
   grupo.`); sin `all`, tiene que cubrir algo (`Cada servicio del grupo tiene
   que cubrir algo: todo, algún programa, alguna especialidad o la consulta
   general.`); cada programa y especialidad existe, es del negocio y del
   servicio en que se eligió (`Uno de los programas elegidos no existe o es
   de otro servicio. Recarga la página.`); servicio que no existe → `Uno de
   los servicios elegidos no existe. Recarga la página.`
3. Cambiar la cobertura la **reemplaza entera** (todo o nada, en una
   transacción).
4. PATCH con más de un cambio o ninguno → 400 `Indica un solo cambio: el
   nombre, la cobertura o si está activo.`
5. No se borra: se **desactiva**, y solo sin televisores: 400 `Este grupo
   tiene televisores. Mueve o desvincula sus televisores primero.`. Un grupo
   desactivado no vincula, no recibe televisores ni PIN nuevo (`Ese grupo de
   televisores está desactivado.`).
6. Un servicio, programa o especialidad que cubre algún grupo (activo o no)
   **no se borra**: 400 `Este servicio no se puede borrar porque lo usa un
   televisor.` (y "Este programa…", "Esta especialidad… la usa…"). Completa
   los métodos con nombre que dejaron SPEC-04/05.

**El PIN del grupo** (monolito: `gestion.ts`)

7. 3 dígitos, sorteado con la misma regla del PIN general (SPEC-20: nunca
   fácil). No repite el de **otro grupo del negocio** ni el PIN general
   vigente; se re-sortea hasta 200 veces y si no, 400 `No se encontró un PIN
   libre. Vuelve a intentarlo.` A la vez, el PIN general nuevo
   (`POST /screens/pin`) no repite ningún PIN de grupo.
8. Cambiar el PIN de un grupo: los televisores ya en él siguen; el viejo ya
   no vincula. El PIN viaja solo en la respuesta, nunca en el registro.

**Vincular** (monolito: `vinculacion.ts`)

9. `POST /screens/link` mira **primero los PIN de los grupos activos** del
   negocio (comparando con todas las huellas, sin cortar al acertar), y
   después el PIN general **sin ceder**. PIN de un grupo desactivado, PIN
   general cedido o equivocado → el mismo 401 de SPEC-20, con el mismo freno.
10. Con el PIN de un grupo nace el televisor **ya en el grupo**. Si el grupo
    se desactivó entre leer y guardar, cuenta como PIN equivocado. El
    registro `PANTALLA_VINCULADA` anota el `groupId`, nunca el PIN.

**Qué ve un televisor de grupo** (monolito: `visibilidad.ts`, `filtro.ts`)

11. Una casilla sale en el televisor del grupo si el grupo cubre su
    servicio y además:
    - cubre el servicio entero (`all`), o
    - el médico de la casilla tiene **algún** programa o especialidad
      **vigente** (SPEC-06) cubierto (con varios, sale en todo grupo que
      cubra cualquiera), o
    - el médico no tiene programa **ni** especialidad vigentes, o la casilla
      no tiene médico: según `generalConsultation`.
12. La casilla **libre** (sin médico ahora) se decide por los médicos que hoy
    atienden en ese consultorio (consultorio del día, SPEC-09): sale si
    alguno de ellos sale. Sin ningún médico: regla de consulta general.
13. En el canal solo se filtra `ticket.called` (lleva al paciente).
    `office.freed`, `board.changed`, `settings.changed`, `day.changed` y los
    de control pasan siempre. Al reanudar con `Last-Event-ID`, los llamados
    perdidos de otros grupos tampoco se reenvían. El filtro se consulta en
    **cada** aviso: mover un televisor de grupo o cambiar la cobertura vale
    sin reconectar.

**La columna Servicio por grupo** (monolito: `presentacion.ts`)

14. Tres niveles, gana el más específico: la columna general de Ajustes
    (SPEC-19) → `presentation.show` del grupo → `presentation.showByOffice`.
    Vacía (`{}` o sin nada) se guarda como null = la general. Consultorio que
    no es del negocio → 400. Cambiarla avisa a los televisores del grupo para
    que la tomen en su siguiente foto.
15. **Privacidad (más estricto que el monolito):** cada televisor recibe el
    programa / especialidad solo si **sus** columnas los piden; la foto
    compartida los carga si alguna columna general o algún grupo activo con
    televisores los pide, y se quitan por televisor antes de responder (y en
    `ticket.called`).

**Mover, desvincular y el aviso**

16. `PUT /screens/:id/group`: a un grupo activo o `null` (sin grupo). No toca
    su token ni corta su canal; avisa para que pida su foto. Televisor
    desvinculado o de otro negocio → 404 (mensaje de SPEC-20). Registra
    `PANTALLA_GRUPO_CAMBIADO`.
17. Desvincular (SPEC-20) no cambia: el televisor revocado deja de contar en
    `screens` del grupo (se cuentan solo los vinculados).
18. `GET /screen-groups/uncovered-doctors`: si no hay ningún grupo activo con
    televisores, `{ applies: false, professionals: [] }`. Si hay, los médicos
    **activos** que no salen en ninguno de esos grupos (misma regla 11,
    preguntada por médico).

**El PIN general pasa a un grupo** (monolito: `pin-general.ts`) — D1

19. El grupo (activo) toma la huella y la copia cifrada del PIN general
    vigente y queda anotada la cesión. Los televisores **nuevos** que lo
    escriben entran al grupo; los **ya vinculados** siguen sin grupo hasta
    que se muevan. Sin PIN general → 400 `No hay un PIN general vigente para
    pasar a este grupo.`; ya cedido → 400 `Ese PIN general ya pasó a un
    grupo. Crea un PIN general nuevo si lo necesitas.`
20. `GET /screens` muestra a qué grupo pasó y si ese grupo aún lo usa (si le
    cambiaron el PIN, el número ya no sirve para nada).

**Registro:** `GRUPO_TV_CREADO`, `GRUPO_TV_ACTUALIZADO` (con qué cambió:
nombre, cobertura, activado/desactivado, columna servicio),
`GRUPO_TV_PIN_CAMBIADO`, `GRUPO_TV_PIN_GENERAL_CEDIDO`,
`PANTALLA_GRUPO_CAMBIADO`. Nunca el PIN.

### Caché del filtro

21. Por negocio, en memoria, como la foto de SPEC-19: grupo de cada
    televisor, coberturas preparadas (Map/Set), vigentes por médico y médicos
    de hoy por consultorio. Se tira con los avisos del canal que cambian lo
    filtrado (grupos, televisores, catálogo, ficha del médico, consultorio
    del día, `day.changed`), **no** con cada llegada ni llamado. Sin ningún
    televisor en un grupo no lee nada más. Si la carga falla y no hay una
    buena, **no filtra** (mejor mostrar de más que callar un llamado).

Decisión D1 (2026-12-09, aprobada (a)): **¿pasar el PIN general a un grupo?** (a)
**Recomendada:** sí, como el monolito (reglas 19–20, tabla
`screen_pin_cessions`): el negocio que ya tiene televisores con el PIN
general puede convertir ese número en el de su primera sala sin volver a
dictar otro. (b) No: menos tablas; el administrador crea el grupo con su PIN
nuevo y mueve los televisores con el selector (regla 16).

Decisión D2 (2026-12-09, aprobada (a)): **privacidad de la columna Servicio por grupo.**
(a) **Recomendada:** la regla 15 (cada televisor recibe solo lo que sus
columnas piden). (b) Como el monolito: si un grupo con televisores pide el
programa, viaja a todos los televisores del negocio.

Decisión D3 (2026-12-09, aprobada (a)): **dónde se guarda el grupo de un televisor.**
(a) **Recomendada:** columna `screens.groupId` (nullable). El monolito usó
una tabla aparte solo para no tocar una tabla en producción; aquí `screens`
es nueva y una columna ahorra una unión. (b) Tabla `screen_group_members`
como el monolito.

## Sin cambios / fuera de alcance

- Demostración (PIN de demostración, grupos en memoria): no hay demostración.
- La voz del llamado por grupo: módulo 10.
- El canal del personal (`/realtime/stream`) y del médico no se filtran: solo
  los televisores tienen grupo.
- `/tickets/board` del personal sigue siendo la foto completa.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/screen-groups/entities/*.entity.ts` | Nuevas: grupo, servicios, programas, especialidades, cesión (D1) |
| `src/screen-groups/helpers/coverage.ts` (+ `.spec.ts`) | Puros: cobertura válida, visibilidad (casilla, médico, libre), aviso |
| `src/screen-groups/helpers/presentation.ts` (+ `.spec.ts`) | Puros: presentación limpia, columnas con la del grupo, qué pide cada TV |
| `src/screen-groups/screen-group-filter.service.ts` | Caché del filtro por negocio |
| `src/screen-groups/screen-groups.service.ts`, `.controller.ts`, `dto/*` | Panel de grupos |
| `src/screens/entities/screen.entity.ts` | `groupId` (D3) |
| `src/screens/screen-link.service.ts` | PIN de grupo, PIN general sin ceder |
| `src/screens/screens.service.ts`, `.controller.ts` | `groupId`, cesión en el PIN, `PUT /screens/:id/group`, PIN general sin chocar |
| `src/screens/screen-board.controller.ts` | Foto y canal filtrados |
| `src/realtime/realtime.service.ts` | Filtro por conexión (también en la reanudación) |
| `src/services|programs|specialties/*.service.ts` | Regla 6 |

## Para el frontend

- Panel **Televisores**: sección "Grupos" (lista con nombre, PIN, cobertura en
  palabras, televisores, activo; crear, renombrar, cambiar cobertura, PIN
  nuevo, activar/desactivar, "Pasar el PIN general a este grupo"), editor de
  la columna Servicio del grupo, selector de grupo en cada televisor, y el
  aviso de médicos que no salen en ningún televisor.
- App del televisor: nada cambia (la foto y el canal ya llegan filtrados);
  puede mostrar `groupName` tras vincular.
- Se entrega un prompt al verificar.

## Criterios de aceptación

1. Crear grupo → 201 con PIN de 3 dígitos no fácil, distinto del general y
   de los demás grupos; nombre repetido (otra mayúscula) → 400; las cuatro
   reglas de cobertura → 400 con su mensaje.
2. Vincular con el PIN del grupo → televisor en el grupo (`groupId` en
   `GET /screens`); con el PIN de un grupo desactivado → 401.
3. Foto del televisor de grupo: solo casillas cubiertas (servicio entero,
   programa, especialidad, consulta general, casilla libre por sus médicos);
   la del televisor sin grupo, idéntica a `/tickets/board`.
4. Canal: un llamado de otro grupo no llega (ni al reanudar); el suyo sí;
   `office.freed` sí. Mover el televisor de grupo cambia lo que recibe sin
   reconectar.
5. Presentación: el televisor del grupo recibe la columna Servicio del grupo;
   el programa no viaja a un televisor cuyas columnas no lo piden (D2).
6. Desactivar con televisores → 400; sin televisores → ok y ya no vincula.
   Borrar un servicio/programa/especialidad cubierto → 400.
7. `uncovered-doctors`: `applies: false` sin grupos con televisores; con
   ellos, lista justo los médicos que no salen.
8. (D1) Ceder el PIN general: un televisor nuevo con ese PIN entra al grupo;
   los ya vinculados siguen sin grupo; ceder otra vez → 400.
9. Otro negocio → 404 en todas las rutas con id.
10. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3)
- [x] Entidades y puros (cobertura, visibilidad, presentación) + unitarias
- [x] Panel de grupos (`/screen-groups…`) y regla 6 en el catálogo
- [x] Vincular con PIN de grupo, mover televisor, PIN general sin chocar
- [x] Caché del filtro, foto y canal filtrados
- [x] (D1) PIN general cedido
- [x] Verificación contra la API
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-09: **88/88** en vivo (negocio `s21a-mxgdfmwh`,
script `verify-spec21.mjs` con el cliente SSE de SPEC-18) + 14 unitarias
(`src/screen-groups/helpers/screen-groups.spec.ts`: cobertura, visibilidad,
casilla libre, aviso, presentación, foto y aviso por televisor). `build`,
`lint` y las 268 pruebas sin errores. Regresión: SPEC-19 49/49 y SPEC-20
52/52.

Criterios: 1 (PIN de 3 dígitos no fácil, distinto del general y de los
demás grupos; nombre repetido con otras mayúsculas y las reglas de
cobertura → 400), 2 (PIN del grupo → `groupName` y `groupId` en
`GET /screens`; PIN de grupo desactivado → 401), 3 (PYM ve solo al médico
con PYM, consulta general al médico sin programa ni especialidad,
odontología el servicio entero; sin grupo, idéntica a `/tickets/board`), 4
(un llamado de otro grupo no llega, tampoco al reanudar con `Last-Event-ID`;
el suyo sí; `office.freed` sí; mover de grupo y cambiar la cobertura valen
sin reconectar), 5 (la columna Servicio del grupo dice "PYM" en su TV; el
personal, el canal del personal y los otros TV no ven "PYM"), 6
(desactivar con TV → 400; sin TV sí, y ya no vincula ni recibe PIN ni
televisores; programa, especialidad y servicio cubiertos no se borran), 7
(`applies: false` sin grupos con TV; luego justo los médicos fuera), 8
(ceder el PIN general: TV nuevo entra al grupo, los ya vinculados siguen
sin grupo, ceder otra vez → 400, si el grupo cambia su PIN `cededInUse`
false y el número no vincula; el PIN general nuevo no repite uno de
grupo), 9 (otro negocio → 404 en PATCH, PIN, PIN general, presentación y al
mover), 10.

Desviaciones (sin cambio de contrato):
- Regla 15 / D2: en vez de cargar el programa en la foto compartida y
  quitarlo por televisor, la foto compartida se queda con los rótulos de
  Ajustes y el televisor del grupo **vuelve a rotular** la columna Servicio
  con los nombres que guarda la caché del filtro. Mismo resultado: el
  programa solo viaja al televisor cuyo grupo lo pide.
- El canal (`RealtimeService.open`) recibe `adapt` por conexión; un aviso
  saltado sigue moviendo la marca de la conexión, así al reanudar no se
  reenvía. El oyente `onPublish` recibe también los avisos, para que la
  caché del filtro no se tire con cada llamado.
- Mover un televisor, cambiar la cobertura (con televisores) o la
  presentación publican `board.changed`: el televisor relee su foto.
