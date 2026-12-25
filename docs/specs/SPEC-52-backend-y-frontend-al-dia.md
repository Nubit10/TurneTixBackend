# SPEC-52 — El backend al día con el frontend: textos, cartelera y versión liviana

Estado: implementada (2026-12-23, v1; pedida por el dueño ese día: «que todo cuadre el frontend
y el backend»). Alcance: la foto de la cartelera, el filtro de los televisores, la cartelera
liviana y mensajes en español. Sin rutas, campos ni columnas de la base nuevos.

## Problema

El frontend cambió y dejó tres pedidos que el backend no había aplicado:

1. La pantalla donde se configuran las ventanillas pasó a llamarse **Ventanillas** y el lugar,
   **sala**. El backend seguía diciendo «Elige a qué admisión va».
2. La cartelera ya no muestra la columna «Servicio», pero el backend seguía mandando el servicio
   abreviado («C. EXT.») o cambiado por el programa, y la franja del consultorio se arma con él.
3. La cartelera va siempre del consultorio 1 en adelante y en lista compacta; la liviana seguía
   ordenando por servicio.

Al comparar salió un cuarto: Ajustes guarda abreviaturas para **programas y especialidades**, y
al televisor llegaban sin abreviar.

## Solución

### Reglas de negocio

1. `serviceName` va siempre completo en `GET /tickets/board`, `GET /screens/board` y
   `ticket.called`. `show`/`showByOffice` de la columna `service` y `presentation` de los
   televisores se aceptan y se guardan como antes, pero no cambian nada.
2. `program` y `specialty` salen con su abreviatura de Ajustes, si tienen. La voz dice el nombre
   completo.
3. Columnas de fábrica: `patient` y `office`.
4. **Cartelera liviana:** orden por el número de la puerta, sea del servicio que sea; luego los
   que no tienen número y, al final, las ventanillas. «Consultorio 4B» cuenta como el 4.
5. Una columna hasta 5 turnos y dos desde 6, siempre desde arriba. Con 1, 2 o 3 la tarjeta mide
   lo mismo y ninguna ocupa las dos columnas.
6. La letra del nombre es la misma en todas las tarjetas; un nombre largo va en dos renglones si
   así gana un 15 % de tamaño.
7. En los mensajes, el lugar es la «sala» y lo que llama, la «ventanilla». El servicio
   «Admisiones» no cambia: es el que ve el paciente.

## Sin cambios / fuera de alcance

- Rutas, campos (`showAdmissions`, `admissionRooms`, `isAdmissions`…) y llaves de sección.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/board/helpers/{board-photo,board-columns}.ts` | Reglas 1 a 3 |
| `src/screen-filter/` | El filtro ya no rotula ni lee programas; `current-items.ts` borrado (sin uso) |
| `src/tv-lite/page/app.js` | Reglas 4 a 6 |
| `src/{admissions,auth,offices,rooms,screens,services,users}` | Regla 7 (solo textos) |

## Criterios de aceptación

1. Con la abreviatura «Consulta externa» = «C. EXT.», la casilla trae «Consulta externa».
2. Un televisor con `presentation: { "show": "program" }` recibe el nombre del servicio.
3. Consultorios 10, 5, 1, 3, 2 y 9 salen 1, 2, 3, 5, 9, 10; si entra el 4, va entre el 3 y el 5.
4. `npm run build`, lint y pruebas sin errores.

## Progreso

- [x] Textos
- [x] Servicio completo, abreviaturas de programa y especialidad, columnas de fábrica
- [x] Orden y lista compacta en la liviana
- [x] Las 207 rutas del Swagger comparadas con las que conoce el frontend: las mismas
- [ ] Un llamado real en un televisor vinculado

## Resultado

Unitarias nuevas en `board.spec.ts`, `screen-filter.spec.ts` y `tv-lite.spec.ts`. La página
liviana, vista en el navegador a 1920×1080 con una sala inventada de 1 a 10 turnos: el orden, las
dos columnas y los nombres largos completos. En la API local: textos nuevos y 32 lecturas del
panel sin errores a través del frontend.
