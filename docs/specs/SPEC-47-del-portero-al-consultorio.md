# SPEC-47 — Del portero al consultorio: a qué admisión va y en qué ventanilla atiende cada una

Estado: verificada (2026-12-22, v1). Pedida por el dueño por escrito ese día, con D1
decidida por él.

## Problema

El recorrido existe (SPEC-36, 41 y 44): portero → admisión → ventanilla → consultorio →
televisor. Faltaban tres cosas:

1. El portero no tenía que **elegir la admisión**: si no tocaba nada, el sistema mandaba
   a la persona a la menos llena, aunque fuera la de otro piso. Tampoco se podía decir a
   qué admisiones puede mandar cada portero.
2. Al **crear una admisionista** no se le podía dar su ventanilla: había que ir después
   a Admisiones.
3. Dos admisionistas sin ventanilla fija podían **abrir la misma** sin enterarse: solo
   salía ocupada con una persona llamada.

## Decisiones

- **D1 (del dueño, 2026-12-22):** con varias ventanillas, una sola fila por admisión, en
  orden de llegada. La ventanilla se asigna al llamar: la primera que se libere llama al
  que sigue. No se asigna al registrar.

## Reglas

1. **Admisiones del portero.** Cada portero tiene la lista de admisiones a las que puede
   mandar; vacía = todas. Se cumple al listar, al registrar y al mover a alguien (403).
2. **Elegir es obligatorio.** Con más de una admisión posible, `POST /admissions/tickets`
   sin `roomId` da 400 `Elige a qué admisión va.` Con una sola, o si la cuenta tiene su
   sala fija, va a esa. **Reemplaza la regla 8 de SPEC-41** (la menos llena sola).
   `suggested` queda como ayuda: la de menos espera entre las suyas.
3. **Ventanilla desde la cuenta.** Al crear o editar una admisionista, `deskId`: una
   ventanilla (siempre la misma) o `null` (la elige al entrar). Mismas reglas de SPEC-44:
   una por persona, 409 si alguien está atendiendo, y su sala pasa a ser la de la
   ventanilla. Con `null`, `roomId` limita entre cuáles elige (`null` = cualquiera). Sin
   `deskId` no cambia nada. A una cuenta apagada no se le da ventanilla (400).
4. **Quién tiene abierta cada ventanilla.** `GET /admissions/options` trae `openBy`: otra
   persona con esa pantalla abierta en los últimos 3 minutos. Es un aviso, no un bloqueo:
   en el cambio de turno la siguiente la puede tomar. El bloqueo sigue siendo `busyBy`.

## Contrato

| Ruta | Cambio |
| --- | --- |
| `POST/PATCH /users` | `admissionRoomIds: uuid[]` (portero; con otro rol se ignora). `deskId: uuid \| null` (admisionista; con otro rol se ignora) |
| `GET /users`, `/users/:id` | `admissionRooms: { id, name, floor }[]` (vacía = todas) y `desk: { id, name, number } \| null` |
| `POST /admissions/tickets` | 400 sin `roomId` si hay varias; 403 en una que no es suya |
| `PATCH /admissions/tickets/:id` | 403 al mover a una que no es suya |
| `GET /admissions/rooms` | Solo las del portero |
| `GET /admissions/options` | `desks[].openBy: { userId, name } \| null` |

Tabla nueva `user_admission_rooms` (`userId`, `roomId`), en dev con `synchronize`; fuera
de dev, `scripts/sql/spec47-admisiones-del-portero.sql` antes de arrancar. Un portero con
`roomId` de antes, sin lista, queda con esa sola admisión: no hay que migrar datos.

## Sin cambios

- «Entregar turno» (fichos): sin pantalla desde SPEC-50 del frontend. `POST
  /walk-in-tickets` queda solo para las integraciones.
- Enviar al consultorio, el turno del médico y el televisor (SPEC-41): se verifican de
  punta a punta.
- Borrar la única admisión de la lista de un portero lo deja con todas.

## Criterios de aceptación

1. Recorrido completo en vivo con dos pisos, dos ventanillas y televisores reales por SSE.
2. Cada regla, con su rechazo. Dos ventanillas que llaman a la vez no toman a la misma
   persona.
3. build, lint y pruebas limpios.

## Progreso

- [x] Admisiones del portero y elección obligatoria
- [x] Ventanilla desde la cuenta
- [x] Ventanilla abierta por otra
- [x] Verificación en vivo contra una copia de la base
- [x] 3010 con el código nuevo

## Resultado

2026-12-22: 52/52 en vivo contra una copia de la base (ya borrada), con dos televisores
por SSE, y 453 unitarias. Dos ventanillas que llaman a la vez no toman a la misma persona.
El recorrido también se hizo en el navegador: portero, ventanilla, consultorio, médica y
cartelera. El 3010 y la base local ya la tienen (copia en `respaldos/antes-de-spec47.dump`).

De paso: `handleDBErrors` convertía en 500 los rechazos lanzados dentro de una
transacción; ahora los deja pasar. Los mensajes dicen «admisión», no «módulo» ni «sala».

Sin probar: un televisor físico y la voz oída.
