# Prompt para el frontend — SPEC-44: persona por ventanilla y televisor que no cambia de tipo

> **Estado del backend:** SPEC-44 está **verificada**, pero la API del túnel aún
> no la tiene: sale cuando el 3010 pase a la fase 2 de SPEC-42.
> El frontend ya la conectó (su SPEC-50). Este archivo queda como contrato.

---

Rutas con `Authorization: Bearer <token>` y prefijo `/api`.

## 1. Ventanillas con persona

Un "módulo de admisiones" es una sala con ventanillas. Cada ventanilla puede
tener **una** admisionista.

```json
// POST /rooms/:id/desks
{ "number": 1, "name": "Ventanilla 1", "userId": "uuid" }

// PATCH /desks/:id   (null la deja sin persona; sin el campo, no se toca)
{ "userId": null }

// En GET /rooms y en las respuestas { room }, cada desks[] trae:
"assignedTo": { "userId": "uuid", "name": "Ana Gómez" }   // o null
```

- Una persona atiende una sola ventanilla: asignarla a otra la saca de la que tenía.
- Asignar pone a la cuenta en la sala de la ventanilla (`users.roomId`).
- Desactivar la cuenta, cambiarle el rol o cambiarle la sala quita la asignación.
  Al editar una admisionista con ventanilla, **no mandes `roomId`**.
- El número de una ventanilla activa no se repite en todo el negocio.

| Código | Cuándo |
| --- | --- |
| 400 | La persona no es una admisionista activa de este negocio, o la ventanilla está desactivada |
| 409 | Hay alguien siendo atendido en esa ventanilla, o la persona está atendiendo en la suya |

## 2. La pantalla de la admisionista

- `GET /admissions/options`: cada ventanilla trae `assignedTo` y `assigned` (es la
  suya). Quien tiene ventanilla solo recibe la suya; quien no, solo las libres.
- `GET /admissions/desk`: trae `desk.assigned`.
- Usar la ventanilla de otra persona responde 403. El administrador puede usar
  cualquiera.

## 3. Televisor

`PATCH /screens/:id` responde 400 si agrega consultorios (`show` de `none` a otro
valor) o admisiones (`showAdmissions` de `false` a `true`) a un televisor que no
los tiene. Quitar sí se puede, dejando al menos uno. Lo que se quita ya no vuelve:
hay que vincular un televisor nuevo.

## Prueba final

1. Crear dos ventanillas con dos admisionistas y verlas en `GET /rooms`.
2. Entrar con una: llega directo a su ventanilla.
3. Vincular un televisor solo de admisiones: agregarle consultorios da 400.
