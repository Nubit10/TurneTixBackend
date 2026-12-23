# SPEC-50 — La purga borra también el nombre en los turnos

Estado: verificada (2026-12-22, v1; aprobada por el dueño ese día). Alcance: `GET` y `POST /api/appointments/purge`
(SPEC-10). Sin rutas ni columnas nuevas, y sin cambios en el frontend.

## Problema

La purga quita el nombre y el documento del paciente de las citas viejas. Pero cada turno
guarda su propia copia del nombre (`tickets.patientName` y `patientFirstName`) y esa se
queda: después de purgar, Reportes sigue mostrando a los pacientes por su nombre, porque lo
lee del turno. La pantalla de la purga, además, dice siempre "0 turno(s)".

SPEC-10 (regla 28) lo dejó para el módulo 6 y no se hizo. El monolito sí lo hace, en la
misma purga (`lib/citas/purga.ts`, `turnosPorAnonimizar`).

Se buscó en toda la base local en qué columnas aparece el nombre o el documento de un
paciente: solo en `appointments` y `tickets`.

## Solución

La misma purga, en la misma transacción, alcanza también los turnos.

### Contrato de API

| Verbo | Ruta | Rol | Respuesta | Cambio |
| --- | --- | --- | --- | --- |
| GET | `/api/appointments/purge?before=` | `ADMIN` | `{ before, days, appointments, tickets }` | `tickets` cuenta de verdad; `days` suma los días que solo tienen turnos |
| POST | `/api/appointments/purge` | `ADMIN` | la misma | Igual |

### Reglas de negocio

1. Entran **todos** los turnos del negocio con `date` anterior a `before` que todavía
   guardan un nombre, vengan o no de una cita: también los de ventanilla, los de Admisiones
   y los envíos al médico. Es la regla del monolito.
2. Quedan con `patientName = 'Paciente anonimizado'` y `patientFirstName` en nulo, como las
   citas. Un turno que nunca tuvo nombre se queda como está. No se toca nada más: estado,
   horas, médico, servicio, consultorio ni quién lo cerró (solo `updatedAt`).
3. Quien ya purgó antes de esta spec: sus turnos viejos entran la próxima vez, aunque sus
   citas ya estén anonimizadas. Se mira el turno, no su cita.
4. La vista previa cuenta justo lo que la purga va a tocar. Repetirla da 0 en todo.
5. `days` son los días distintos con algo por anonimizar, sean citas o turnos. El monolito
   cuenta solo los de las citas; con la regla 3 diría "0 días y 40 turnos".
6. No sale ningún aviso: ni eventos de integraciones (el disparador solo mira el estado y
   los llamados) ni tiempo real.

La fecha límite, la confirmación escrita, el freno y el registro de actividad son los de
SPEC-10 (reglas 26, 27 y 29); el registro lleva ahora la cifra de turnos.

## Sin cambios / fuera de alcance

- Sigue siendo manual y solo del administrador. No se puede deshacer.
- Las copias de seguridad de la base hechas **antes** de purgar conservan los nombres.

## Para el frontend

Nada que cambiar. La ventana «Anonimizar datos de pacientes» ya muestra `tickets` y ya deja
purgar cuando solo quedan turnos. Opcional: donde dice que se conserva la fecha, la hora…
"de cada cita", puede decir "de cada cita y cada turno".

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/appointment-imports/helpers/purge.ts` | Sumar citas y turnos en un resumen (puro) |
| `src/appointment-imports/appointment-imports.service.ts` | `purge()` y `countToPurge()` con los turnos |
| `src/appointment-imports/helpers/appointment-imports.spec.ts` | Pruebas del resumen |
| `docs/specs/SPEC-10-carga-diaria-y-purga.md` | La regla 28 apunta a esta spec |

## Criterios de aceptación

1. Con citas y turnos viejos, la vista previa cuenta los dos, la purga toca justo eso y la
   segunda vez da 0.
2. Entran los turnos sin cita (ventanilla, Admisiones, envío al médico) y los de citas
   purgadas antes de esta spec.
3. No se tocan el día límite ni los siguientes, los turnos de otro negocio, los que no
   tienen nombre, ni ninguna otra columna.
4. Después de purgar, Reportes e Historial no muestran ningún nombre de esos días, y sus
   cifras y las de Estadísticas son las mismas que antes.
5. Con una integración activa, la purga no genera eventos.
6. Si algo falla a la mitad, no queda nada a medias.
7. `npm run build`, `npm run lint` y `npm test` sin errores.

## Progreso

- [x] El dueño la aprueba
- [x] Código y unitarias
- [x] Verificación en vivo en una copia de la base
- [x] `AGENTS.md` y SPEC-10 al día

## Resultado

2026-12-22: 29/29 en vivo contra una copia de la base (ya borrada), 475 unitarias, build y
lint sin errores. Con datos variados de un negocio: 117 turnos (54 de una cita, 25 de
Admisiones, 37 de ventanilla y uno enviado al médico) y 4237 citas de cuatro días.

| # | Cómo se comprobó |
| --- | --- |
| 1 | Lo que cuenta la vista previa se calculó aparte, fila por fila, y coincide con lo que tocó la purga. Repetirla: 0 en todo |
| 2 | 20 de esos turnos eran de citas ya anonimizadas. Con solo turnos por limpiar: "1 día, 0 citas, 7 turnos" |
| 3 | Todas las filas de turnos y citas, comparadas antes y después: solo cambian el nombre y `updatedAt` de las previstas. El día límite, los otros negocios y los turnos sin nombre, idénticos |
| 4 | Reportes, Historial y Estadísticas: mismas filas y cifras, y ningún nombre de los purgados |
| 5 | Con una integración activa: ningún evento |
| 6 | Con un fallo provocado a la mitad: 500, y ni una fila cambiada |

La API del 3010 y la base local ya la tienen. No se corrió ninguna purga en esa base. La
ventana del frontend se leyó, no se abrió en el navegador.
