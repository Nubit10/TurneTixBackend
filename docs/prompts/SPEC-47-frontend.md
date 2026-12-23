# Prompt para el frontend — SPEC-47: del portero al consultorio

> **Estado del backend:** verificada, y el 3010 ya la tiene. El frontend ya la conectó
> (su SPEC-53); este archivo queda como contrato.

Rutas con `Authorization: Bearer <token>` y prefijo `/api`. Ninguna ruta nueva.

## Cuentas (`/users`)

- Portero, al crear o editar: `admissionRoomIds: string[]`, las admisiones a las que puede
  mandar. `[]` = todas. Sin el campo, no cambia.
- Admisionista, al crear o editar: `deskId`. Un id = siempre esa ventanilla (se ignora
  `roomId`). `null` = la elige al entrar; `roomId` limita a una admisión (`null` =
  cualquiera). Sin el campo, no cambia.
- `GET`: `admissionRooms: [{ id, name, floor }]` (vacía = todas) y
  `desk: { id, name, number } | null`.
- Si la ventanilla era de otra persona, pasa a esta. 409 si alguien está atendiendo; 400
  si la cuenta está apagada.

## Admisiones

- `POST /admissions/tickets`: con varias admisiones posibles y sin `roomId`, 400
  `Elige a qué admisión va.` En una que no es suya, 403.
- `PATCH /admissions/tickets/:id`: 403 al mover a una que no es suya.
- `GET /admissions/rooms`: solo las del portero. `suggested` es una ayuda, no una elección.
- `GET /admissions/options`: `desks[].openBy: { userId, name } | null`, otra persona con
  esa ventanilla abierta en los últimos 3 minutos. Es un aviso; lo que bloquea es `busyBy`.

La ventanilla no se asigna al registrar: hay una fila por admisión, en orden de llegada, y
la primera ventanilla que se libera llama al siguiente.
