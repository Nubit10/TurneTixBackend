# SPEC-46 — Flujos que se contradicen o se saltan una regla

> Cambiada por la SPEC-61 (2026-12-25): `officeIds` de un televisor sí acepta ventanillas.

Estado: verificada (2026-12-22, v1). Aprobada por el dueño por escrito ese día
("esas cosas debemos corregirlas, tanto en el backEnd como en el frontEnd").
Alcance: consultorios, servicios, profesionales, ventanillas, usuarios y
televisores. Sin tablas ni columnas nuevas.

## Problema

La auditoría de los dos proyectos encontró acciones que el sistema permitía aunque
otra parte dice que no se puede:

1. Se podía **desactivar** un consultorio, un servicio o un médico **con pacientes
   esperándolo hoy**: quedaban en la sala sin nadie que los pudiera llamar. Eran
   reglas aprobadas (SPEC-04 y SPEC-06) que quedaron como métodos vacíos a la espera
   del módulo 6 y nunca se completaron.
2. Una **ventanilla de admisiones** se podía cambiar por `PATCH /offices/:id`
   (número, nombre, servicio, apagarla), saltándose lo que cuida Admisiones: número
   libre, que no esté atendiendo y quién la atiende.
3. `POST /offices` dejaba crear un consultorio en el servicio Admisiones sin sala:
   una ventanilla que no existe en ningún módulo.
4. **Apagar el servicio Admisiones** en Servicios dejaba fuera de uso todas las
   ventanillas, que en Admisiones seguían activas.
5. Quitar la **última ventanilla** de un módulo con gente esperando dejaba a esas
   personas sin quien las llame.
6. Apagar o cambiar de sala a una **admisionista que está atendiendo** soltaba su
   ventanilla; desde Admisiones eso mismo se rechaza.
7. Un televisor de "solo consultorios" aceptaba una **ventanilla** entre sus
   consultorios elegidos, contra SPEC-44.

## Solución

### Reglas de negocio

"Hoy" es el día en la zona del negocio. "En la sala" = `WAITING`, `CALLED` o
`IN_SERVICE` de hoy. Las citas programadas **no** impiden desactivar.

1. `PATCH /offices/:id` con `isActive: false`: 400 si ahí están atendiendo a alguien,
   o si un médico que atiende hoy ahí (habitual o temporal) tiene pacientes esperando.
2. `PATCH /offices/:id` hacia un servicio fuera de uso: 400 con pacientes en la sala
   de los médicos de ese consultorio.
3. `PATCH /services/:id` con `isActive: false`: 400 con turnos de hoy en la sala. El
   de Admisiones, 400 mientras tenga ventanillas activas.
4. `PATCH /services/:id` a `BY_PROFESSIONAL`: 400 con turnos de hoy sin médico.
5. `DELETE /services/:id`: 400 si alguna vez tuvo turnos (antes, error 500 por la
   clave foránea).
6. `PATCH /professionals/:id` con `isActive: false`: 400 con pacientes en la sala.
   Hacia un servicio fuera de uso, también. El consultorio fuera de uso ya lo
   rechazaba el cupo (SPEC-09).
7. Una ventanilla (servicio Admisiones con sala) no se cambia por `/offices/:id`:
   400 si algo cambia. Ningún consultorio entra al servicio Admisiones por
   `/offices`, ni al crear ni al editar.
8. `PATCH`/`DELETE /desks/:id` que deje a la sala sin ventanillas activas: 409 si hay
   personas esperando hoy en esa sala.
9. `PATCH /users/:id` que apague, cambie de rol o de sala a quien tiene ahora a una
   persona llamada: 409, como en Admisiones.
10. `officeIds` de un televisor no acepta ventanillas: 400.

Las reglas valen igual para las integraciones: pasan por los mismos servicios.

### Contrato de API

| Ruta | Cambio |
| --- | --- |
| `GET /offices`, `GET /offices/:id` | Campo nuevo `isDesk`: es una ventanilla de admisiones |
| `GET /services` | Campo nuevo `isAdmissions` |

## Sin cambios / fuera de alcance

- La sala de un consultorio se guarda por `PATCH /offices/:id` y por
  `PUT /rooms/:id/offices`: las dos escriben el mismo dato con la misma regla. El
  frontend deja una sola para cambiarla (su SPEC-52).
- Los siete consultorios de Admisiones sin sala que hay en la base local (de cuando se
  adoptó el servicio) no se tocan: se pueden editar y pasar a otro servicio.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/tickets/helpers/out-of-use.ts` | Nuevo. Mensajes y consultas de "hay pacientes hoy" |
| `src/offices/offices.service.ts` | Reglas 1, 2 y 7; `isDesk` |
| `src/services/services.service.ts` | Reglas 3, 4 y 5; `isAdmissions` |
| `src/professionals/professionals.service.ts` | Regla 6 |
| `src/admissions/desks.service.ts` | Regla 8 |
| `src/users/users.service.ts` | Regla 9 |
| `src/screens/screens.service.ts` | Regla 10 |

## Criterios de aceptación

1. Cada regla, en vivo: el rechazo con su mensaje, y que sin pacientes sí deja.
2. Lo que ya funcionaba sigue: editar consultorios, mover ventanillas, etc.
3. `npm run build`, `npm run lint` y pruebas sin errores.

## Progreso

- [x] Reglas y mensajes puros con sus pruebas
- [x] Consultorios, servicios y profesionales
- [x] Ventanillas, usuarios y televisores
- [x] Verificación en vivo contra una copia de la base
- [x] 3010 con el código nuevo

## Resultado

2026-12-22: 57/57 comprobaciones en vivo contra una copia de la base (ya borrada), 451
pruebas unitarias, build y lint limpios. El 3010 ya la tiene; no hay columnas nuevas ni
migración. El frontend quedó conectado en su SPEC-52. Prompt:
`docs/prompts/SPEC-46-frontend.md`.
