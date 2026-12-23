# Prompt para el frontend — SPEC-46: flujos que se contradicen

> **Estado del backend:** verificada, y el 3010 ya la tiene. El frontend ya la conectó
> (su SPEC-52); este archivo queda como contrato.

Rutas con `Authorization: Bearer <token>` y prefijo `/api`. Ninguna ruta nueva.

## Campos nuevos

- `GET /offices` y `GET /offices/:id`: `isDesk` (es una ventanilla de admisiones).
- `GET /services`: `isAdmissions` (el servicio de las ventanillas).

## Rechazos nuevos

El `message` viene en español y dice cuántas personas hay: se muestra tal cual.

| Ruta | Cuándo | Código |
| --- | --- | --- |
| `PATCH /offices/:id` | Desactivarlo, o pasarlo a un servicio fuera de uso, con pacientes en la sala | 400 |
| `PATCH /offices/:id` | Es una ventanilla (`isDesk`): se cambia por `/desks/:id` | 400 |
| `POST` y `PATCH /offices` | Ponerlo en el servicio Admisiones | 400 |
| `PATCH /services/:id` | Desactivarlo con turnos de hoy; el de Admisiones, con ventanillas activas | 400 |
| `PATCH /services/:id` | Pasarlo a "por médico" con turnos de hoy sin médico | 400 |
| `DELETE /services/:id` | Alguna vez tuvo turnos | 400 |
| `PATCH /professionals/:id` | Desactivarlo, o pasarlo a un servicio fuera de uso, con pacientes en la sala | 400 |
| `PATCH` y `DELETE /desks/:id` | Es la última ventanilla activa de la sala y hay personas esperando | 409 |
| `PATCH /users/:id` | Apagar, o cambiar de rol o de sala, a quien está atendiendo | 409 |
| Televisores, `officeIds` | Incluye una ventanilla | 400 |

Las citas programadas no impiden desactivar; solo las personas que ya llegaron hoy.
