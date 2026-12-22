# Prompt para el frontend — SPEC-43: nombre del consultorio en la pantalla

> **Estado del backend:** SPEC-43 está **implementada y verificada**. Se prueba
> por el túnel (`docs/NGROK.md`; cabecera `ngrok-skip-browser-warning: 1`).
> Spec: `docs/specs/SPEC-43-nombre-del-consultorio-en-la-pantalla.md`.
>
> Copia todo lo que sigue y entrégaselo al Claude del frontend.

---

Un consultorio se muestra al paciente con su **número** o con un **nombre**. El
campo nuevo es `screenName`. Con `null`, todo sigue como hoy: nada se rompe si
no cambias nada.

Rutas con `Authorization: Bearer <token>` y prefijo `/api`.

## 1. Qué cambió, ruta por ruta

### `GET /offices` y `GET /offices/:id`

Traen `screenName: string | null`. **Ojo:** `label` y `effectiveNumber` son lo que
ve el **paciente**. Con `screenName`, `label` es ese nombre y `effectiveNumber`
es `null`. En las pantallas del personal usa `name`.

### `PATCH /offices/:id`

Agrega el campo **«Nombre en la pantalla»** a la ventana del consultorio.

```json
// Petición
{ "screenName": "Obstetricia" }

// 200
{
  "id": "uuid", "name": "CONS 05 - OBSTETRICIA", "screenName": "Obstetricia",
  "number": null, "effectiveNumber": null, "label": "Obstetricia",
  "serviceId": "uuid", "roomId": "uuid", "isActive": true,
  "createdAt": "…", "updatedAt": "…"
}
```

- Si no lo mandas, no se toca. `null` o `""` lo quita.
- `number` se conserva guardado. Al quitar `screenName`, vuelve a salir.
- No lo muestres en las ventanillas de admisión: responde 400.

### `POST /offices`

Acepta también `number`, `roomId` y `screenName`, todos opcionales. **Quita el
segundo `PATCH`**: si algo es inválido, no se crea nada.

```json
// Petición
{ "name": "CONS 12", "serviceId": "uuid", "number": 21, "roomId": "uuid", "screenName": "Rayos X" }

// 201
{
  "id": "uuid", "name": "CONS 12", "screenName": "Rayos X", "number": 21,
  "effectiveNumber": null, "label": "Rayos X", "serviceId": "uuid",
  "roomId": "uuid", "isActive": true, "createdAt": "…", "updatedAt": "…"
}
```

### Qué ve y oye el paciente

El orden es: `screenName` → `number` → el número del nombre → el nombre completo.
Úsalo en la vista previa.

| Lugar | Con `screenName` |
| --- | --- |
| `GET /tickets/board`, `GET /screens/board` | `officeName` y `place` = `screenName`; `officeNumber: null` |
| `receipt` y `GET /tickets/:id/receipt` | `office` = `screenName`; `officeNumber: null` |
| Voz (`voice.text`, `previews.byOffice`, Escuchar) | Dice el `screenName`, sin «número» |

```json
// Casilla de la cartelera (solo lo que cambia)
{ "officeName": "Obstetricia", "place": "Obstetricia", "officeNumber": null }

// Comprobante (solo lo que cambia)
{ "office": "Obstetricia", "officeNumber": null }
```

- El televisor pinta `officeName` cuando `officeNumber` es `null`, como ya hace.
- En la voz, `officeSaidAs` de ese consultorio sigue mandando sobre `screenName`.
- La frase propia de un servicio («odontología, consultorio número {number}») no
  se usa en un consultorio con `screenName`: se dice solo el nombre.
- El panel, las citas, la vista del médico, el historial, los reportes y las
  estadísticas siguen con `name`.

## 2. Errores nuevos

`message` llega como lista (`string[]`) en los errores de validación del campo, y
como texto en los demás. Igual que hoy.

| HTTP | Cuándo | `message` |
| --- | --- | --- |
| 400 | Más de 40 caracteres | `["El nombre en la pantalla no puede superar 40 caracteres."]` |
| 400 | Sin ninguna letra | `["El nombre en la pantalla debe tener al menos una letra."]` |
| 400 | `screenName` en una ventanilla de admisión | "Es una ventanilla de admisión: el paciente la ve por su nombre. Cámbialo en Salas, en "Ventanillas"." |
| 400 | Sala en un consultorio del servicio Admisiones | "Las ventanillas de admisión se agregan en Salas, en "Ventanillas"." |
| 404 | `POST` con una sala que no existe o es de otro negocio | "La sala indicada no existe." |
| 404 | Consultorio de otro negocio | "El consultorio indicado no existe." |

Los de `number` y `roomId` en `POST` son los mismos del `PATCH`.

## 3. Canal en vivo

- **`board.changed`** llega ahora al personal y a los televisores al cambiar
  `screenName`, `number`, `name`, `serviceId` o `isActive`. Vuelve a pedir la
  cartelera, como con cualquier otro `board.changed`.
- `settings.changed` ya llegaba a los dos con cualquier cambio, y sigue igual.
- `screen.changed` llega también al **crear** un consultorio con sala.
- `ticket.called`: su `slot` trae `officeName`, `place` y `officeNumber` ya resueltos.

## 4. Cómo se reconoce el consultorio al cargar la agenda

**XML y Excel**, en este orden:

1. Por un alias guardado (otra forma de escribirlo ya reconocida).
2. Por su **clave del reporte**: el nombre original, que se guarda al crearlo.
   Por eso **cambiarle el nombre a uno que vino de la agenda no lo duplica.**
3. Por el **mismo nombre, si se creó a mano** (sin mirar tildes, mayúsculas ni
   espacios), aunque su número o su servicio sean otros.
4. Por el **mismo servicio y el mismo número**: `number` o, si no hay, el del nombre.
5. Si nada coincide, se crea uno nuevo.

**Conector:** no trae consultorios; no crea ni cambia ninguno.
**Integraciones:** por la clave que manda el otro sistema (`:key`) o su alias.

`screenName` nunca participa y ninguna carga lo borra.

**Uno creado a mano solo se duplica** si no coincide ni el nombre ni el número: por
ejemplo, se creó «Obstetricia» y la agenda dice «CONS 05 - OBSTETRICIA». Al crearlo
a mano, recomienda escribir en **Nombre** lo mismo que dice la agenda, y lo que ve el
paciente en «Nombre en la pantalla». Una vez reconocido, se le puede cambiar el nombre.

## 5. Cómo probarlo

1. Abre "CONS 05 - …" y escribe «Obstetricia» en «Nombre en la pantalla». El
   televisor cambia solo, sin recargar.
2. Llama a un paciente: la pantalla y la voz dicen «Obstetricia», sin el 5.
3. Mira el comprobante: dice «Obstetricia». La vista del médico, el historial y
   los reportes siguen con el nombre original.
4. Ponle el número 7: sigue saliendo «Obstetricia». Borra el nombre: sale el 7.
5. Carga otra vez la agenda: no aparece otro consultorio y conserva su nombre.
6. Escribe 41 caracteres, y luego «123»: se ve el error.
7. Crea un consultorio con número, sala y nombre: una sola petición lo guarda todo.
8. En Ajustes → Voz, escribe cómo se dice ese consultorio: la voz dice eso.

## 6. Lo que se decidió distinto al documento, y por qué

1. **Dos consultorios pueden tener el mismo `screenName`.** El documento no lo
   prohíbe. Conviene avisar en la ventana, porque el paciente no sabría a cuál ir.
2. **Las casillas no cambian de orden:** se ordenan por `name`, así poner un
   nombre no mueve el consultorio de sitio en el televisor.
3. **`place` también cambia.** Es el campo de SPEC-39 con el lugar; el documento
   no lo nombra, pero diría algo distinto a `officeName`.
4. **"Probar en los TV" no cambia:** usa un consultorio de ejemplo, no uno real.
   La vista previa y «Escuchar» sí usan el `screenName`.
5. **Admisiones con sala responde 400 también al crear**, y en un `PATCH` que solo
   trae `roomId`: antes ese caso creaba una ventanilla por la puerta equivocada.
6. **Los espacios repetidos** dentro de `screenName` se dejan en uno.
