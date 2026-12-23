# Prompt para el frontend — SPEC-45: nombre del negocio y turnos de hoy

> **Estado del backend:** verificada. El frontend ya la conectó (su SPEC-51); este
> archivo queda como contrato. El 3010 ya la tiene.

Rutas con `Authorization: Bearer <token>` y prefijo `/api`.

## 1. El nombre del negocio

`GET /brand` (personal), `GET /screens/brand` (televisor) y las respuestas de
`PUT` y `DELETE /brand/logo`:

```json
{ "name": "Clínica Norte", "configured": true, "logo": null }
```

En el canal en vivo, al cambiar el logo **o el nombre**. Siempre van los dos:

```json
{ "type": "brand.changed", "name": "Clínica Norte", "logo": null }
```

## 2. Los turnos de hoy

`GET /tickets/today`, sección `tickets`, sin parámetros. Por orden de llegada, sin
el documento del paciente:

```json
[{ "ticketId": "uuid", "status": "WAITING", "serviceId": "uuid",
   "professionalId": null, "officeId": null,
   "arrivedAt": "2026-12-22T15:13:00.000Z", "firstCalledAt": null,
   "patient": "Rosa Díaz" }]
```

`status`: `WAITING`, `CALLED`, `IN_SERVICE`, `ATTENDED`, `ABSENT`, `CANCELLED`.
Sin la sección `tickets`, 403. `GET /reports/tickets` no cambia: sigue pidiendo
`reports`.
