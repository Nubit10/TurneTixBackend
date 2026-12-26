# SPEC-63 — Funciones de las ventanillas y una fila por ventanilla

Estado: implementada (2026-12-25, v1; pedido directo y detallado del dueño ese día: «cada ventanilla tiene una
funcionalidad distinta […] El administrador va a poder crear esas funciones […] cuando el portero vaya a
redireccionar, debe también seleccionar a qué ventanilla va a ir esa persona, y esto también va a permitir que la
pantalla lo llame a esa sola ventanilla»). Alcance: `src/admissions`, `src/rooms`, `src/board`, `src/tickets`,
`src/offices`. Cambia la regla «una fila por sala» de las SPEC-36 y 47. Frontend: su SPEC-75.

## Problema

En una sala hay varias ventanillas y cada una hace algo distinto: reclamar resultados, admisionar, agendar citas.
Hoy la persona queda en la fila de la sala y la llama la primera ventanilla que se libere, aunque no haga lo que
esa persona necesita.

## Solución

```
Portero elige: piso → sala → ventanilla (con lo que hace)
        └─ la persona queda en la fila de ESA ventanilla → solo ella la llama → el televisor dice esa ventanilla
```

Las funciones son un catálogo del negocio. Cada ventanilla puede tener una, varias o ninguna.

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `desk_functions` | `id`, `businessId`, `name`, `nameKey`, `createdAt`, `updatedAt` | | Única por `businessId, nameKey`; hasta 40 caracteres |
| `office_functions` | `officeId, functionId` | clave | Qué hace cada ventanilla. Se borra con cualquiera de las dos |
| `tickets` | `deskId` | `uuid null` | La ventanilla a la que va la persona. `null` = cualquiera de su sala |

`tickets.officeId` sigue siendo desde dónde la llamaron.

### Contrato de API

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| GET | `/desk-functions` | Nueva (sección `screens`): `[{ id, name, desks }]`, `desks` = cuántas ventanillas la tienen |
| POST | `/desk-functions` | Nueva: `{ name }` → la función. Repetida, 400 |
| PATCH / DELETE | `/desk-functions/:id` | Nuevas. Borrarla la quita de sus ventanillas |
| POST / PATCH | `/rooms/:id/desks`, `/desks/:id` | `functionIds?: uuid[]` reemplaza las que tenía; `[]` = ninguna |
| GET | `/rooms` | `desks[]` suma `functions: [{ id, name }]` y `waiting` (las personas de esa ventanilla) |
| GET | `/admissions/rooms` | Suma `desks[]`: `{ id, name, number, functions, waiting, inUse, assignedTo }`, solo las activas |
| GET | `/admissions/options` | `desks[]` suma `functions` y `waiting` |
| POST | `/admissions/tickets` | `deskId?`. Con él no hace falta `roomId` |
| PATCH | `/admissions/tickets/:id` | `deskId?` |
| GET | `/admissions/desk` | `waiting` es la fila de esa ventanilla; `desk.functions` |
| todas las que dan una persona | | `assignedDesk: { id, name, number } \| null`: a dónde va |

### Reglas de negocio

1. Quien registra elige la ventanilla. Sin `deskId`: si la sala (la dicha, la fija de la cuenta o la única) tiene
   una sola ventanilla activa, va a esa; si tiene varias, 400 «Elige a qué ventanilla va.».
2. Una ventanilla llama solo a su fila: las personas que van a ella y las de su sala que no tienen ventanilla
   (`deskId` nulo), por orden de llegada. Llamar a alguien de otra ventanilla responde 400.
3. El puesto en la fila (`position`, `ahead`) se cuenta entre quienes llamaría esa misma ventanilla.
4. Cambiar de ventanilla conserva la hora de llegada. Cambiar solo de sala sigue la regla 1.
5. Al mover, desactivar o borrar una ventanilla con personas esperando, quedan en la sala sin ventanilla y las
   llama cualquiera de las otras. Si era la última activa de la sala, sigue el 409 de la SPEC-46.
6. Una función nunca bloquea: se renombra, se quita o se borra cuando se quiera.
7. **El televisor.** La casilla de una ventanilla con una sola función dice esa función en lugar de «Admisiones»
   (`serviceName`); con varias, solo el nombre de la ventanilla (`serviceName` vacío). La voz, con la frase de
   fábrica («admisiones, ventanilla N»), dice «ventanilla N» si la ventanilla tiene funciones; una frase escrita
   por el negocio se respeta.
8. El audio se prepara solo con la ventanilla a la que va cada persona.
9. Un id de función o de ventanilla de otro negocio responde 404.

### Datos que ya había

`scripts/sql/spec63-funciones-de-ventanillas.sql` solo agrega. Quien ya esperaba queda sin ventanilla y lo llama
cualquiera de su sala, como antes.

## Fuera de alcance

Elegir la ventanilla sola según la función. Funciones en consultorios, en Reportes y en Estadísticas.

## Progreso

- [x] SQL y entidades
- [x] Catálogo de funciones y funciones de cada ventanilla
- [x] Registrar, editar, fila y llamado por ventanilla
- [x] Televisor y voz
- [x] Unitarias, compilación y lint
- [x] La API en una copia de la base
- [x] Base local (con copia previa) y 3010
