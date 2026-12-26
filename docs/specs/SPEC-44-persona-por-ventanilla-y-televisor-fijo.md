# SPEC-44 — Persona por ventanilla, y el televisor no cambia de tipo

Estado: verificada
Versión: v2 (2026-12-25)
Aprobación: el dueño lo pidió por escrito el 2026-12-22: "que cree un módulo de
admisiones (…) donde se creen los módulos de admisiones, las ventanillas que
tendrá, el usuario que atenderá cada ventanilla"; "si al crear el tv le pone que
no va a tener sea consultorios o admisiones, que realmente después no lo deje
agregar".

> v2 (2026-12-25, pedido del dueño: "no tiene sentido que bloquees o que amarres
> esas configuraciones, siempre se va a poder editar"): **se quita la regla 9**. Lo
> que muestra un televisor se cambia cuando se quiera con `PATCH /screens/:id`; solo
> sigue sin poder quedar sin consultorios ni ventanillas (SPEC-41, regla 2). El
> criterio 5 ya no aplica. Lo de la persona por ventanilla sigue igual.

## Qué cambia

- Una ventanilla de admisiones puede tener **una admisionista asignada**
  (`offices.assignedUserId`). Hoy la cuenta solo tiene sala.
- Un televisor guardado **sin consultorios** o **sin admisiones** no los puede
  volver a tener. Hoy `PATCH /screens/:id` los enciende.

Un "módulo de admisiones" sigue siendo una sala con ventanillas (SPEC-41).

## Contrato

- `POST /rooms/:id/desks` acepta `userId?: uuid | null`.
- `PATCH /desks/:id` acepta `userId?: uuid | null` (`null` la deja sin persona;
  sin el campo, no se toca).
- En `GET /rooms` y las respuestas `{ room }`, cada `desks[]` trae
  `assignedTo: { userId, name } | null`.
- `GET /admissions/options`: cada ventanilla trae `assignedTo` y `assigned`
  (es la de esta cuenta).
- `GET /admissions/desk`: `desk.assigned`.

## Reglas

1. Solo una admisionista **activa de este negocio**; si no, 400.
2. Una persona atiende **una** ventanilla: asignarla a otra la saca de la que tenía.
3. Asignar pone a la cuenta en la sala de la ventanilla (`users.roomId`); quitar la
   asignación la deja sin sala. Mover la ventanilla de sala mueve a su persona.
4. Con otra persona atendiendo hoy en esa ventanilla, o si la elegida está
   atendiendo en la suya, 409.
5. Desactivar o borrar la ventanilla quita la asignación. Asignar una desactivada, 400.
6. Desactivar la cuenta, cambiarle el rol o cambiarle la sala desde Usuarios
   también la quita.
7. Quien tiene ventanilla **solo usa la suya**: `options` trae solo esa y otra da
   403. Quien no tiene, no ve ni puede usar las que son de alguien (403). El
   administrador puede usar cualquiera.
8. Sin ninguna asignación, todo sigue como antes.
9. (Quitada en la v2.) Televisor: pasar `show` de `none` a otro valor, o
   `showAdmissions` de `false` a `true`, daba 400.

## Criterios de aceptación

1. Crear con `userId` y verlo en `GET /rooms`; cambiar y quitar.
2. Un portero, un administrador, una cuenta apagada u otra de otro negocio → 400.
3. Asignar a la misma persona en otra ventanilla la quita de la primera.
4. Las reglas 4 a 7 se cumplen contra la API.
5. El televisor sin admisiones o sin consultorios responde 400 al agregarlos.
6. `build`, `lint` y `test` sin errores.

## Progreso

- [x] Columna, SQL y reglas de asignación
- [x] `options`, `desk` y uso de la ventanilla
- [x] Usuarios quita la asignación
- [x] Televisor que no cambia de tipo
- [x] Verificación en vivo
- [x] Prompt del frontend
- [x] v2: el televisor cambia de tipo cuando se quiera

## Para el frontend

Prompt: `docs/prompts/SPEC-44-frontend.md`.

## Resultado (2026-12-22)

- 41/41 comprobaciones en vivo contra una copia de la base (ya borrada), 445
  unitarias, `build` y `lint` sin errores.
- Probada también desde el frontend en el navegador (su SPEC-50).
- La API del 3010 **no la tiene todavía**: sale junto con la fase 2 de SPEC-42.
  Fuera de dev, antes de desplegar, `scripts/sql/spec44-persona-por-ventanilla.sql`.
