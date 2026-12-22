# SPEC-43 — Nombre del consultorio en la pantalla

Estado: verificada (2026-12-21, v2; el dueño entregó el alcance por escrito).
Cambia SPEC-04 (consultorios), 19 (cartelera), 13 (comprobante) y 22 (voz).

> **v2 (2026-12-21, aprobada por el dueño):** la carga reconoce también por su
> nombre un consultorio creado a mano (regla 7). En v1 creaba "CONS 09 (importado)".

## Problema

El paciente ve y oye el número del consultorio. En «CONS 05 - OBSTETRICIA»
siempre sale el 5, aunque `number` sea `null`: no hay forma de mostrar
«Obstetricia». Y crear un consultorio con número o sala pide dos peticiones.

## Decisión del dueño (2026-12-21)

Un consultorio se muestra con su número o con un nombre. El número es opcional.

## Alcance

- `screenName` en los consultorios: lo que ve y oye el paciente.
- `POST /offices` acepta `number`, `roomId` y `screenName`.
- Aviso en vivo a los televisores al cambiar cómo se ve un consultorio.

**Fuera:** las ventanillas de admisión (ya tienen nombre propio), y el panel, las
citas, la vista del médico, el historial, los reportes, las estadísticas y las
integraciones, que siguen con `name`.

## Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Office` (`offices`) | `screenName` | text, null | `null` = todo como antes |

SQL fuera de dev: `scripts/sql/spec43-nombre-en-pantalla.sql`.

## Reglas

1. **Qué manda** en lo que ve u oye el paciente: `screenName` (y entonces no hay
   número) → `number` escrito a mano → el número del nombre → el nombre completo.
2. En `/offices`, con `screenName`: `effectiveNumber: null` y `label` =
   `screenName`. `number` se conserva guardado y vuelve al quitarlo.
3. `screenName`: sin espacios sobrantes, hasta 40 caracteres, al menos una letra.
   `null` o vacío lo quita; si no viene en el `PATCH`, no se toca.
4. En una ventanilla de admisión, 400 (como `roomId`).
5. Se aplica en la cartelera (panel y televisor), `ticket.called`, el comprobante
   y la voz (llamado, vista previa, escuchar y audio).
6. **Voz:** `officeSaidAs` manda; después `screenName`, sin la frase del servicio
   ni "número"; después, lo de siempre.
7. **La carga no lo toca.** El consultorio se reconoce, en orden, por su alias,
   su clave del reporte (`externalKey`), el **mismo nombre si se creó a mano**
   (sin mirar tildes, mayúsculas ni espacios, y aunque su número o su servicio
   sean otros) o el mismo servicio y número (`number` o el del nombre). Uno
   reconocido por el nombre guarda su alias: se le puede cambiar el nombre
   después. Uno a mano **desactivado** no le gana a otro activo con el mismo
   número. No cuentan las ventanillas de admisión. `screenName` no participa.
8. **Orden de la cartelera:** el de siempre, por `name`: poner un nombre en
   pantalla no mueve la casilla de sitio.
9. `POST /offices` valida todo antes de guardar: si algo falla no se crea nada.
   Una sala con el servicio de admisiones, 400: las ventanillas se crean en Salas.
   Se cierra también en `PATCH` cuando solo viene `roomId`.
10. Al cambiar `screenName`, `number`, `name`, `serviceId` o `isActive`:
    `board.changed` a todo el negocio, además del `settings.changed` de siempre.
11. Dos consultorios pueden tener el mismo `screenName`: el documento no lo
    prohíbe. Queda avisado al dueño.

## Criterios de aceptación

1. Sin `screenName`, la cartelera, la voz y el comprobante no cambian.
2. «CONS 05 - OBSTETRICIA» con `screenName: "Obstetricia"`: `officeName`
   "Obstetricia", `officeNumber: null`, y la voz sin el 5.
3. Con `screenName` y `number: 7` sale el nombre; al quitarlo, el 7.
4. Volver a cargar la agenda no crea otro consultorio ni borra `screenName`; lo
   mismo con `PUT /v1/integration/catalog/offices/:key`.
5. 41 caracteres o solo números → 400 en español.
6. `POST` con los tres campos los guarda; con una sala inexistente no crea nada.
7. El televisor recibe el aviso al cambiarlo.
8. Con `officeSaidAs`, la voz dice eso.
9. Otro negocio → 404. Ventanilla de admisión → 400.
10. `build`, `lint` y `test` sin errores.

## Progreso

- [x] Alcance del dueño por escrito (2026-12-21)
- [x] Campo, validación y `POST` completo
- [x] Cartelera, canal, comprobante y voz
- [x] Aviso `board.changed`
- [x] SQL, pruebas y verificación en vivo
- [x] Prompt del frontend

## Resultado (2026-12-21)

v2: 60/60 en vivo contra la API del 3010 en un negocio propio (agenda XML cargada
varias veces, canal SSE y audio reales) + 451 unitarias; `build` y `lint`
limpios. No se probó en un televisor físico ni con el frontend.
Prompt: `docs/prompts/SPEC-43-frontend.md`.

**Límites que quedan:** uno creado a mano se duplica si no coincide ni su nombre
ni su número con los de la agenda («Obstetricia» frente a «CONS 05 - OBSTETRICIA»).
Los "(importado)" que ya existan no se unen solos.
