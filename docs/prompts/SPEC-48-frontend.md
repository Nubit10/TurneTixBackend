# Prompt para el frontend — SPEC-48: la llegada de una cita desde Admisiones

> **Estado del backend:** verificada, y el 3010 ya la tiene. El frontend ya la conectó
> (su SPEC-54); este archivo queda como contrato.

Rutas con `Authorization: Bearer <token>` y prefijo `/api`. Ninguna ruta nueva ni campo
que se quite.

## Enviar al médico a alguien que tiene cita con él

`POST /admissions/tickets/:id/refer` y `POST /admissions/direct` responden 409 si esa
persona tiene cita hoy con ese médico:

```json
{
  "code": "has_appointment",
  "message": "…",
  "appointment": { "id": "…", "time": "10:30", "professionalName": "Dra. Ana Ruiz" }
}
```

Se le ofrecen dos salidas, repitiendo la misma petición:

- **Registrar su llegada:** `withAppointment: true`. Cierra la admisión y pasa a la fila
  del médico con la hora de su cita.
- **Enviar sin cita:** `confirmDuplicate: true`, como antes. La cita queda pendiente.

409 otra vez si la cita ya no está pendiente (la movieron, la cancelaron o ya la
registraron): no se envió nada; se muestra el mensaje.

## Agendar

`GET /appointments/target-professionals`: cada médico trae `bookable`, las jornadas en que
se le puede dar una cita (`MORNING`, `AFTERNOON`). Salen también los que no tienen citas.

## Buscar por documento

`POST /appointments/search`: cada cita trae `professionalName`, `serviceName` y, en las de
hoy (`today`), `office`. Con dos citas el mismo día, es lo que las distingue.
