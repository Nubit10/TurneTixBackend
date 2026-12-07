# SPEC-06 — Catálogo: profesionales

Estado: verificada (2026-12-06, v1). Alcance: módulo 3 de `docs/MIGRACION.md`,
parte 3 de 3. La **ficha** del médico (crear, editar, activar/desactivar), sus
**programas y especialidades**, y las reglas que SPEC-04 y SPEC-05 dejaron
esperando a los médicos. El consultorio **temporal** y el cambio **definitivo
con cupo** (preguntar, intercambiar) se proponen aparte: ver "Fuera de alcance".

Origen en el monolito: `app/api/turnos/profesionales/route.ts`, `[id]/route.ts`,
`[id]/programas/route.ts`, `[id]/especialidades/route.ts`,
`app/api/turnos/{programas,especialidades}/por-profesional/route.ts`,
`lib/turnos/prisma-repository.ts` (`crearProfesional`, `actualizarProfesional`,
`validarServicioDeProfesional`, `validarNombreDeProfesionalLibre`,
`validarCambioDeModoFila`, borrado de servicio), `lib/turnos/{jornada-fija,consultorio-fijo,editar-ficha-profesional}.ts`,
`lib/validators/ficha-profesional.ts`, `lib/{programas,especialidades}/prisma-repository.ts`
(`reemplazarDeProfesional`), `lib/catalogo-del-medico/reglas.ts` (vigentes).
Pruebas: `tests/{ficha-profesional-consultorio,jornada-fija,programas,especialidades,especialidades-rutas,programas-postgres,programas-postgres-carreras,especialidades-vigentes,programas-vigentes,borrado-de-servicios-y-programas}.test.mjs`.

## Problema

Los turnos de un servicio "por profesional" se llaman por médico: cada médico
tiene su fila, su consultorio y su jornada. Sin la ficha del médico no hay a
quién agendarle citas (módulo 5) ni a quién llamar (módulo 6). Además, SPEC-05
dejó programas y especialidades sin poder asignarse a nadie.

## Solución

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Professional` (`professionals`) | `id` | uuid | |
| | `businessId` | uuid | Del token |
| | `name` | text | 3–80, sin espacios en los extremos. **Único por negocio sin distinguir mayúsculas** (columna `nameKey` + índice, como SPEC-04) |
| | `serviceId` | uuid | FK `services`, **`RESTRICT`**. El servicio tiene que ser `BY_PROFESSIONAL` |
| | `shift` | enum `MORNING \| AFTERNOON \| FULL_DAY` | Monolito: `jornada` `MANANA \| TARDE \| COMPLETA`. La jornada **habitual** |
| | `fixedShift` | bool | Monolito: `jornadaFija` ("Siempre día completo"). Si es `true`, `shift` queda `FULL_DAY` |
| | `officeId` | uuid, nullable | FK `offices`, `ON DELETE SET NULL`. Su consultorio **habitual** |
| | `fixedOffice` | bool | Monolito: `consultorioFijo`. La carga de citas (módulo 5) no le cambia el consultorio |
| | `isActive` | bool | No hay borrado: se desactiva (su nombre está en el histórico de turnos) |
| | `userId` | uuid, nullable | Cuenta del sistema del médico. **Única**. La API de esta spec no la escribe (módulo 7) |
| | `externalKey` | text, nullable | Cómo lo nombra el reporte de citas. Único por negocio. Solo lo escribe la carga (módulo 5) |
| | `createdAt`, `updatedAt` | timestamp | |
| `ProfessionalProgram` (`professional_programs`) | `professionalId` + `programId` | PK compuesta | FK al médico `CASCADE`; al programa **`RESTRICT`** (respaldo de "no borrar con médicos") |
| | `createdAt` | timestamp | La fecha real de la asignación: no se reescribe al volver a guardar |
| `ProfessionalSpecialty` (`professional_specialties`) | (igual, con `specialtyId`) | | |

### Contrato de API

Todas filtran por el negocio del token; un id de otro negocio → **404**.

| Verbo | Ruta | Quién | Cuerpo / query | Respuesta |
| --- | --- | --- | --- | --- |
| GET | `/api/professionals` | cualquier cuenta del negocio | `?serviceId=` · `?all=true` incluye inactivos (exige sección `professionals`) | médicos por nombre |
| GET | `/api/professionals/:id` | cualquier cuenta del negocio | — | médico |
| POST | `/api/professionals` | sección `professionals` | `{ name, serviceId, shift, fixedShift?, officeId? }` | 201, médico |
| PATCH | `/api/professionals/:id` | sección `professionals` | `{ name?, serviceId?, shift?, fixedShift?, officeId? (null = sin consultorio), fixedOffice?, isActive? }` | médico |
| GET | `/api/professionals/:id/programs` | sección `professionals` | — | sus programas (todos los guardados) |
| PUT | `/api/professionals/:id/programs` | sección `professionals` | `{ programIds: uuid[] }` (máx. 50) | sus programas |
| GET/PUT | `/api/professionals/:id/specialties` | igual | `{ specialtyIds: uuid[] }` | sus especialidades |
| GET | `/api/programs/by-professional` | sección `professionals`, `appointments` o `agenda` | — | `{ [professionalId]: Program[] }` solo **vigentes**; sin ninguno no aparece |
| GET | `/api/specialties/by-professional` | igual | — | igual |

Respuesta de un médico: `{ id, name, serviceId, shift, fixedShift, officeId,
fixedOffice, isActive, hasAccount, createdAt, updatedAt }` (`hasAccount` =
tiene `userId`; el id de la cuenta no sale).

### Reglas de negocio

1. **Nombre**: 3–80; vacío → `Ingresa el nombre del profesional.`; repetido
   (sin distinguir mayúsculas, también al **editar**) → 400
   `Ya existe un profesional llamado "X".` El índice lo defiende si dos guardan
   a la vez.
2. **Servicio**: del negocio (404 `El servicio indicado no existe.`) y por
   profesional; si es `SHARED` → 400
   `X atiende por ventanilla (orden de llegada), así que no lleva profesionales asignados.`
3. **Jornada fija**: con `fixedShift: true` la jornada se guarda `FULL_DAY`
   aunque se pida otra; sin tocar el interruptor, conserva lo que tenía
   (`jornada-fija.ts`).
4. **Consultorio**: del negocio (404 `El consultorio indicado no existe.`).
   **Consultorio fijo** (`consultorioFijoTrasEditar`): sin consultorio, nunca
   fijo; si el administrador lo marcó, manda lo que marcó; si no, cambiarlo a
   mano lo deja fijo (está corrigiendo al reporte); si no, conserva el de antes.
5. **Desactivar / reactivar** con `isActive`. No hay DELETE.
6. **Asignar programas / especialidades** (PUT, reemplaza el conjunto entero,
   en una transacción: o entra todo o nada; las filas que se quedan conservan
   su fecha). Por cada id, sin repetidos:
   - no existe o es de otro negocio → 400 `Uno de los programas elegidos ya no existe. Recarga la página.` / `Una de las especialidades…`
   - de otro servicio que el del médico → 400 `El programa "X" es de otro servicio que el del médico.`
   - desactivado → 400 `El programa "X" está desactivado.`, **salvo** que el
     médico ya lo tuviera (no se le quita por volver a guardar su ficha).
   - Lista vacía = consulta general de su servicio.
   - Dos PUT simultáneos del mismo médico no chocan en la llave primaria.
7. **Vigentes**: los que cuentan para el médico son los **activos y de su
   servicio actual**. Si le cambian el servicio, los viejos quedan guardados
   (`GET /:id/programs` los trae) pero no salen en `by-professional`.
8. **Completa SPEC-04** (`ServicesService`):
   - borrar servicio con médicos (activos o no) → 400 `X tiene N profesional(es) asignado(s). Muévelos a otro servicio antes de eliminarlo.` (+ la FK `RESTRICT` como respaldo).
   - pasar un servicio a `SHARED` con médicos → 400 `X tiene N profesional(es) asignado(s), y un servicio de ventanilla no lleva profesionales. Muévelos a otro servicio antes de cambiar el modo de fila.`
9. **Completa SPEC-05**: borrar un programa / especialidad que tiene médicos
   (activos o no) → 400 `Este programa no se puede borrar porque tiene médicos asociados.` /
   `Esta especialidad…`. Se cuenta en la misma transacción que el borrado y la
   FK `RESTRICT` traduce la carrera al mismo mensaje.
10. Auditoría: `PROFESIONAL_CREADO` (con `shift`, `fixedShift`),
    `PROFESIONAL_ACTUALIZADO` (campos cambiados, legibles: nombre del servicio
    y del consultorio, no ids), `PROFESIONAL_PROGRAMAS_CAMBIADOS`,
    `PROFESIONAL_ESPECIALIDADES_CAMBIADAS` (con los nombres). Como en SPEC-04/05,
    se registran; la lista blanca decide si se guardan.

### Reglas que se activan con módulos posteriores

Métodos con nombre en `ProfessionalsService` que hoy pasan siempre.

| Regla del monolito | Mensaje | La completa |
| --- | --- | --- |
| No cambiar de servicio con citas programadas de hoy en adelante | `X tiene citas programadas en Y. Atiéndelas o cancélalas antes de cambiarle el servicio.` | Citas (módulo 5) |
| No pasar a `SHARED` con citas vivas | (SPEC-04) | Citas (módulo 5) |
| No desactivar con pacientes sin cerrar hoy | `X tiene N paciente(s) sin cerrar. Cierra su atención antes de darlo de baja.` | Turnos (módulo 6) |
| No mover a un servicio o consultorio fuera de uso con pacientes sin cerrar hoy | (`motivoQueImpideMoverAFueraDeUso`) | Turnos (módulo 6) |
| Al desactivar: revocar sus enlaces/PIN y cerrar su canal en vivo | — | Consultorio del médico (módulo 7) |
| **Cupo del consultorio**: hasta 2 médicos por puerta y jornada, solo ocupa quien tiene citas; si choca → 409 con los ocupantes y `onConflict: swap \| continue` | (textos de `cupo-de-consultorio.ts`) | Citas (módulo 5): hoy nadie tiene citas, así que nadie ocupa y mover siempre entra |
| No borrar un programa / especialidad que usa un televisor | (SPEC-05) | Televisores (módulo 9) |
| Avisar a las pantallas que cambió un médico | — | Tiempo real (módulo 8) |

## Sin cambios / fuera de alcance

- **Consultorio temporal** (`asignaciones_temporales_consultorio`, "solo por
  unos días") y **cambio definitivo desde Citas** con la pregunta del cupo: se
  apoyan en las citas de cada médico. Se propone una spec propia junto al
  módulo 5.
- `GET /professionals?date=` (cada médico con el consultorio de ese día): va
  con el consultorio temporal.
- **Jornadas de hoy** y recalcular la habitual desde las citas
  (`/profesionales/jornadas`): módulo 5.
- PIN, enlaces y cuenta del médico (`userId`): módulo 7.
- Unir el médico creado a mano con el del reporte (`externalKey`): carga de
  citas, módulo 5.
- Rótulo "Consultorio 1 · PYM": lo arma el frontend con `label` del consultorio
  y `by-professional`; el televisor no lo usa.

## Para el frontend

- Pantalla **Profesionales**: `GET /api/professionals?all=true`, `POST`,
  `PATCH /api/professionals/:id`. Formulario: nombre, servicio (solo los
  `BY_PROFESSIONAL`), jornada (`MORNING`/`AFTERNOON`/`FULL_DAY`), "Siempre día
  completo" (`fixedShift`, bloquea la jornada en `FULL_DAY`), consultorio
  (`officeId`, `null` = sin asignar) y "Consultorio fijo" (`fixedOffice`; se
  marca solo al elegir otro consultorio, se desmarca al quitarlo), activo.
- En la misma ficha: programas y especialidades del **servicio del médico**
  (`GET /api/programs?serviceId=…`), marcados con
  `GET /api/professionals/:id/programs`; guardar con `PUT` y la lista completa.
- Lista de Profesionales y agenda: rótulo con
  `GET /api/programs/by-professional` (una sola petición, no una por médico).
- Selectores (agenda, admisiones): `GET /api/professionals?serviceId=…` trae
  solo activos.
- Errores: 400 con el mensaje en español, 404, 403, 429.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/professionals/**` | Nuevo módulo: entidad, DTOs, service, controller, `interfaces/shift.ts`, `helpers/{fixed-shift,fixed-office}.ts` + pruebas unitarias |
| `src/professionals/entities/professional-{program,specialty}.entity.ts` | Tablas de unión |
| `src/programs/**`, `src/specialties/**` | `by-professional`; `ensureCanBeDeleted` cuenta médicos en transacción |
| `src/common/helpers/catalog-name.ts` | `currentFor` (vigentes) y `assignmentDiff` |
| `src/services/services.service.ts` | Borrado y cambio a `SHARED` con médicos |
| `docs/MIGRACION.md` | Glosario: `Shift`; consultorio temporal a una spec con el módulo 5 |

## Criterios de aceptación

1. Crear médico → 201; nombre repetido (otra mayúscula) → 400; mismo nombre en
   otro negocio → 201; en servicio `SHARED` → 400; servicio u consultorio de
   otro negocio → 404.
2. `fixedShift: true` con `shift: MORNING` → se guarda `FULL_DAY`; luego pedir
   `AFTERNOON` sin tocar el interruptor → sigue `FULL_DAY`; apagarlo y pedir
   `AFTERNOON` → `AFTERNOON`.
3. Consultorio fijo: asignar consultorio sin marcar → `fixedOffice: true`;
   marcarlo `false` en la misma edición → `false`; quitar el consultorio →
   `false`.
4. PATCH de cada campo se guarda; renombrar a uno tomado → 400; desactivar y
   reactivar.
5. `GET` sin `all` no trae inactivos; `all=true` sin la sección → 403;
   `?serviceId` filtra.
6. PUT de programas: asigna, reemplaza (los que se quedan conservan
   `createdAt`), vacía; uno de otro servicio, desactivado o inexistente → 400 y
   no cambia nada; uno desactivado que ya tenía se conserva.
7. `by-professional` trae solo vigentes; tras cambiar al médico de servicio,
   sus programas viejos no salen ahí pero sí en `GET /:id/programs`.
8. Borrar programa con médico → 400 con el mensaje; quitárselo y borrarlo → 204.
9. Borrar servicio con médico (aunque inactivo) → 400; pasarlo a `SHARED` →
   400.
10. Lo mismo (6–8) para especialidades.
11. Ids de otro negocio → 404 en todas las rutas.
12. Concurrencia: 6 POST con el mismo nombre → un 201; 2 PUT simultáneos del
    mismo médico → sin 500.
13. `build`, `lint`, unitarias y e2e; regresión SPEC-04 y SPEC-05.

## Progreso

- [x] Aprobada por el dueño
- [x] Entidades y helpers (jornada fija, consultorio fijo, vigentes) + unitarias
- [x] Ficha: CRUD de profesionales
- [x] Asignación de programas y especialidades + `by-professional`
- [x] Reglas que completan SPEC-04 y SPEC-05
- [x] Verificación contra Postgres local
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-06 contra Postgres local: **75/75** comprobaciones en
vivo, regresión de SPEC-05 (63/63), 65 pruebas unitarias (12 nuevas: jornada
fija, consultorio fijo, asignación, vigentes), `build`, `lint` y e2e. Negocios
de prueba borrados al terminar (`hospital-chinu` y `prueba` intactos).

| # | Resultado |
| --- | --- |
| 1 | `"  Ana Gómez "` → 201 `"Ana Gómez"`, `hasAccount: false`, sin `userId`; `"ANA GÓMEZ"` → 400; mismo nombre en otro negocio → 201; servicio `SHARED` → 400 "Caja atiende por ventanilla…"; servicio y consultorio de otro negocio → 404; nombre corto y jornada inválida → 400 |
| 2 | `fixedShift` + `MORNING` → `FULL_DAY`; pedir `AFTERNOON` sin tocar el interruptor → sigue `FULL_DAY`; apagarlo → `AFTERNOON` |
| 3 | Asignar consultorio → `fixedOffice: true`; cambiarlo marcando `false` → `false`; quitarlo (`null`) → sin consultorio y no fijo |
| 4 | PATCH de nombre, jornada y consultorio se guardan; nombre tomado → 400; a servicio `SHARED` → 400; desactivar y reactivar |
| 5 | Sin `all`: solo activos; `all=true` trae inactivos por nombre; `?serviceId` filtra; `all=true` sin sección → 403 |
| 6 | PUT asigna sin repetidos, reemplaza, vacía; de otro servicio, de otro negocio, no uuid o desactivado nuevo → 400 y no cambia nada; el desactivado que ya tenía se conserva |
| 7 | `by-professional` trae solo vigentes; tras cambiar al médico de servicio no salen ahí pero `GET /:id/programs` los sigue trayendo |
| 8 | Borrar programa / especialidad con médico → 400 con el mensaje; quitárselo y borrarlo → 204 |
| 9 | Borrar servicio con médico (también inactivo) → 400 "Medicina general tiene 1 profesional(es) asignado(s)…"; pasarlo a `SHARED` → 400 |
| 10 | 6–8 también para especialidades (textos en femenino) |
| 11 | GET/PATCH/PUT con ids de otro negocio → 404; listas y `by-professional` de B no traen lo de A |
| 12 | 6 POST con el mismo nombre → un 201 y cinco 400; 4 PUT simultáneos del mismo médico → 200 todos (la fila del médico se bloquea) |
| 13 | build, lint, 65 unitarias, e2e, regresión SPEC-05 |

Permisos: un operador sin sección lista médicos activos pero no ve inactivos
(403), no crea (403) ni lee los programas de la ficha (403); con `agenda` lee
`by-professional`; con `professionals` crea.

Desviaciones y notas:

- Al **crear** no se marca consultorio fijo aunque venga `officeId`
  (`fixedOffice: false`): el fijo se gana corrigiendo al reporte, como en el
  monolito.
- `PUT` con un id que no es uuid responde el mismo "…ya no existe. Recarga la
  página." (lo valida el DTO).
- Como en el monolito, después de cambiar al médico de servicio, volver a
  guardar sus programas viejos responde 400 (son de otro servicio): el frontend
  debe ofrecer solo los del servicio actual.
- Dos PUT simultáneos no se reintentan: la fila del médico se bloquea
  (`SELECT … FOR UPDATE`) y van en fila; el 503 "vuelve a intentarlo" del
  monolito no hace falta.
- Los campos de la ficha en la auditoría van legibles (nombre del servicio y del
  consultorio, no ids).
