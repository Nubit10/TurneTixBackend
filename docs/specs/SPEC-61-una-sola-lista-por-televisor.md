# SPEC-61 — Una sola lista por televisor: consultorios y ventanillas

Estado: implementada (2026-12-25, v1; **la SPEC-62 reemplaza su modelo**: el televisor muestra salas de su piso; aprobada por el dueño ese día: «Una lista por televisor, con consultorios y
ventanillas; quito la de la sala», y «no hagas obligatorio lo de pedir el televisor al crear»). Alcance:
`src/screens`, `src/screen-filter`, `src/rooms`, `src/offices`, `src/admissions`, `src/appointment-imports`.
Cambia las SPEC-38 (D1, D3), 41 (regla 2), 46 (ventanillas en `officeIds`) y 57 (consultorios sin sala).
Frontend: su SPEC-73.

## Problema

Lo que muestra un televisor se decidía en dos sitios que se contradecían:

1. La lista de la sala (`offices.roomId`, `PUT /rooms/:id/offices`), que solo usaban los televisores con «Los
   de su sala».
2. La lista del propio televisor (`show = offices`), con consultorios de cualquier sala.

Las ventanillas no se elegían: salían en todos los televisores de su sala con `showAdmissions`. Al agregar un
consultorio a la sala, o al crear una ventanilla, no se sabía en qué televisor salía.

## Solución

Cada televisor tiene **una** lista, `screen_offices`, con lo que muestra: consultorios y ventanillas, marcados
uno por uno. No hay otra.

### Contrato de API

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| POST | `/rooms/:id/screens`, `/rooms/:id/screens/pair` | Solo `officeIds` (consultorios y ventanillas). Ya no reciben `show` ni `showAdmissions` |
| PATCH | `/screens/:id` | Igual: `officeIds` reemplaza la lista completa |
| PUT | `/rooms/:id/offices` | **Se quita** |
| GET | `/rooms` | `rooms[].offices` se quita. `screens[]` pierde `show` y `showAdmissions`; `officeIds` es todo lo que muestra |
| GET | `/screens/uncovered-offices` | También las ventanillas (`isDesk`) y `roomName` de la ventanilla |
| POST | `/offices` | `screenIds` opcional: en qué televisores sale. Ya no recibe `roomId` |
| PATCH | `/offices/:id` | Ya no recibe `roomId` |
| POST | `/rooms/:id/desks` | `screenIds` opcional |

### Reglas de negocio

1. Un televisor muestra los consultorios y las ventanillas de su lista, de cualquier sala. Nada más.
2. La lista se cambia cuando se quiera y puede quedar vacía: un negocio nuevo vincula su televisor antes de
   crear consultorios. El panel avisa que así no muestra ningún llamado.
3. Un `officeId` o `screenId` de otro negocio responde 400 (`officeIds`) o 404 (`screenIds`), sin guardar nada.
4. **Elegir el televisor al crear es opcional.** Sin `screenIds`: con un solo televisor de turnos en el
   negocio, sale en ese; con varios o ninguno, queda sin televisor y el aviso lo dice. `screenIds: []` es
   «en ninguno».
5. `screenIds` en `/offices` pide además la sección `screens`: cambia lo que muestra un televisor.
6. Los consultorios que crea la carga de la agenda siguen la regla 4 (antes, la sala única de la SPEC-57).
7. La ventanilla conserva su sala: de ella dependen la fila de espera y quién la atiende. Cambiarla de sala no
   cambia en qué televisores sale. Un consultorio ya no tiene sala.
8. Borrar un consultorio, una ventanilla o un televisor borra sus filas de la lista.
9. Sin ninguna lista leída y con la base fallando, el televisor no filtra: mejor mostrar de más que callar un
   llamado.

### Datos que ya había

`scripts/sql/spec61-una-lista-por-televisor.sql`, **antes** de arrancar la versión nueva (con `synchronize`,
al revés se pierden). Cada televisor queda mostrando lo mismo que mostraba:

- «Los de su sala» pasa a la lista de los consultorios de esa sala; «Todos», a todos los del negocio.
- Con ventanillas encendidas, se agregan las de su sala.
- Se quitan `screens.show`, `screens.showAdmissions` y su tipo, y la sala de los consultorios.

«Todos» incluía los consultorios futuros; ahora los nuevos se marcan (regla 4 y aviso).

## Fuera de alcance

La columna Servicio (`presentation`), el diseño y los aparatos del televisor.

## Progreso

- [x] SQL y entidades
- [x] Filtro, televisores, salas, consultorios, ventanillas y carga de la agenda
- [x] Unitarias, compilación y lint
- [x] Copia de la base: antes y después de la migración (sin diferencias), y la API (25 comprobaciones)
- [x] Base local (copia previa en `Turnetix/respaldos/antes-de-spec61-2026-12-25.dump`) y 3010
