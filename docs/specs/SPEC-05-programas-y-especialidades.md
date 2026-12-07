# SPEC-05 — Catálogo: programas y especialidades

Estado: verificada (2026-12-06, v1). Alcance: módulo 3 de `docs/MIGRACION.md`,
parte 2 de 3 (SPEC-04 servicios y consultorios · **SPEC-05 programas y
especialidades** · SPEC-06 profesionales). Solo el **catálogo** (crear,
renombrar, activar/desactivar, borrar). Asignarlos a un médico va en SPEC-06.

Origen en el monolito: `lib/programas/{reglas,catalogo,repository,prisma-repository}.ts`,
`lib/especialidades/{reglas,catalogo,repository}.ts`,
`lib/catalogo-del-medico/{reglas,profesional}.ts` (lo común a los dos),
`lib/validators/especialidades.ts`, `app/api/turnos/{programas,especialidades}/route.ts`
y `[id]/route.ts`, modelos `Programa` y `Especialidad` de `prisma/schema.prisma`.
Pruebas: `tests/{programas,especialidades,especialidades-rutas,programas-postgres,programas-postgres-carreras,especialidades-postgres,borrado-de-servicios-y-programas,programas-servicio-con-programas}.test.mjs`.

## Problema

Dentro de un servicio hay **programas** (PYM, Crónicos, Ruta materna…) y
**especialidades** (Pediatría, Ginecología…). Son cosas distintas, pero se
manejan igual: las crea el administrador a mano (no vienen del reporte del
hospital), son del **médico** (no del consultorio) y un médico puede tener
varios, ninguno o de los dos tipos; ninguno = consulta general de su servicio.
Sirven para el rótulo del médico ("Consultorio 1 · PYM"), para filtrar qué
médicos muestra cada televisor y para lo que dice la voz. Sin el catálogo,
SPEC-06 no tiene qué asignarle a un médico.

## Solución

Dos módulos gemelos, `programs` y `specialties`, con las mismas reglas. Lo que
comparten (sanear el nombre, la llave de comparación, el orden) va en un helper
común; los mensajes los pone cada módulo, porque uno dice "programa" y el otro
"especialidad".

```
Admin → POST /api/programs { name, serviceId }
      → ProgramsService.create → servicio del negocio (404 si no) → nombre libre en el servicio → BD
```

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Program` (`programs`) | `id` | uuid | |
| | `businessId` | uuid | Del token |
| | `serviceId` | uuid | FK a `services`, **`ON DELETE RESTRICT`**: un servicio con programas no se borra. No se cambia después de crear |
| | `name` | text | 2–60. Se guarda **saneado**: sin espacios en los extremos y los de en medio reducidos a uno ("Ruta   materna " → "Ruta materna") |
| | `nameKey` | text | `lower(name)` saneado, lo mantiene la entidad (como en SPEC-04). No sale en la respuesta |
| | `isActive` | bool | Por defecto `true` |
| | `createdAt`, `updatedAt` | timestamp | |
| `Specialty` (`specialties`) | (los mismos campos) | | Mismo modelo, otra tabla |

Unicidad **en la base**: `UNIQUE (businessId, serviceId, nameKey)` en cada
tabla. El nombre es único **dentro de su servicio**: "Crónicos" puede existir
en dos servicios a la vez; un programa y una especialidad pueden llamarse igual.

Las tablas que unen médico con programa/especialidad
(`profesionales_programa`, `profesionales_especialidad`) **no** van aquí: las
crea SPEC-06 junto con `professionals`.

### Contrato de API

Todas filtran por el negocio del token; un id de otro negocio → **404**.
Las rutas de especialidades son las mismas cambiando `programs` por
`specialties`.

| Verbo | Ruta | Quién | Cuerpo / query | Respuesta |
| --- | --- | --- | --- | --- |
| GET | `/api/programs` | sección `services`, `offices` o `professionals` | `?serviceId=` filtra por servicio (uuid inválido → 400) | **activos e inactivos**, por nombre |
| POST | `/api/programs` | sección `services` | `{ name, serviceId }` | 201, programa |
| PATCH | `/api/programs/:id` | sección `services` | `{ name?, isActive? }` | programa |
| DELETE | `/api/programs/:id` | sección `services` | — | 204 |

Respuesta de cada uno: `{ id, name, serviceId, isActive, createdAt, updatedAt }`.

La lista trae siempre los inactivos, como el monolito: solo la pide el panel
del catálogo y la ficha del médico, que los necesitan para volver a activarlos.
Por eso pide las mismas secciones que `GET /api/services?all=true`.

### Reglas de negocio

1. Nombre: 2–60 caracteres después de quitar los espacios de los extremos.
   Mensajes del monolito: `El nombre debe tener al menos 2 caracteres.` /
   `El nombre no puede pasar de 60 caracteres.`
2. Nombre repetido en el mismo servicio (sin distinguir mayúsculas ni
   espacios) → 400:
   - `Ya existe un programa llamado "X" en este servicio.`
   - `Ya existe una especialidad llamada "X" en este servicio.`

   Se valida antes para contestar en español; si dos administradores crean a
   la vez y gana el índice, el mismo mensaje.
3. El servicio tiene que ser del negocio (activo o inactivo: a un servicio
   desactivado se le pueden preparar programas). Si no existe o es de otro
   negocio → 404 `El servicio indicado no existe.` (el monolito responde 400;
   aquí manda la regla multi-negocio de AGENTS.md).
4. `PATCH` solo cambia `name` e `isActive`. El servicio no se cambia: si un
   programa está en el servicio equivocado, se crea en el bueno y se borra o
   desactiva el otro.
5. **Desactivar** no rompe nada: el programa deja de contar para sus médicos
   (no se muestra, ni filtra el televisor, ni lo dice la voz), pero se les
   conserva y vuelve al reactivarlo. Esas lecturas son de SPEC-06 y módulos
   8–10.
6. **Borrar** es de verdad y solo si nadie lo usa; si no, se desactiva. Hoy no
   hay médicos ni televisores, así que se borra siempre (ver tabla de abajo).
7. **Borrar un servicio** con programas o especialidades, activos o
   inactivos, → 400. Se completa la comprobación con nombre que dejó SPEC-04
   (`ensureCanBeDeleted` de `ServicesService`):
   - `Este servicio no se puede borrar porque tiene programas.`
   - `Este servicio no se puede borrar porque tiene especialidades.`

   La FK `RESTRICT` es el respaldo: si alguien crea un programa entre la
   comprobación y el borrado, el error `23503` de esa llave se traduce al mismo
   mensaje, no a un 500.
8. Orden por nombre en español (`localeCompare(…, 'es')`: "Ácido" junto a "A").
9. Auditoría: `PROGRAMA_CREADO/ACTUALIZADO/ELIMINADO` y
   `ESPECIALIDAD_CREADA/ACTUALIZADA/ELIMINADA`, con `serviceId` al crear y los
   campos cambiados (+ `estado: activado/desactivado`) al editar. Al borrar,
   el nombre se lee **antes** para que el apunte lo tenga. Igual que SPEC-04:
   no están en la lista blanca, hoy no se guardan.

### Reglas que se activan con módulos posteriores

Comprobaciones con nombre en cada service que hoy pasan siempre, como en
SPEC-04.

| Regla del monolito | Mensaje | La completa |
| --- | --- | --- |
| No borrar un programa que tiene médicos (activos o no) | `Este programa no se puede borrar porque tiene médicos asociados.` | SPEC-06 (en la misma transacción que el borrado + FK `RESTRICT` de respaldo) |
| No borrar una especialidad que tiene médicos | `Esta especialidad no se puede borrar porque tiene médicos asociados.` | SPEC-06 |
| No borrar un programa / especialidad que cubre un televisor | `Este programa no se puede borrar porque lo usa un televisor.` / `Esta especialidad …` | Televisores (módulo 9) |
| Asignar al médico solo los de su servicio; uno desactivado no se da a nadie nuevo pero se le conserva a quien ya lo tenía; reemplazo del conjunto entero en transacción | (textos de `programasAsignables`) | SPEC-06 |
| "Vigentes" de un médico (activos y de su servicio) y lectura por médico (`por-profesional`) | — | SPEC-06 |
| Rótulo "Consultorio 1 · PYM" | — | SPEC-06 / Citas |
| Avisar a pantallas abiertas que cambió el catálogo | — | Tiempo real (módulo 8) |

## Sin cambios / fuera de alcance

- Asignación a médicos, tablas de unión y `GET …/by-professional`: SPEC-06.
- Grupos de TV que filtran por programa o especialidad: módulo 9.
- La cuenta de demostración con catálogo en memoria del monolito: fuera de la
  migración (`PRODUCT.md`).

## Para el frontend

- En la pantalla **Servicios** (o donde el diseño ponga el catálogo), cada
  servicio con sus programas y especialidades:
  `GET /api/programs?serviceId=…` y `GET /api/specialties?serviceId=…`
  (o sin `serviceId` para todo el negocio y agrupar en pantalla).
- Crear: `POST /api/programs` `{ "name": "PYM", "serviceId": "<uuid>" }`.
- Renombrar / activar / desactivar: `PATCH /api/programs/:id`
  `{ "name": "Crónicos" }` o `{ "isActive": false }`.
- Borrar: `DELETE /api/programs/:id` → 204. Si un día responde 400, mostrar
  el mensaje y ofrecer **desactivar**.
- Borrar un servicio con programas o especialidades ahora responde 400 con el
  mensaje: mostrarlo tal cual.
- Errores: 400 con mensaje en español (nombre corto/largo/repetido, uuid
  inválido), 404 (id o servicio que no existe), 403 sin la sección, 429.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/common/helpers/catalog-name.ts` | Nuevo. `sanitizeName`, `nameKey`, `sortByName` (de `lib/catalogo-del-medico/reglas.ts`) + pruebas unitarias |
| `src/programs/**` | Nuevo módulo (entidad, DTOs, service, controller) |
| `src/specialties/**` | Nuevo módulo, gemelo |
| `src/services/services.service.ts` | `ensureCanBeDeleted` cuenta programas y especialidades; traduce el `23503` de sus FK |
| `src/app.module.ts` | Registra los dos módulos |
| `docs/MIGRACION.md` | Módulo 3: SPEC-05 hecha al verificar |

## Criterios de aceptación

1. Crear programa → 201 con el nombre saneado ("  Ruta   materna " →
   "Ruta materna"). Nombre de 1 o de 61 caracteres → 400 con el mensaje.
2. Mismo nombre en el mismo servicio (otra mayúscula o espacios) → 400 "Ya
   existe un programa llamado…". El mismo nombre en **otro servicio**, en
   **otro negocio** o como **especialidad** → 201.
3. `serviceId` inexistente o de otro negocio → 404; `serviceId` no uuid → 400.
   En un servicio inactivo → 201.
4. `GET` trae activos e inactivos, por nombre; `?serviceId=` filtra;
   `?serviceId=abc` → 400.
5. `PATCH` de nombre y de `isActive` se guardan; renombrar a uno tomado en su
   servicio → 400; mandar `serviceId` → 400 (campo no permitido).
6. `DELETE` → 204; otra vez → 404.
7. Borrar un servicio con un programa inactivo → 400 "…tiene programas."; con
   una especialidad → 400 "…tiene especialidades."; sin ninguno → 204.
8. Ids de otro negocio en GET/PATCH/DELETE → 404; la lista de B solo trae lo
   de B.
9. Operador sin sección → 403 en todo; con `professionals` puede listar pero
   no crear; con `services` puede todo.
10. Lo mismo (1–9) para especialidades.
11. 6 POST simultáneos con el mismo nombre → un 201 y cinco 400 en español.
12. `build`, `lint`, unitarias y e2e sin errores; regresión SPEC-04.

## Progreso

- [x] Aprobada por el dueño
- [x] Helper común del nombre + pruebas unitarias
- [x] Módulo `programs`
- [x] Módulo `specialties`
- [x] Borrado de servicio con programas / especialidades
- [x] Verificación contra Postgres local
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-06 contra Postgres local: **63/63** comprobaciones en
vivo (los criterios 1–9 y 11 para programas y para especialidades), pruebas
unitarias del nombre, `build`, `lint`, unitarias y e2e. Negocios de prueba
borrados al terminar (`hospital-chinu` y `prueba` intactos).

| # | Resultado |
| --- | --- |
| 1 | `"  Ruta   materna "` → `"Ruta materna"`; 1 y 61 caracteres → 400 con el mensaje del monolito |
| 2 | `" RUTA  MATERNA"` en el mismo servicio → 400 "Ya existe un programa llamado…" / "…una especialidad llamada…"; en otro servicio y en otro negocio → 201 |
| 3 | Servicio inexistente y de otro negocio → 404 "El servicio indicado no existe."; `abc` → 400 "El servicio indicado no es válido."; servicio inactivo → 201 |
| 4 | La lista trae inactivos, ordenada en español ("Ácido fólico" primero); sin `nameKey` ni `businessId`; `?serviceId` filtra; `?serviceId=abc` → 400 |
| 5 | PATCH de nombre (saneado) y `isActive` se guardan; nombre tomado → 400; `serviceId` → 400 |
| 6 | DELETE → 204; otra vez → 404 |
| 7 | Servicio con programa inactivo → 400 "…tiene programas."; con especialidad → 400 "…tiene especialidades."; sin ninguno → 204 |
| 8 | PATCH/DELETE con ids de otro negocio → 404; la lista de B solo trae lo de B |
| 9 | Operador sin sección → 403 (GET y POST); con `professionals` lista pero no crea (403); con `services` crea y edita. Super admin → 403; sin token → 401 |
| 10 | Todo lo anterior también para especialidades |
| 11 | 6 POST simultáneos con el mismo nombre → `201,400,400,400,400,400`, todos los 400 en español (lo defiende el índice único) |
| 12 | build, lint, unitarias, e2e |

Desviaciones y notas:

- Mandar `serviceId` en el PATCH responde 400 con el mensaje en inglés de
  `forbidNonWhitelisted` (`property serviceId should not exist`), igual que
  cualquier campo de más en el resto de la API.
- El "vuelve a intentarlo" (503) del monolito para conflictos de transacción es
  del reemplazo de programas del médico: llega con SPEC-06.
- Archivos extra: `src/common/dtos/list-by-service.dto.ts` (el `?serviceId=` de
  las dos listas) y `src/common/helpers/is-foreign-key-violation.ts` (el
  `23503` de las FK `programs_service_fk` / `specialties_service_fk`).
- `ensureCanBeDeleted` de programas y especialidades queda como método vacío
  con nombre (médicos: SPEC-06; televisores: módulo 9).
