# SPEC-12 — Agenda del día en tarjetas: un solo buscador y citas de 10 en 10

Estado: verificada (2026-12-08, v2; aprobada el 2026-12-08: D1 cambiar
`/schedule`, D2 y D3 como la propuesta). Alcance: módulo 5 (lectura de la
agenda). **Cambia la respuesta de `GET /appointments/schedule`** (SPEC-09);
no cambia agendar, mover, cancelar ni la carga.

> Historial: v1 proponía rutas nuevas (`/appointments/agenda`); el dueño
> eligió cambiar `/schedule` (D1).

## Problema

La pantalla Citas del frontend muestra una tarjeta por médico con todas sus
citas de la jornada. Hoy la arma con `GET /appointments/schedule`, que trae
el día completo de una vez (238 citas en el hospital, ~30 por médico), y
filtra en el navegador con **dos** buscadores: "Paciente" y "Médico o
consultorio".

El dueño pidió:

1. **Un solo buscador** que encuentre por paciente (nombre o cédula), por
   médico o por consultorio.
2. Que cada tarjeta traiga las citas **de 10 en 10** y cargue las siguientes
   10 al hacer scroll **dentro de la tarjeta**.

## Solución

`GET /appointments/schedule` deja de devolver la parrilla en celdas
(`blocks[].rows/columns/cells` y `outsideHours`) y pasa a devolver las
tarjetas de una jornada con las primeras 10 citas de cada una. Una ruta nueva
trae las páginas siguientes de una tarjeta.

```
GET /appointments/schedule?date=&shift=&q=&serviceId=
  └─ médicos que atienden ese día (consultorio del día, SPEC-09)
  └─ citas vivas del día → jornada de cada una (misma regla que la parrilla)
  └─ filtro: servicio, y el texto `q` (regla 4)
  └─ resumen + pestañas + tarjetas con las 10 primeras citas
GET /appointments/schedule/:professionalId?date=&shift=&q=&serviceId=&offset=&limit=
  └─ las mismas reglas, solo esa tarjeta → la página pedida
```

Las citas de un día caben en memoria (cientos), así que se leen todas y se
filtran y cortan en el servicio. La página solo ahorra lo que viaja y lo que
pinta el navegador.

### Modelo de datos

Sin cambios.

### Contrato de API

| Verbo | Ruta | Permiso | Parámetros | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/appointments/schedule` | sección `appointments` **o** `agenda` | `date` (obligatorio), `shift` (`MORNING`\|`AFTERNOON`, por defecto `MORNING`), `q` (opcional, ≤ 100), `serviceId` (opcional), `limit` (opcional, 1–50, por defecto 10) | 200 `Agenda` | 400, 403 |
| GET | `/api/appointments/schedule/:professionalId` | igual | `date`, `shift`, `q`, `serviceId` (los mismos de la tarjeta), `offset` (≥ 0), `limit` (1–50, por defecto 10) | 200 `AgendaPage` | 400, 403, 404 |

`Agenda`:

```jsonc
{
  "date": "2026-12-09",
  "shift": "MORNING",
  // Lo que se ve con este filtro, en la jornada elegida
  "summary": { "appointments": 99, "attended": 0, "professionals": 17 },
  // Las dos pestañas, con su cuenta CON el filtro aplicado
  "shifts": [
    { "shift": "MORNING", "label": "Jornada de la mañana", "from": "07:00", "to": "12:00", "appointments": 99,
      "slots": ["07:00", "07:15", "…"] },   // franjas de agendar (antes `rows` con `bookable: true`)
    { "shift": "AFTERNOON", "label": "Jornada de la tarde", "from": "13:00", "to": "17:00", "appointments": 139, "slots": ["…"] }
  ],
  "cards": [
    {
      "professionalId": "uuid",
      "name": "ALVARO JAVIER MACEA ZABALA",
      "serviceId": "uuid", "service": "Consulta general",
      "officeId": "uuid", "office": "CONS 01- CONSULTA EXTERNA", "officeService": "Consulta externa",
      "temporary": false,
      "matchedBy": "professional",   // professional | office | patient | null (sin texto)
      "total": 30,                   // citas de la tarjeta con este filtro
      "attended": 0,
      "appointments": [ /* las 10 primeras, misma forma que las de la parrilla */ ],
      "hasMore": true
    }
  ]
}
```

`AgendaPage`: `{ "professionalId", "offset", "limit", "total", "items": [...], "hasMore" }`.

Cada cita trae lo mismo que traía una celda de la parrilla (`id`, `time`,
`patientName`, `patientDocument`, `status`…, `cannotMoveReason`,
`previousProfessionalName`, `reassignedByName`). Ya no hay `outsideHours`:
la cita fuera de franja va en su jornada (regla 2); la de un médico sin
tarjeta (servicio de ventanilla) no sale, igual que el resto de su agenda.

### Reglas de negocio

1. **Quién tiene tarjeta**: los médicos que atienden ese día (activo, servicio
   y consultorio del día en uso; SPEC-08 `attends`), de servicios por
   profesional, con el consultorio del día (temporal o habitual, SPEC-09).
   Orden de las tarjetas: el de la parrilla (servicio, número de consultorio,
   nombre).
2. **Jornada de una cita**: la misma regla que la parrilla
   (`blockOfAppointment`, con la jornada del día del médico). Las citas
   fuera de franja (07:09) van en su jornada, en orden de hora; aquí no hay
   "fuera de horario".
3. **Sin texto**: solo las tarjetas con citas en la jornada (decisión del
   hospital en el monolito: sin tarjetas vacías).
4. **Con texto `q`** (recortado, sin mayúsculas ni tildes, espacios de más
   colapsados):
   - Si el texto está en el **nombre del médico** o en el **consultorio del
     día** (su nombre, o "Consultorio N" con su número): la tarjeta sale con
     **todas** sus citas de la jornada, y también **sin citas** ("Sin citas
     hoy") si trabaja esa jornada, para poder agendarle a mano, como en el
     monolito. `matchedBy`: `professional` u `office`. Para el número vale
     "cons 3", "cons 03" o "consultorio 3".
   - Si no, las citas cuyo **paciente** coincide: el texto está en su nombre,
     o sus dígitos (si el texto trae al menos 3) están en su documento. La
     tarjeta sale solo si tiene alguna, y **solo con esas** citas.
     `matchedBy`: `patient`.
5. **Servicio** (`serviceId`): el de la ficha del médico o el del consultorio
   donde atiende ese día, como en el monolito. No trae tarjetas vacías por sí
   solo.
6. **Cuentas**: `total` y `attended` de la tarjeta, `summary` y las
   `appointments` de cada pestaña se cuentan **con el filtro aplicado**
   (lo que el operador ve). `summary.professionals` cuenta tarjetas con al
   menos una cita. `attended` = citas `ATTENDED` (llegan con el módulo 6;
   hoy 0).
7. **Páginas**: orden por hora y, a igual hora, por nombre del paciente
   (estable entre páginas). `limit` por defecto 10, máximo 50. `hasMore` =
   quedan citas después de esta página. Una página más allá del final
   responde `items: []`, `hasMore: false`.
8. Página de un médico que no existe o es de otro negocio → 404 "El
   profesional indicado no existe.". Uno del negocio que no tiene tarjeta
   con ese filtro → 200 con `total: 0` e `items: []`.
9. Canceladas no se muestran (como la parrilla). El negocio sale del token.

Decisiones (2026-12-08): **D1** se cambia `/schedule` (no hay ruta nueva de
tarjetas); **D2** buscar un paciente muestra solo sus citas; **D3** solo se
paginan las citas de cada tarjeta.

## Sin cambios / fuera de alcance

- `GET /appointments` y `POST /appointments/search` siguen igual.
- La parrilla en celdas de SPEC-09 desaparece de la API (D1); sus reglas de
  franjas y de jornada de cada cita se conservan.
- Tiempo real (módulo 8): la tarjeta no se refresca sola; el frontend
  recarga tras agendar, mover, cancelar o cargar el reporte.
- Avance con "en sala / no llegaron" del monolito: llega con el módulo 6.

## Para el frontend

- Un solo input "Paciente, médico o consultorio" → parámetro `q` (con
  espera de ~300 ms al escribir). El selector de servicio → `serviceId`.
- Al cambiar fecha, pestaña, texto o servicio: `GET
  /api/appointments/schedule?date&shift&q&serviceId`. **La respuesta cambia**:
  ya no hay `blocks`, `cells` ni `outsideHours`.
  Pintar `summary`, las pestañas con `shifts[].appointments` y las tarjetas.
- Cada tarjeta muestra `total` ("N citas"), "`attended` de `total`
  atendidas" y sus `appointments`. Si `hasMore`, al llegar al final del
  scroll **de la tarjeta**: `GET
  /api/appointments/schedule/:professionalId?date&shift&q&serviceId&offset=<ya
  cargadas>&limit=10` y añadir `items`. Con `total: 0` mostrar "Sin citas
  hoy" y el botón de agendar.
- Tras agendar, mover, cancelar o cargar el reporte: volver a pedir la
  agenda (se reinician las páginas).

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/appointments/helpers/schedule.ts` | `buildSchedule` (celdas) se reemplaza por `buildAgenda`: filtro, tarjetas, cuentas (puro); se conservan `slotsOf` y `compareDoctors` |
| `src/appointments/helpers/schedule.spec.ts` | Nuevo. Unitarias de la agenda |
| `src/office-assignments/helpers/office-assignments.spec.ts` | Salen las pruebas de `buildSchedule` (queda la de `slotsOf`) |
| `src/appointments/dto/schedule.dto.ts` | Nuevo. `ScheduleDto`, `SchedulePageDto` |
| `src/appointments/appointments.service.ts` | `schedule()` nueva forma y `schedulePage()` |
| `src/appointments/appointments.controller.ts` | `GET schedule` con los parámetros nuevos y `GET schedule/:professionalId` |

## Criterios de aceptación

1. Sin texto: solo tarjetas con citas en la jornada; cada una con 10 citas,
   `total` real y `hasMore` cuando tiene más de 10; las pestañas cuentan
   las citas de cada jornada.
2. Páginas: con 30 citas, offsets 0/10/20 traen 10/10/10 sin repetir ni
   saltar, la última con `hasMore: false`; offset 30 → `items: []`.
3. Texto de médico (sin tildes ni mayúsculas) → su tarjeta completa;
   texto de consultorio ("cons 03" o "consultorio 3") → la tarjeta de quien
   atiende ahí ese día (también con temporal); un médico sin citas buscado
   por nombre sale con `total: 0`.
4. Texto de paciente (nombre parcial o 4 dígitos de su cédula) → solo las
   tarjetas con ese paciente y solo sus citas; `summary` y pestañas cuentan
   lo filtrado.
5. `serviceId` filtra por servicio de la ficha o del consultorio del día.
6. Médico desactivado o de ventanilla: sin tarjeta; cancelada: no sale.
7. Multi-negocio: otro negocio → 404 en la página; sin la sección → 403.
8. `npm run build`, `npm run lint` y unitarias sin errores.

## Progreso

> Se marca cada paso al terminarlo, no al final.

- [x] Aprobación del dueño (D1 cambiar `/schedule`, D2, D3)
- [x] Helper puro `buildAgenda` en `schedule.ts` + unitarias (9 nuevas)
- [x] DTOs, servicio y rutas
- [x] build, lint, unitarias; verificación contra la base

## Resultado

Verificada el 2026-12-08 contra la base local: 28/28 comprobaciones en vivo
(negocios `s12a-mxfa2pjn` y `s12b-mxfa2pjn`, 29 citas cargadas con el
reporte). Cubre los criterios 1 a 8: tarjetas sin texto, 25 citas en páginas
0/10/20 (10/10/5, sin repetir, en orden, `hasMore`), offset fuera de rango,
médico, médico sin citas (`total: 0`), "cons 3" / "cons 03" / "consultorio 3"
sin confundir con CONS 13, consultorio temporal, paciente por nombre y por 4
dígitos de la cédula (con pestañas y resumen filtrados), servicio, cancelada,
desactivado, 404 de otro negocio, 403 sin sección y 400 de parámetros.
Unitarias: 9 de la agenda; salen las 4 de la parrilla en celdas.
