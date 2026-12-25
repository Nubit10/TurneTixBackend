# SPEC-54 — Un solo ingreso, la contraseña propia en Usuarios y el dibujo del lugar

Estado: implementada (2026-12-24; pedida por el dueño ese día). Alcance: `src/auth`, `src/users`,
`src/board` y `src/tv-lite`. Quita rutas, columnas y una tabla. Descarta la SPEC-33. Frontend: su
SPEC-65.

## Problema

- El personal podía entrar con la contraseña del sistema del negocio (SPEC-33). El dueño: «El sistema
  de Turnetix va a ingresar con nuestras credenciales que nosotros les creemos».
- El administrador cambiaba su contraseña en «Mi cuenta», una pantalla aparte. Ahora lo hace en
  Usuarios, donde no se pedía la contraseña actual.
- En el televisor puede haber dos «Consultorio 1», uno de consulta externa y otro de odontología, y
  no se distinguían.

## Solución

1. Se quita `src/identity-providers` y, de `users`, `authSource` y `externalUsername`. Toda cuenta
   valida su contraseña aquí.
2. `PATCH /users/:id` sobre la cuenta propia pide `currentPassword` para cambiar la contraseña.
3. Cada casilla de la cartelera trae `icon`.

### Contrato de API

| Ruta | Cambio |
| --- | --- |
| `GET/PUT /identity-provider`, `POST /identity-provider/test` | Se quitan (404) |
| `POST /users`, `PATCH /users/:id`, `GET /users`, `POST /auth/login` | Sin `authSource` ni `externalUsername`; `password` es obligatoria al crear |
| `PATCH /users/:id` | `currentPassword`: obligatoria si alguien cambia su propia contraseña; 400 si falta o no es la suya |
| `GET /tickets/board`, `GET /screens/board` | `slots[].icon`: `tooth`, `stethoscope` o `null` |

### Reglas de negocio

1. El login ya no llama a otro servidor: no hay 503 por el sistema del negocio.
2. La contraseña de otra persona se cambia sin `currentPassword`; quien la pone es el administrador.
3. Una contraseña actual equivocada queda en los eventos de seguridad.
4. `icon` es `tooth` si el servicio, el consultorio, su nombre en la pantalla, o el programa o la
   especialidad del médico, dicen que es odontología. Las demás consultas llevan `stethoscope`.
5. Una ventanilla (admisiones o una fila compartida) lleva `null`: ahí no hay consulta.
6. La cartelera liviana pinta el dibujo como SVG, sin pedirlo a ningún servidor.

### Datos

En dev, `synchronize` borra las columnas. Fuera de dev, `scripts/sql/spec54-un-solo-ingreso.sql`, que
dice antes cómo ver qué personas necesitan una contraseña nueva. En la base local la tabla
`identity_providers` quedó sin uso y vacía; el mismo archivo la borra.

## Fuera de alcance

El conector de la agenda (SPEC-34 y SPEC-40) sigue igual: trae citas, no deja entrar a nadie.

## Progreso

- [x] Quitar el ingreso con el otro sistema
- [x] `currentPassword` en la cuenta propia
- [x] `icon` en la cartelera y en la liviana
- [x] Pruebas y comprobación en vivo contra la base local
- [ ] Verlo en un televisor vinculado
- [ ] Correr el SQL en las bases que no son la local, si las hay

## Resultado

En vivo en el equipo del dueño (2026-12-24): la contraseña propia con la actual mal (400) y bien, y
el ingreso con la nueva; una admisionista sin «Atención» entra y recibe 403 en `/admissions/desk`; la
foto trae `stethoscope` en consulta externa, `tooth` en odontología y `null` en las ventanillas; dos
«Consultorio 1» se distinguen en la liviana. 503 unitarias.
