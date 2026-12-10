# SPEC-27 — Historial de turnos y Reportes: lo que pasó en días anteriores

Estado: verificada (2026-12-09, v1; D1–D3 como se recomendaron). Alcance: dos pantallas de solo consulta del
administrador, **Historial de turnos** y **Reportes**, con sus secciones nuevas
(`history`, `reports`) y su freno de consultas pesadas. No toca cómo se llaman
ni se cierran los turnos. **Histórico** y **Estadísticas** siguen fuera (también
están retirados en el monolito).

Fuente en el monolito:
- Historial: `app/api/turnos/historial/route.ts`, `lib/turnos/historial.ts`,
  `lib/turnos/historial-por-medico.ts`, `lib/turnos/rango-historico.ts`,
  `lib/turnos/rellamados.ts`; pantalla `app/admin/historial/*`.
- Reportes: `app/api/turnos/historico/route.ts` (con `conRellamados=1`),
  `lib/reportes/{filas,resumen,por-profesional,pdf}.ts`; pantalla
  `app/admin/reportes/*`.
- Pruebas: `historial-api`, `historial-dominio`, `historial-por-medico`,
  `historial-sin-confirmar`, `historico-filtros`, `rango-historico`,
  `resumen-reportes`, `fila-reporte`, `fechas-del-reporte`,
  `servicio-del-reporte`.

## Problema

Hoy el administrador solo ve **el día en curso** (Citas, la parrilla, la
cartelera). No puede responder "¿cuántos pacientes atendió la doctora X el
lunes?", "¿quién no llegó la semana pasada?" ni sacar el PDF del mes que le
pide la gerencia del hospital. En el monolito eso lo resuelven dos pantallas
que siguen en el menú: **Historial de turnos** y **Reportes** (esta volvió al
menú en sep. 2026 a pedido del hospital).

`PRODUCT.md` dice que "histórico, estadísticas y reportes" no se migran porque
"sus datos no están validados". Eso aplica a **Histórico** y **Estadísticas**
(retiradas en el monolito). Historial y Reportes sí están vivas y sus reglas
tienen pruebas: esta spec las trae. Al aprobarla se corrige `PRODUCT.md`.

## Solución

Dos rutas de lectura, las dos con el mismo periodo acotado, el mismo freno y el
mismo registro en auditoría:

```
Historial  → GET /api/history?from&to&professionalId&serviceId&status
             → HistoryService: citas del periodo + turnos del periodo
               → filas de citas (cómo terminó cada una) + médicos por día

Reportes   → GET /api/reports/tickets?from&to&serviceId&officeId&professionalId&status&code
             → ReportsService: turnos del periodo
               → filas (paciente, médico, servicio, consultorio, rellamados)
                 + resumen + resumen por profesional
             (el PDF lo arma el navegador con esta respuesta: D1)
```

### El periodo (común a las dos)

Portado de `rango-historico.ts` y `acotarPeriodoDelHistorial`:

1. Fechas `AAAA-MM-DD` en la zona del negocio. Mal formadas → 400 "La fecha
   no es válida. Usa el formato AAAA-MM-DD."
2. Historial sin fechas → **ayer**. Reportes sin fechas → **hoy**. Hoy se puede
   pedir en las dos (la jornada en curso).
3. Con una sola punta: falta `to` → hasta hoy; falta `from` → `to` − 91 días.
4. `from > to` → 400 "La fecha inicial no puede ser posterior a la final."
5. Más de **92 días** (un trimestre, ambos incluidos) → 400 "El rango máximo es
   de 92 días. Consulta por partes."
6. Fechas futuras: se aceptan pero no hay nada (no es error).
7. Techo de **10 000 filas** por respuesta; si hay más, la respuesta trae
   `truncated: true` en vez de callarse lo que faltó. Se lee una fila de más
   para saberlo. Las lecturas van **una tras otra** (no en paralelo) y una sola
   por periodo, no día por día.

### Historial de turnos

**Pestaña Citas**: cada cita del periodo (no canceladas), de la más reciente a
la más antigua, con cómo terminó. Mismos datos del paciente que muestra Citas,
ni uno más.

| Campo | De dónde |
| --- | --- |
| `appointmentId`, `date`, `time` (HH:mm local), `patientName`, `patientDocument`, `documentType` | la cita |
| `professionalId`, `serviceId` | la cita |
| `officeId` | donde la llamaron (turno); si no la llamaron, el consultorio del médico |
| `status` | `NOT_ARRIVED` · `UNCLOSED` · `ATTENDED` · `ABSENT` (regla 9) |
| `ticketCode`, `arrivedAt`, `firstCalledAt` | su turno vigente |
| `recalls` | texto "CONS 04 · 10:30, CONS 02 · 11:00" o `null` (regla 13) |
| `movedFrom` | `previousProfessionalId` de la cita, o `null` |
| `unconfirmedClose` | `NEXT` · `END_OF_DAY` · `null` (regla 10) |

**Pestaña Médicos por día**: una fila por día y médico con su jornada de ese
día (`MORNING`/`AFTERNOON`/…, `from`, `to`, como las jornadas de SPEC-09) y
sus conteos: `scheduled`, `attended`, `absent`, `notArrived`, `unclosed`,
`moved`. El total del periodo, los porcentajes y el filtro de médicos por
estado los calcula la pantalla con estas filas (en el monolito también).

Reglas (de `historial.ts` y `historial-por-medico.ts`):

8. **Turno vigente de una cita**: el más reciente (`arrivedAt`) que no esté
   `CANCELLED`. Una cita con llegada deshecha y vuelta a registrar no queda
   "sin cerrar".
9. **Estado de la fila**: el turno manda. Turno `ATTENDED` → `ATTENDED`;
   `ABSENT` → `ABSENT`; turno en otro estado (o cita `ARRIVED` sin turno) →
   `UNCLOSED`; cita `ATTENDED` sin turno → `ATTENDED`; si no → `NOT_ARRIVED`.
10. **Cierre sin confirmar**: turno `ATTENDED` con `autoClosed = true` que el
    médico no corrigió. `closedBy = system:end-of-day` → `END_OF_DAY`; si no
    → `NEXT` (lo cerró el siguiente llamado). El `status` sigue `ATTENDED`
    (así se cuenta); esto solo dice cómo mostrarlo.
11. **Cada paciente cuenta una vez, al médico que lo atendió**: cada turno vivo
    (no cancelado) con médico es paciente de ESE médico, tenga o no cita suya
    (movido o sin cita → suma en `moved`); cada cita sin turno vivo es paciente
    de su médico. Siempre `scheduled = attended + absent + notArrived +
    unclosed`.
12. El filtro `status` recorta **solo la pestaña Citas**; los médicos por día
    se cuentan sobre el día completo (si no, "citados" diría menos de los que
    hubo). `professionalId` y `serviceId` filtran las dos.
13. **Rellamados** (D3): de los eventos `TURNO_RECUPERADO` del periodo (los
    guarda SPEC-15 con `ticketId` y `consultorio`), ordenados por hora, por
    `ticketId` (el código se repite entre días). Una sola lectura por periodo.

### Reportes

Los turnos del periodo (todos los estados, también cancelados), con los
nombres ya resueltos, más dos resúmenes calculados en el servidor (D2):

| Campo de la fila | De dónde |
| --- | --- |
| `ticketId`, `code`, `date`, `status`, `arrivedAt`, `firstCalledAt`, `servedAt`, `closedAt` | el turno |
| `patient` | `patientName`, o "Sin nombre" |
| `document` | "CC 1234567" (tipo + número de su cita), o "—" sin cita |
| `professional`, `service` | nombres (vigentes o "—") |
| `office` | nombre del consultorio donde lo llamaron, o "Sin llamar" |
| `procedure` | de su cita, o "—" |
| `recalls` | igual que el Historial, o "—" |
| `unconfirmedClose` | igual que el Historial |

14. **Resumen** (`summary`): `total`, `attended`, `absent`, `byStatus` (los 6
    estados) y `averageWaitMin`: promedio de `firstCalledAt − arrivedAt` en
    minutos redondeados, solo de los llamados; `null` si nadie fue llamado
    (no 0).
15. **Por profesional** (`byProfessional`): por médico, las mismas cifras con
    la misma regla del resumen, más `cancelled`, `pending` (en espera,
    llamados o en atención), `attendedPercent`; ordenados por total
    descendente y nombre. Sin médico (no debería haber, no hay ventanilla):
    una fila "Sin profesional" al final.
16. Filtros: `serviceId`, `officeId`, `professionalId`, `status` (uno de los 6)
    y `code` (exacto, sin importar mayúsculas, ≤ 20). Mal formados → 400 "Algún
    filtro no es válido. Revisa el turno, el estado o el servicio." Un id de
    otro negocio no da 404: simplemente no hay filas (es un filtro).
17. Orden de las filas: `date` descendente, luego `arrivedAt` ascendente.
18. Del negocio del token siempre. Turnos de otros negocios jamás.

### Común

19. **Secciones nuevas** en `auth/interfaces/sections.ts`: `history`
    ("Historial de turnos") y `reports` ("Reportes"), grupo "Informes y
    registros", rol ADMIN. Un operador entra solo si se las marcan.
20. **Freno** en `HeavyQueriesService`: tipo `history`, 120 por usuario y 1 200
    por origen por minuto (el del monolito: la pantalla recarga al mover un
    filtro), compartido por las dos rutas. Pasado → 429 con `Retry-After`.
21. **Auditoría**: una consulta de **más de un día** es una extracción de
    datos de pacientes → evento `HISTORICO_CONSULTADO` con sección, periodo,
    filtros, filas y `truncated`. Un solo día no se registra. El PDF se arma con
    la misma respuesta, así que la descarga queda cubierta.
22. Datos purgados (SPEC-10) salen como están (`ANON-…`): no es error.

> Decisión pendiente D1 — **¿Dónde se hace el PDF?**
> (a) **En el navegador, como el monolito** (jsPDF con la respuesta de
> `/reports/tickets` y el logo de `GET /brand/logo/:code`). El backend solo da
> JSON. *Recomendado*: el frontend ya lo tiene hecho, el servidor no carga
> fuentes ni imágenes y no hay dependencia nueva.
> (b) En el servidor (`GET /reports/tickets.pdf`, con pdfkit o similar):
> mismo PDF para todos, pero dependencia nueva y más carga en la VPS.

> Decisión pendiente D2 — **¿Los resúmenes de Reportes, quién los calcula?**
> (a) **El servidor** (`summary` y `byProfessional` en la respuesta).
> *Recomendado*: una sola regla probada aquí, y si la respuesta sale
> `truncated` el resumen igual se puede calcular sobre todo el periodo
> (contando en SQL, no en memoria).
> (b) El navegador, como el monolito: el backend solo da las filas.

> Decisión pendiente D3 — **¿De dónde salen los "rellamados"?**
> (a) **De los eventos `TURNO_RECUPERADO` que ya se guardan** (como el
> monolito). *Recomendado*: no hay tabla nueva y SPEC-15 ya los registra con
> `ticketId` y consultorio. Nuestro backend no tiene "Retroceder", así que la
> marca "(deshecho)" nunca sale. Ojo: si algún día se purgan los eventos, se
> pierde la columna de esos días.
> (b) Una tabla `ticket_recalls` propia: dato de negocio aparte de la
> auditoría, pero más código y sin datos para los días ya pasados.

## Sin cambios / fuera de alcance

- **Histórico** (`/admin/historico`, `/operador/historico`) y **Estadísticas**:
  retiradas en el monolito, siguen fuera.
- Exportar a Excel o CSV (el monolito no lo tiene).
- Gráficas. Tiempo de atención (de llamado a cierre): el monolito no lo
  reporta.
- Tiempo real: estas pantallas no escuchan el canal; recargan al filtrar.
- Nada se escribe: ni turnos, ni citas, ni ajustes.

## Para el frontend

- Menú "Informes y registros": **Historial de turnos** (`history`) y
  **Reportes** (`reports`), según `sections` del usuario.
- Historial: `GET /api/history?from=2026-12-01&to=2026-12-08` → `{ from, to,
  appointments: [...], doctorsByDay: [...], truncated }`. Pestañas Citas y
  Médicos por día; totales del periodo, porcentaje de atendidos (`null` sin
  citados, no 0 %) y "Total del periodo" por médico se suman en pantalla.
  Nombres de médicos, servicios y consultorios: de sus catálogos.
- Reportes: `GET /api/reports/tickets?from=…&to=…` → `{ from, to, rows,
  summary, byProfessional, truncated }`. Periodos rápidos (hoy, ayer, 7 días,
  mes) los arma la pantalla. PDF según D1.
- Errores: 400 (fechas, rango > 92 días, filtros), 403 sin la sección, 429 con
  `Retry-After`.
- Si `truncated`: avisar "Hay más resultados; acota el periodo o filtra".

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/auth/interfaces/sections.ts` | Secciones `history` y `reports` |
| `src/security/heavy-queries.service.ts` | Tipo `history` en el freno |
| `src/history/helpers/period.ts` | Nuevo. Periodo acotado (puro) + pruebas |
| `src/history/helpers/history.ts` | Nuevo. Estado por cita, turno vigente, sin confirmar, médicos por día (puro) + pruebas |
| `src/history/helpers/recalls.ts` | Nuevo. Texto de rellamados (puro) + pruebas |
| `src/history/history.{controller,service,module}.ts` | Nuevo. `GET /history` |
| `src/history/dto/history-query.dto.ts` | Nuevo |
| `src/reports/helpers/report.ts` | Nuevo. Fila, resumen, por profesional (puro) + pruebas |
| `src/reports/reports.{controller,service,module}.ts` | Nuevo. `GET /reports/tickets` |
| `src/reports/dto/report-query.dto.ts` | Nuevo |
| `src/app.module.ts` | Registrar los dos módulos |
| `PRODUCT.md`, `docs/MIGRACION.md` | Historial y Reportes pasan a migrados |
| `docs/prompts/SPEC-27-frontend.md` | Prompt para el frontend |

## Criterios de aceptación

1. Historial sin fechas → ayer; con `from`/`to` válidos → ese periodo.
2. 93 días → 400; `from > to` → 400; fecha mal formada → 400.
3. Cita atendida → `ATTENDED`; llamada y no se presentó → `ABSENT`; con turno
   en espera o llamado → `UNCLOSED`; sin llegada → `NOT_ARRIVED`.
4. Llegada deshecha y vuelta a registrar: manda el turno vigente.
5. Cerrado por "Siguiente" → `unconfirmedClose: NEXT`; por fin de jornada →
   `END_OF_DAY`; corregido a mano → `null`; los tres cuentan como atendidos.
6. Médico con 3 citas suyas + 3 pacientes que le pasaron, los 6 atendidos →
   `scheduled 6, attended 6, moved 3, unclosed 0`; el que los tenía no los
   cuenta. Siempre cuadra `scheduled = attended + absent + notArrived +
   unclosed`.
7. `status=ABSENT` recorta las citas pero no los conteos del médico.
8. Volver a llamar un turno → su fila trae `recalls` con consultorio y hora.
9. Reportes: resumen con `averageWaitMin` contra el primer llamado; sin
   llamados → `null`; por profesional cuadra con el resumen.
10. Filtros de Reportes (servicio, consultorio, médico, estado, código) recortan
    las filas; uno mal formado → 400.
11. Más de 10 000 filas → `truncated: true` con 10 000.
12. Consulta de varios días → `HISTORICO_CONSULTADO` en auditoría; de un día,
    no.
13. Negocio A no ve nada del B; sin sección → 403; pasado el freno → 429.
14. `npm run build`, `npm run lint` y las unitarias sin errores.

## Progreso

- [x] D1–D3 decididas y spec aprobada (2026-12-09: las tres como se recomendaron)
- [x] Secciones y freno
- [x] Helpers puros con pruebas (periodo, historial, rellamados, reporte)
- [x] `GET /history`
- [x] `GET /reports/tickets`
- [x] Verificación en vivo contra la base (con `npm run simular:llamados` para
      tener turnos)
- [x] `PRODUCT.md`, `MIGRACION.md`, prompt del frontend

## Resultado

Verificada el 2026-12-09: **55/55 en vivo** contra la API local (negocio
`prueba`, con los turnos de `npm run simular:llamados` y acciones reales del
médico: "Siguiente" que cierra solo, ausente, atendido a mano) + **15
unitarias** nuevas (`src/history/helpers/history.spec.ts`,
`src/reports/helpers/report.spec.ts`). Suite completa 327/327, build y lint
sin errores.

Probado en vivo: periodo por defecto (ayer / hoy), 92 días sí y 93 no, al
revés, fecha y filtros mal formados (400); estados `ATTENDED`, `ABSENT`,
`UNCLOSED`, `NOT_ARRIVED`; `unconfirmedClose: NEXT`; rellamados; cuadre de
cada médico; `status` que no recorta a los médicos; filtros de médico,
código (sin mayúsculas), estado y consultorio; resumen y por profesional que
suman el total; "Sin llamar"; orden; auditoría solo con varios días (las dos
rutas); otro negocio no ve nada; operador sin sección 403, con `history` 200
en historial y 403 en reportes; super admin 403; freno 429 con
`Retry-After` y por usuario.

Desviaciones y notas:
- **Rellamado en vivo**: a esa hora (21:20) la regla del plazo de SPEC-15
  rechaza volver a llamar una cita de la mañana, así que la lectura se probó
  con un evento `TURNO_RECUPERADO` insertado con la misma forma que guarda
  SPEC-15 (`ticketId`, `consultorio`). El evento real ya se probó en SPEC-15.
- **`END_OF_DAY`**: cubierto por unitarias (el barrido está apagado en dev).
- **`truncated`** con más de 10 000 filas: no se probó en vivo (no hay tantos
  datos); la lógica es la de leer una fila de más.
- `HISTORICO_CONSULTADO` se agregó a la lista blanca de eventos guardados
  (`saved-events.ts`): el monolito lo registraba pero no lo guardaba; la
  regla 21 pide que quede en auditoría.
- `HeavyQueriesService.run` recibe la respuesta opcional para poner
  `Retry-After`. La carga y la purga (SPEC-10) no la pasan todavía: su 429
  sigue sin esa cabecera, como antes.
- Las lecturas del Historial no usan el `limit` de 10 000 en la base sino un
  techo de 40 000 por tabla (como el monolito): el filtro de estado se aplica
  después, y los médicos por día necesitan el día completo.
