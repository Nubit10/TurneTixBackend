# SPEC-07 — Ajustes del negocio

Estado: verificada (2026-12-06, v1, aprobada por el dueño). Alcance: módulo 4 de `docs/MIGRACION.md`,
parte 1. Los **ajustes generales** de cada negocio: sonido y mensaje de la
sala, duración de la consulta y horario de las jornadas, **cierre automático**
de turnos (topes y espera) y **nombres de las secciones** del menú. Lo que solo
sirve al televisor (fondo, columnas, abreviaturas, voz) y el logo se proponen
con los módulos que los usan: ver "Fuera de alcance".

Origen en el monolito: `app/api/turnos/configuracion/route.ts`,
`app/api/turnos/reglas-de-cierre/route.ts`, `lib/turnos/{configuracion-inicial,configuracion-version,cierre-fin-de-jornada}.ts`,
`lib/turnos/prisma-repository.ts` (`guardarConfiguracion`: coherencia de las
jornadas), `lib/validators/reglas-de-cierre.ts`, `lib/permissions/nombres-secciones.ts`,
`puedeCambiarAjustes` de `lib/permissions/rutas.ts`, modelos `Configuracion` y
`ReglasCierreTurnos`. Pruebas: `tests/{reglas-de-cierre*,nombres-secciones,configuracion*}.test.mjs`.

## Problema

El horario de las jornadas y la duración de la consulta arman la parrilla de la
agenda (módulo 5); los topes del cierre automático deciden cuándo se cierran
solos los turnos que el médico dejó abiertos (módulo 6); el sonido y el mensaje
del pie los usa el televisor. Hoy en el monolito hay **una** configuración para
**un** hospital; aquí cada negocio necesita la suya, y el menú de cada uno
puede llamar a sus secciones como quiera.

## Solución

### Modelo de datos

Una fila por negocio, creada con los valores de partida **al crear el
negocio** (y, para los negocios que ya existen, la primera vez que se lee).

| Entidad (tabla) | Campo | Tipo | Monolito | Partida |
| --- | --- | --- | --- | --- |
| `BusinessSettings` (`business_settings`) | `businessId` | uuid, PK y FK a `businesses` (`CASCADE`) | (fila "unica") | |
| | `soundEnabled` | bool | `audioActivo` | `true` |
| | `volume` | numeric 0–1 | `volumen` | `1` |
| | `footerMessage` | text ≤ 200 | `mensajePie` | `Bienvenido a {nombre del negocio}. Por favor espere a ser llamado.` |
| | `appointmentMinutes` | int 5–120 | `duracionCitaMinutos` | `15` |
| | `morningStart`, `morningEnd` | text `HH:MM` | `jornadaManana{Inicio,Fin}` | `07:00`, `12:00` |
| | `afternoonStart`, `afternoonEnd` | text `HH:MM` | `jornadaTarde{Inicio,Fin}` | `13:00`, `17:00` |
| | `morningCutoff` | text `HH:MM` | `topeManana` (tabla `reglas_cierre_turnos`) | `12:35` |
| | `afternoonCutoff` | text `HH:MM` | `topeTarde` | `19:00` |
| | `closeGraceMinutes` | int 0–120 | `minutosDeEspera` | `30` |
| | `closeRulesUpdatedBy` | uuid, nullable | `actualizadoPor` | |
| | `sectionNames` | jsonb `{ [sectionKey]: nombre }` | `nombresSecciones` | `{}` |
| | `version` | int | `actualizadoEn` como marca | `1`, sube en cada guardado |
| | `updatedAt` | timestamp | | |

Los topes del cierre viven en la misma fila (el monolito los separó solo para
no migrar su tabla), pero se guardan por su propia ruta.

### Contrato de API

El negocio sale del token; no hay ids en la URL.

| Verbo | Ruta | Quién | Cuerpo | Respuesta |
| --- | --- | --- | --- | --- |
| GET | `/api/settings` | sección `settings` o `display` | — | los ajustes (sin los topes) + `version` |
| PUT | `/api/settings` | sección `settings` o `display` | `{ version, soundEnabled?, volume?, footerMessage?, appointmentMinutes?, morningStart?, morningEnd?, afternoonStart?, afternoonEnd?, sectionNames? }` | los ajustes |
| GET | `/api/settings/close-rules` | sección `settings` | — | `{ morningCutoff, afternoonCutoff, closeGraceMinutes, updatedAt }` |
| PUT | `/api/settings/close-rules` | sección `settings` | `{ morningCutoff, afternoonCutoff, closeGraceMinutes }` | lo guardado |
| GET | `/api/settings/section-names` | cualquier cuenta del negocio | — | `{ [sectionKey]: nombre }` (solo los renombrados), para pintar el menú |

### Reglas de negocio

1. **Quién cambia qué** (`cambiosPermitidos`): con la sección `settings`
   (Ajustes, solo ADMIN) se cambia todo. Con solo `display` (Pantalla, se le
   puede dar a un operador) se cambia **solo el volumen**: lo demás que mande
   se descarta (la pantalla manda el objeto entero); si no manda volumen → 403
   `Solo el administrador puede cambiar los ajustes del sistema.`
2. **Versión** (`exigirConfiguracionAlDia`): el PUT exige la `version` que el
   administrador tenía delante; si otro guardó en medio → **409**
   `Otro administrador cambió la configuración mientras tenías esta pantalla abierta. Vuelve a cargarla y repite tu cambio para no deshacer el suyo.`
   La escritura va condicionada a la versión (dos guardados a la vez: uno gana,
   el otro 409). Sin `version` → 400 `Vuelve a cargar la pantalla de configuración antes de guardar.`
3. **Validación de campos**: `volume` 0–1; `footerMessage` ≤ 200 (recortado);
   `appointmentMinutes` entero 5–120; horas `HH:MM` estricto de 24 h
   (`La hora debe tener el formato HH:MM, por ejemplo 07:00.`).
4. **Coherencia de las jornadas** (las cuatro juntas, con lo que queda tras el
   cambio):
   - `La jornada de la mañana tiene que terminar después de empezar.` (y de la tarde)
   - `En la jornada de la mañana no cabe ni una consulta de N minutos.`
   - `La jornada de la tarde no puede empezar antes de que termine la de la mañana.`
5. **Fin de jornada contra el cierre**: si el PUT **cambia** el fin de una
   jornada y queda después de su tope → 400
   `El cierre automático de la mañana es a las 12:35; súbelo en Cierre automático de turnos antes de cambiar el fin de la jornada.`
6. **Cierre automático** (`PUT /settings/close-rules`): las tres juntas,
   `HH:MM` estricto (`Escribe la hora en formato HH:MM de 24 horas (por ejemplo 12:35).`),
   espera entera 0–120 (`Los minutos de espera deben estar entre 0 y 120.`), y
   cada tope no antes del fin de su jornada
   (`El cierre de los turnos de la mañana no puede ser antes del fin de la jornada de la mañana.` / de la tarde).
   Quién lo cambió queda en `closeRulesUpdatedBy`. Lo usa el barrido del
   módulo 6.
7. **Nombres de secciones**: el objeto entero reemplaza al anterior. Solo
   llaves de **pantalla** del catálogo (`auth/interfaces/sections.ts`, sin las
   de acción) → si no, 400 `Uno de los nombres es de una sección que no existe.`;
   cada nombre 1–40 recortado, sin caracteres de control ni de dirección del
   texto (`Cada nombre necesita al menos una letra. Para volver al de fábrica, usa "Restaurar".` /
   `Cada nombre puede tener como mucho 40 caracteres.` /
   `El nombre tiene caracteres que no se pueden mostrar.`). Se guardan **solo
   los distintos del de fábrica**; restaurar = no mandar esa llave. Cambiar un
   nombre no da ni quita permisos: la llave no cambia.
8. **Auditoría**: `CONFIGURACION_ACTUALIZADA` con solo lo que cambió (antes y
   después); también los intentos **rechazados** (`success: false`, con el
   motivo), porque dejar el negocio sin franjas para agendar tiene que quedar
   escrito aunque se haya impedido. Cerrar reglas: el mismo evento con
   `detail.closeRules`.
9. Valores de partida en una sola constante (`settings/helpers/initial-settings.ts`),
   como `CONFIGURACION_INICIAL` del monolito.

## Sin cambios / fuera de alcance

- **Televisor**: fondo (`fondoPantalla`), diseño (hoy uno solo), columnas de la
  cartelera y abreviaturas → módulo 9. **Voz del llamado** → módulo 10. Se
  agregarán a esta misma fila con su spec.
- **Logo y galería de fondos** (Cloudinary, subida firmada) → spec propia con el
  módulo 9: pide decidir si se usa Cloudinary (dependencia y cuenta por negocio).
- **Redes del negocio** (`redesHospital`, etiquetan los bloqueos de PIN) →
  módulo 7.
- `accesoProfesionales` (siempre PIN) y `disenoPantalla` (un solo diseño): no
  se migran como ajustes; son fijos.
- La zona horaria ya vive en `businesses.timeZone` (SPEC-02).
- Avisar en vivo a las pantallas que cambió la configuración → módulo 8.

## Para el frontend

- Pantalla **Ajustes**: `GET /api/settings` al abrir (guardar la `version`);
  `PUT /api/settings` con el objeto y esa `version`. Un **409** significa que
  otro guardó: mostrar el mensaje y recargar.
- Bloque **Cierre automático de turnos**: `GET/PUT /api/settings/close-rules`.
- Pantalla **Pantalla** (operador con `display`): mismo `GET`, y `PUT` con
  `{ version, volume }`.
- **Menú**: al iniciar sesión, `GET /api/settings/section-names` y usar ese
  nombre si existe; si no, el de fábrica.
- Errores: 400 con el mensaje en español, 403, 409, 429.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/settings/**` | Nuevo módulo: entidad, DTOs, service, controller, `helpers/{initial-settings,shifts,section-names}.ts` (las reglas del cierre viven en `shifts.ts`; las llaves de pantalla, en `section-names.ts`, leídas del catálogo) + `settings-rules.spec.ts` |
| `src/businesses/businesses.service.ts` | Crea la fila de ajustes con el negocio (misma transacción) |
| `docs/MIGRACION.md` | Glosario (`BusinessSettings` ya está; topes, espera); módulo 4 partido |

## Criterios de aceptación

1. Un negocio nuevo nace con sus ajustes de partida (mensaje con su nombre);
   uno viejo sin fila los recibe al primer `GET`.
2. `PUT` de cada campo se guarda y sube `version`; los ajustes de A no tocan
   los de B.
3. `version` vieja → 409 y nada guardado; dos PUT simultáneos con la misma
   versión → un 200 y un 409; sin `version` → 400.
4. Jornadas incoherentes (fin antes del inicio, no cabe una consulta, tarde
   antes que la mañana) → 400 con el mensaje; nada guardado y el intento queda
   apuntado.
5. Mover el fin de la mañana a 13:00 con tope 12:35 → 400; subir primero el
   tope y luego el fin → 200.
6. Cierre: formato `9:00` o `24:00` → 400; espera 121 → 400; tope antes del
   fin de su jornada → 400; válido → 200 con `closeRulesUpdatedBy`.
7. Operador con solo `display`: `PUT { version, volume, footerMessage }` →
   guarda solo el volumen; sin `volume` → 403; `close-rules` → 403.
8. Nombres: llave inexistente o de acción → 400; vacío, 41 caracteres o con
   carácter de control → 400; uno igual al de fábrica no se guarda; no
   mandarlo lo restaura; `section-names` lo devuelve a cualquier cuenta.
9. Sin sección `settings` ni `display` → 403; super admin → 403.
10. `build`, `lint`, unitarias y e2e; regresión SPEC-02 (crear negocio).

## Progreso

- [x] Aprobada por el dueño
- [x] Helpers (partida, jornadas, cierre, nombres) + unitarias
- [x] Entidad y creación con el negocio
- [x] Rutas de ajustes, cierre y nombres
- [x] Verificación contra Postgres local
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-06 contra Postgres local: **41/41** comprobaciones en
vivo con dos negocios de prueba (borrados después), más `build`, `lint`,
76 unitarias (11 de esta spec) y e2e.

| Criterio | Resultado |
| --- | --- |
| 1. Nace con ajustes de partida; uno viejo los recibe al primer GET | ✅ |
| 2. Cada campo se guarda y sube `version`; A no toca a B | ✅ |
| 3. Versión vieja → 409; dos PUT a la vez → 200 + 409; sin versión → 400 | ✅ |
| 4. Jornadas incoherentes → 400, nada guardado, intento apuntado | ✅ |
| 5. Fin de la mañana tras el tope → 400; subir tope y luego fin → 200 | ✅ |
| 6. Cierre: formato, espera 121, tope antes del fin → 400; válido → 200 | ✅ |
| 7. Solo `display`: guarda solo el volumen; sin volumen → 403; cierre → 403 | ✅ |
| 8. Nombres: llaves, vacío, largo, control → 400; restaurar; lectura para todos | ✅ |
| 9. Sin sección → 403; super admin → 403 | ✅ |
| 10. build, lint, unitarias, e2e; crear negocio (SPEC-02) sigue igual | ✅ |

Hallado al verificar: los campos que el PUT no manda llegan del DTO como
`undefined` y pisaban los guardados; ahora solo se toma lo que vino.
