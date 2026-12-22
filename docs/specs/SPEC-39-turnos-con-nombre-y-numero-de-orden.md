# SPEC-39 — Turnos con el nombre de la persona y un número de orden simple

> Cambiada por SPEC-42: el número de orden también se quita (fase 2).

Estado: verificada (aprobada 2026-12-13, v1; D1–D4 decididas por el dueño; verificada 2026-12-18). Alcance: `src/tickets` (número de orden), `src/counter`
(ventanilla pide el nombre), `src/admissions`, `src/doctor-desk`,
`src/board` y `src/screen-filter` (lo que ve el televisor), `src/settings` y
`src/voice` (lo que dice la voz), `src/reports`, `src/history`,
`src/integrations` (eventos). Cambia lo que mostraban SPEC-13, 15, 19, 22,
28 y 36; no cambia cómo se ordena la fila ni quién llama a quién.

## Problema

Hoy cada turno se identifica con un código armado del prefijo del servicio y
un consecutivo del negocio: `CPM-001`, `C-007` (regla del monolito,
SPEC-13). Ese código sale en la pantalla del funcionario, en la del médico,
en el televisor y en la voz. Para el paciente no significa nada: no sabe que
`CPM-001` es él, ni cuántos van antes. El dueño quiere que **se llame a la
persona por su nombre** y que el turno tenga **un número de orden sencillo**
("Turno 12") que diga qué número le tocó y por cuál van.

La ventanilla (SPEC-28) entrega turnos **anónimos** (D2 de esa spec): no hay
nombre que mostrar.

## Solución

```
Llega la persona (cita, admisión o ventanilla)
  └─ el turno nace con:
       · su nombre y apellido          (cita: de la cita; admisión y ventanilla: se escriben)
       · number = el siguiente de SU fila en el día  → "Turno 12"
       · code   = PREFIJO-001, como hoy, pero ya NO se muestra (uso interno)

Pantallas con sesión (funcionario, médico, admisión) → "Ana Pérez Gómez · Turno 12"
Televisor de la sala (pública)                       → "Ana P. · Turno 12 → Ventanilla 1"
Voz                                                   → "Ana Pérez, turno 12, ventanilla 1"
```

### Decisiones (2026-12-13, el dueño)

- **D1 — Numeración:** un número **por fila y por día**, que vuelve a 1 cada
  día. La fila es la de siempre: el médico (turnos de cita), el servicio de
  ventanilla (fila compartida) o la sala (admisiones).
- **D2 — Televisor:** muestra el **primer nombre y la inicial del primer
  apellido** ("Ana P."), el número de turno y **a qué consultorio, módulo o
  ventanilla tiene que ir** (el nombre del consultorio tal como está en el
  catálogo). El nombre completo solo en pantallas con sesión.
- **D3 — Ventanilla:** el nombre y el apellido son **obligatorios** al
  entregar el turno.
- **D4 — Voz:** dice el nombre, el número y el lugar: "Ana Pérez, turno 12,
  ventanilla 1".

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Ticket` (`tickets`) | `number` | int, null | **Nuevo.** Orden en su fila del día (1, 2, 3…). Null solo en turnos viejos |
| | `queueRef` | text, null | **Nuevo.** La fila que numera: `professional:<id>`, `service:<id>` o `room:<id>`. Índice único (`businessId`, `date`, `queueRef`, `number`) |
| | `patientName` | text | Ya existe. Ahora también en ventanilla |
| | `patientFirstName` | text | Ya existe (admisiones). Ahora también en ventanilla |
| | `code` | varchar(16) | Sigue igual y único en el día del negocio. **Deja de mostrarse** |

El nombre público ("Ana P.") no se guarda: se calcula al armar la foto del
televisor.

### Contrato de API

Ningún campo existente desaparece: `code` y `nextCode` siguen en las
respuestas (para no romper el frontend en la transición), pero **el
frontend deja de mostrarlos**. Se agregan:

| Dónde | Campo nuevo | Valor |
| --- | --- | --- |
| Todo turno con sesión (`/doctor/desk`, `/counter`, `/admissions…`, `/tickets…`, comprobante) | `number`, `label` | `12`, `"Turno 12"` (`label` = `"Turno —"` si `number` es null) |
| | `personName` | Nombre completo (`patientName`); null si no hay |
| Foto del televisor (`/screens/board`, `/tickets/board`) y `ticket.called` | `number`, `label`, `publicName`, `nextNumber` | `publicName` = "Ana P."; `nextNumber` = el número del que sigue |
| | `place` | El nombre del consultorio, módulo o ventanilla al que va ("Ventanilla 1", "CONS 01 - CONSULTA EXTERNA"): el del catálogo |
| Reportes, historial, estadísticas | `number` | Junto al código |
| Eventos de integraciones (SPEC-32) | `number` | El nombre del paciente **sigue sin salir** (D5 de SPEC-32) |

| Verbo | Ruta | Cambio | Errores nuevos |
| --- | --- | --- | --- |
| POST | `/api/walk-in-tickets` | Cuerpo `{ serviceId, firstName, lastName }` (D3) | 400 "Escribe el nombre." / "Escribe el apellido." |
| PUT | `/api/settings/voice` | Pieza nueva `number` en `pieces`; la pieza `code` se acepta y se lee como `number` | — |

### Reglas de negocio

1. **El número se toma al nacer el turno**, en la misma transacción y con el
   mismo candado que hoy toma el código: el siguiente de su fila en el día
   (máximo + 1). Nunca se repite en la fila, nunca se reusa aunque el turno
   se anule o no se presente.
2. **Qué fila numera:** turno de cita → su médico; turno de ventanilla → su
   servicio; turno de admisión → su sala. Si la cita no tiene médico, su
   servicio.
3. **El número no cambia** aunque el turno cambie de médico, de consultorio o
   lo llamen fuera de orden. Lo que se ve "por cuál van" es el número del
   que se está atendiendo en esa fila.
4. **Nombre público** (televisor, D2): primer nombre + inicial del primer
   apellido + punto. Con `patientFirstName` (admisión y ventanilla) se usan
   los dos campos; con un nombre completo de la cita se usa la misma regla
   del nombre corto de la voz (3 palabras: 1.ª y 2.ª; 4 o más: 1.ª y 3.ª) y
   del apellido se toma la inicial. Mayúscula inicial, resto minúscula
   ("ANA SOFÍA PÉREZ GÓMEZ" → "Ana P."). Sin nombre → solo "Turno 12".
5. **El televisor muestra siempre el nombre público** (D2), aunque la
   cartelera no tenga activa una columna de datos del paciente (SPEC-19). El
   documento y el nombre completo siguen saliendo solo si una columna los
   pide.
6. **Lugar** (D2): el nombre del consultorio, módulo o puesto desde el que lo
   llamaron, tal como está en el catálogo. Para los que esperan, la
   cartelera no muestra lugar (todavía no lo tienen).
7. **Voz** (D4): las piezas de fábrica pasan a ser `patient`, `number`,
   `office` → "Ana Pérez, turno 12, ventanilla 1". El nombre según
   `nameFormat` (de fábrica corto). Un negocio que ya guardó sus piezas
   conserva las suyas, con `code` leído como `number` ("turno 12" en vez de
   "C 7").
8. **Ventanilla** (D3): nombre (2–40) y apellido (2–40), obligatorios. Se
   guardan como en admisiones (`patientFirstName`, `patientName` = nombre +
   apellido). El comprobante muestra el nombre y "Turno 12".
9. **Turnos viejos** (antes de esta spec): `number` null; las pantallas
   muestran el nombre si lo hay y "Turno —". Los turnos de **hoy** que ya
   existan al desplegar se numeran con un script SQL en su orden de llegada
   (`scripts/sql/spec39-numeros.sql`).
10. **Privacidad:** el nombre completo no viaja al televisor ni a
    integraciones; en el registro de seguridad se anota el número, no el
    nombre.

## Sin cambios / fuera de alcance

- El orden de la fila, quién llama, los frenos, el cierre automático.
- El código interno `code` (sigue en la base y en las respuestas).
- Ocultar los nombres de los consultorios: se muestran como estén escritos
  en el catálogo. Los nombres raros de la base local (`PMEK`, `9T6X`,
  `ADM-A 76057`) son datos de prueba de los guiones de verificación, no los
  genera el sistema.
- Un kiosco donde el paciente se saca su propio turno.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/tickets/entities/ticket.entity.ts` | `number`, `queueRef`, índice único |
| `src/tickets/helpers/queue.ts`, `tickets.service.ts` | Tomar el número con el código; `label`, `personName`; comprobante |
| `src/tickets/helpers/public-name.ts` | Nuevo. "Ana P." (puro, con pruebas) |
| `src/counter/dto/counter.dto.ts`, `counter.service.ts` | Nombre y apellido obligatorios; número en la pantalla de ventanilla |
| `src/admissions/*`, `src/doctor-desk/*` | `number`, `label`, `personName` |
| `src/board/helpers/board-photo.ts`, `src/screen-filter/*` | `number`, `label`, `publicName`, `nextNumber`, `place` |
| `src/settings/helpers/voice.ts`, `src/voice/*` | Pieza `number`, piezas de fábrica |
| `src/realtime/interfaces/realtime-event.ts` | `ticket.called` con los campos nuevos |
| `src/reports/*`, `src/history/*`, `src/statistics/*` | `number` |
| `src/integrations/*` | `number` en los eventos de turno |
| `scripts/sql/spec39-numeros.sql` | Nuevo. Numera los turnos de hoy |
| `docs/prompts/SPEC-39-frontend.md` | Nuevo |

## Criterios de aceptación

1. Tres citas del mismo médico llegan: sus turnos son 1, 2 y 3; otro médico
   empieza en 1. Al día siguiente, de nuevo 1.
2. Ventanilla sin nombre o sin apellido → 400; con ellos → "Turno 1" con el
   nombre; el siguiente del mismo servicio → 2; otro servicio → 1.
3. Admisiones numera por sala.
4. Un turno anulado no libera su número; un llamado fuera de orden no cambia
   números.
5. La foto del televisor trae "Ana P.", "Turno 12" y el lugar al llamar,
   aunque no haya columna de paciente; nunca el nombre completo sin esa
   columna.
6. La voz de fábrica dice "Ana Pérez, turno 12, ventanilla 1"; una
   configuración guardada con `code` dice "turno 12".
7. Pantallas con sesión traen `number`, `label` y `personName`.
8. Turnos viejos responden `number: null`, `label: "Turno —"`.
9. Eventos de integraciones traen `number` y no el nombre.
10. `npm run build` y `npm run lint` sin errores; unitarias del nombre
    público y de la numeración.

## Progreso

- [x] D1–D4 decididas (2026-12-13)
- [x] Spec aprobada por el dueño (2026-12-13)
- [x] Número de orden al nacer el turno (cita, ventanilla, admisión)
- [x] Ventanilla con nombre y apellido (también la API de integraciones)
- [x] Pantallas con sesión: `number`, `label`, `personName`
- [x] Televisor: `publicName`, `place`, `nextNumber`
- [x] Voz: pieza `number`
- [x] Reportes, historial, estadísticas e integraciones
- [x] Script SQL de los turnos de hoy
- [x] Verificación en vivo
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-18: **39/39 en vivo** contra la API del 3010 (negocio
`prueba`) + **421 unitarias**; `npm run build` y `npm run lint` limpios.

- Citas: 1, 2, 3 por médico; otro médico aparte; llegada y comprobante con
  `number`, `label`, `personName`.
- Ventanilla: 400 sin nombre / sin apellido / con 1 letra; numeración por
  servicio; `patientFirstName` y `patientName` guardados; la auditoría anota
  `numero`, no el nombre; la espera (`waiting`) y el abierto con identidad.
- Televisor: "Ana P.", `label`, `place` (ventanilla, consultorio y puesto de
  admisión) y `nextNumber` = el número de `nextCode`; con la columna
  Paciente apagada nunca sale el nombre completo (se apagó y se restauró).
- Admisiones: por sala; un anulado no libera su número; un llamado fuera de
  orden no cambia números.
- Voz: de fábrica "María López, turno 12, consultorio número 3."; la pieza
  `code` se guarda tal cual y se dice "turno 12" (regla 7: se lee como
  `number`); ajustes restaurados.
- Reportes con `number`/`label`; turnos viejos `number: null`; historial con
  `ticketNumber`; eventos de integración (`ticket.created`) con `number` y
  sin nombre; la API de integraciones pide nombre y apellido en ventanilla.
- "Al día siguiente vuelve a 1" no se probó en vivo: el número se toma
  filtrando por `date` (misma regla y candado que el código).
- Estadísticas: no devuelven turnos uno por uno, no hubo nada que agregar.
- Arreglado al verificar: la lista `waiting` de `GET /counter` no traía
  `number`/`label`/`personName`.

Base local: columnas por `synchronize`; `scripts/sql/spec39-numeros.sql`
corrido (no había turnos de hoy sin número). Quedan turnos, citas y una
conexión de integración apagada ("SPEC-39 verificación") de prueba en
`prueba`, del 2026-12-18.
