# SPEC-48 — La llegada de una cita se registra también desde Admisiones

Estado: verificada (2026-12-22, v1). Pedida por el dueño por escrito ese día: «pruebas y
test de usabilidad en cada flujo, validando que no haya flujos contradictorios ni
duplicados». Sale del recorrido por rol de esa fecha.

## Problema

1. La admisionista envía a alguien a un médico con el que **tiene cita hoy**. El sistema
   le decía «su llegada se registra en Citas», una pantalla que ella no tiene. Solo podía
   cancelar o enviarla «sin cita»: la persona perdía su hora y la cita quedaba como que no
   llegó.
2. «Nueva cita» solo ofrecía a los médicos que **ya tenían citas** en la jornada que se
   estaba mirando: a un médico nuevo, o en la otra jornada, no se le podía agendar.
3. Al buscar por documento para registrar la llegada, la respuesta no decía **con qué
   médico ni en qué consultorio** es la cita. Con dos citas el mismo día no se distinguían.

## Reglas

1. `refer` y `direct` aceptan `withAppointment: true`: en la misma transacción se cierra
   la admisión y se registra la llegada de **su cita** con ese médico. El turno que nace
   es el de la cita (su hora, su puesto en la fila de SPEC-13), no uno sin cita.
2. Si esa persona ya no tiene cita pendiente con ese médico (la registraron en otra parte,
   la movieron o la cancelaron), 409 y no se envía nada.
3. Si se cambia de destino a alguien enviado con su cita, la cita vuelve a «programada»:
   todavía no llegó donde ese médico.
4. El 409 `has_appointment` ya no manda a otra pantalla: pregunta. `appointment` lleva
   `id`, `time` y `professionalName`.
5. `POST /appointments/search`: cada cita trae `professionalName`, `serviceName` y, las de
   hoy, `office` (el consultorio de ese día).
6. Para el médico es un paciente con cita: `fromAdmissions` sigue siendo solo para quien
   llega sin cita.
7. `GET /appointments/target-professionals` dice en qué jornadas se le puede dar una cita
   a cada médico (`bookable`), con la misma regla de `POST /appointments`. Los servicios
   por orden de llegada no salen: no llevan citas.
8. Los mensajes que lee el personal usan una sola palabra por cosa: «ventanilla» es solo
   la de Admisiones; las filas sin cita son «por orden de llegada» y su lugar, «punto de
   atención»; «dispositivo» en vez de «aparato»; «médico» en vez de «doctor».

## Contrato

| Ruta | Cambio |
| --- | --- |
| `POST /admissions/tickets/:id/refer`, `/admissions/direct` | `withAppointment?: boolean` |
| 409 `has_appointment` | `appointment: { id, time, professionalName }` |
| `GET /appointments/target-professionals` | `bookable: ('MORNING' \| 'AFTERNOON')[]` por médico |
| `POST /appointments/search` | `professionalName`, `serviceName`, `office` (solo `today`) |

Sin columnas nuevas ni migración. Lo que no manda `withAppointment` sigue igual.

## Progreso

- [x] Backend y pruebas
- [x] En vivo contra una copia de la base
- [x] Prompt del frontend (`docs/prompts/SPEC-48-frontend.md`)

## Resultado

2026-12-22: 27/27 en vivo contra una copia de la base (ya borrada), 454 unitarias, lint y
compilación bien. El 3010 ya la tiene: 58 lecturas por el frontend y los mismos registros
antes y después. El frontend la conectó en su SPEC-54, probada en el navegador.

Sin probar: un televisor físico y la voz oída en una sala.
