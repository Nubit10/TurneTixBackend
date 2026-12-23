# SPEC-45 — Lo que al frontend le falta del backend

Estado: verificada
Versión: v2 (2026-12-22). Alcance: `brand`, `businesses`, `tickets` y el evento
`brand.changed`. Origen: `docs/backend/prompt-lo-que-falta.md` del frontend (su
SPEC-49, D-2). Aprobación: el dueño, por escrito, el 2026-12-22
("corrige esto: el backend envía también el nombre y el televisor muestra ese…
junto con abrir «Turnos en curso» sin el permiso de Reportes").

## Problema

Al comparar los dos repos (2026-12-22) el frontend no llama ninguna ruta que aquí
no exista, pero dos cosas solo se arreglan con un cambio del backend:

1. **El televisor de cualquier negocio dice «ESE Hospital San Rafael de Chinu».**
   Ninguna respuesta que ve un televisor trae el nombre del negocio, así que el
   frontend lo tiene escrito a mano.
2. **«Turnos en curso» no abre sin el permiso de Reportes.** Es de la sección
   `tickets`, pero lee `GET /reports/tickets`, que pide `reports`.

## Decisiones

**D1 (resuelta, el dueño, 2026-12-22): se hacen 1 y 2.** Son lecturas, sin
columnas nuevas ni migración.

**D2 y D3 (resueltas, el dueño, 2026-12-22): no se hacen.** Unificar consultorios
y la red del hospital eran del sistema viejo, que ya no se usa.

## Contrato de API

| Verbo | Ruta | Quién | Cambio |
| --- | --- | --- | --- |
| GET | `/brand` | personal con sesión | agrega `name: string` |
| GET | `/screens/brand` | televisor vinculado | agrega `name: string` |
| GET | `/tickets/today` | sección `tickets` | **nueva** |

- Las respuestas de `PUT` y `DELETE /brand/logo` también traen `name`: es el
  mismo estado.
- Evento `brand.changed`: agrega `name`, y también sale cuando el super
  administrador cambia el nombre con `PATCH /businesses/:id`.
- `GET /tickets/today` no recibe parámetros. Responde los turnos de hoy por orden
  de llegada:

```json
[{ "ticketId": "uuid", "status": "WAITING", "serviceId": "uuid",
   "professionalId": "uuid | null", "officeId": "uuid | null",
   "arrivedAt": "ISO", "firstCalledAt": "ISO | null", "patient": "Ana Pérez" }]
```

## Reglas de negocio

1. El negocio sale siempre del token (del personal o del televisor).
2. `name` es `businesses.name` tal cual.
3. `brand.changed` por cambio de nombre solo sale si el nombre cambió de verdad,
   y solo a los canales de ese negocio.
4. "Hoy" es el día de Bogotá, como en el resto de los turnos.
5. `GET /tickets/today` no trae el documento del paciente: la pantalla no lo usa.
   Tampoco se anota como consulta de historial (`HISTORICO_CONSULTADO`).
6. `GET /reports/tickets` no cambia y sigue pidiendo `reports`.

## Fuera de alcance

- Unificar consultorios y red del hospital: descartadas (D2, D3).

## Para el frontend

- Pintar `name` en el televisor en lugar del nombre escrito a mano, y cambiarlo
  con `brand.changed`.
- «Turnos en curso» lee `GET /tickets/today`; sale el aviso «Falta el permiso de
  Reportes».
- Agregar la ruta a `tests/datos/rutas-del-backend.json`.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/brand/brand.service.ts` | `name` en el estado y en el aviso |
| `src/realtime/interfaces/realtime-event.ts` | `name` en `brand.changed` |
| `src/businesses/businesses.service.ts` | avisar al cambiar el nombre |
| `src/tickets/tickets.controller.ts` y su service | `GET /tickets/today` |

## Criterios de aceptación

1. Dos negocios con nombre distinto: el televisor de cada uno recibe el suyo.
2. Al cambiar el nombre, el televisor abierto lo recibe en vivo; el de otro
   negocio, no. Guardar el mismo nombre no avisa.
3. Una cuenta con `tickets` y sin `reports` lee `GET /tickets/today` (200) y sigue
   recibiendo 403 en `GET /reports/tickets`; una sin `tickets`, 403.
4. La respuesta trae solo turnos de hoy y de ese negocio, sin el documento.
5. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] El dueño decide D2 y D3: no se hacen
- [x] El dueño decide D1: se hacen los dos
- [x] Nombre del negocio en la marca y en el evento
- [x] `GET /tickets/today`
- [x] Verificación en vivo
- [x] Frontend conectado (su SPEC-51); contrato en `docs/prompts/SPEC-45-frontend.md`

## Resultado

32/32 comprobaciones en vivo (2026-12-22) a través del frontend compilado, contra
una copia de la base con la fase 2 y SPEC-44 (ya borrada), + 447 unitarias; build y
lint limpios. Dos negocios con su televisor: cada uno recibe su nombre; al renombrar,
el televisor y el panel lo reciben una sola vez y el otro negocio nada; repetir el
nombre o cambiar la zona horaria no avisa. Una cuenta con `tickets` y sin `reports`
lee los turnos de hoy (los mismos que el reporte) y sigue en 403 en Reportes. Visto
en el navegador. Sin probar: un televisor físico. En el 3010 desde
el mismo día.
