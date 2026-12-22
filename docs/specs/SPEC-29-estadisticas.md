# SPEC-29 — Estadísticas: cómo está funcionando la atención

Estado: verificada (2026-12-10, v1; aprobada con D1–D3 como se recomendaron). Alcance: una pantalla de solo consulta del
administrador, **Estadísticas**, con su sección nueva (`statistics`), su ruta
`GET /api/statistics` y su freno. Solo cifras agregadas: ninguna fila de
paciente. No toca cómo se llaman ni se cierran los turnos, ni Historial ni
Reportes (SPEC-27).

Fuente en el monolito (retirada del menú, ver abajo):
- `app/api/turnos/estadisticas/route.ts`, `lib/turnos/estadisticas.ts`
  (`resumir`, `promedioMinutos`), `prisma-repository.ts → estadisticas()`,
  tipos `EstadisticasServicio` y `EstadisticasDia` en `lib/turnos/types.ts`.
- Pantalla `app/admin/estadisticas/EstadisticasClient.tsx`.
- Pruebas: `tests/administracion.test.mjs` ("las estadisticas cuentan
  generados, atendidos, ausentes y tiempos", "un dia sin turnos devuelve el
  resumen en cero", "cuentan el dia en hora Colombia, no en UTC").
- Freno: `lib/seguridad/freno-consultas.ts` (`estadisticas`: 60 por usuario y
  600 por origen por minuto).

## Problema

El administrador ve qué pasó paciente por paciente (Historial, Reportes),
pero no puede responder de un vistazo **cómo va la atención**: cuánto espera
la gente, cuánto dura una consulta, qué servicio se atrasa, cuántos citados
no llegan, a qué horas se llena la sala. Reportes da conteos por médico y la
espera promedio (SPEC-27), pero no tiempos de atención, inasistencia, cifras
por servicio ni por ventanilla, ni la evolución día a día.

En el monolito existe la pantalla, pero el hospital la **retiró del menú**
(`docs/ALCANCE.md`): "está sin definir de dónde salen esos datos y con qué
criterio se agregan; publicar unas estadísticas que nadie ha validado es peor
que no publicarlas". Por eso esta spec **escribe el criterio de cada cifra**
(reglas 4 a 13) para que el dueño lo valide antes de aprobar. Lo que diga esta
spec es la definición; la pantalla solo lo pinta.

## Solución

```
Estadísticas → GET /api/statistics?from&to&serviceId&professionalId
              → StatisticsService
                  ├─ SQL agregado sobre tickets del periodo (COUNT, AVG, FILTER)
                  └─ SQL agregado sobre appointments del periodo (inasistencia)
              → { period, total, byService, byProfessional, byCounterUser,
                  byDay, byHour }
```

Todo se cuenta **en la base** (`GROUP BY`), no trayendo filas a memoria: un
trimestre de un negocio grande son decenas de miles de turnos, y no hay techo
de filas que cortar (la respuesta es de tamaño fijo).

### Contrato de API

| Verbo | Ruta | Rol | Query | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| GET | `/api/statistics` | sección `statistics` | `from`, `to` (`AAAA-MM-DD`), `serviceId?`, `professionalId?` (uuid) | ver abajo | 400 fecha/periodo/filtro, 401, 403, 429 con `Retry-After` |

```jsonc
{
  "period": { "from": "2026-12-01", "to": "2026-12-09", "days": 9 },
  "total": {                       // un bloque "Indicadores" (regla 4)
    "tickets": 412,                // turnos generados (no cancelados)
    "attended": 371,
    "absent": 18,
    "pending": 0,                  // aún en la sala (hoy)
    "cancelled": 6,
    "autoClosed": 23,              // cerrados sin confirmar (regla 9)
    "appointments": 450,           // citas agendadas (no canceladas)
    "noShows": 41,                 // citados que no llegaron (regla 8)
    "noShowPercent": 9.1,
    "attendedPercent": 90.0,
    "waitMin":    { "avg": 14.2, "median": 11, "p90": 31, "samples": 389 },
    "serviceMin": { "avg": 12.7, "median": 10, "p90": 24, "samples": 348 }
  },
  "byService":      [ { "serviceId": "…", "name": "Medicina general", …Indicadores } ],
  "byProfessional": [ { "professionalId": "…", "name": "Dra. Pérez", …Indicadores } ],
  "byCounterUser":  [ { "userId": "…", "name": "Ana Gómez", "tickets": 43, "attended": 40, "absent": 3, "attendedPercent": 93.0, "waitMin": {…}, "serviceMin": {…} } ],
  "byDay":  [ { "date": "2026-12-01", "tickets": 51, "attended": 46, "noShows": 4, "waitAvgMin": 13.5 } ],
  "byHour": [ { "hour": 7, "arrivals": 38, "waitAvgMin": 18.0 } ]   // D3
}
```

### Reglas de negocio

**Periodo y filtros**

1. El periodo es el de SPEC-27 (`src/history/helpers/period.ts`, se reusa tal
   cual): fechas en la zona del negocio, mismos mensajes, **≤ 92 días**,
   `from > to` → 400. Sin fechas → **hoy** (D1). Hoy se puede pedir: la
   jornada en curso.
2. Filtros `serviceId` y `professionalId`: mal formados → 400 "Algún filtro
   no es válido. Revisa el servicio o el profesional." Un id de otro negocio
   no da 404: simplemente todo sale en cero (es un filtro, como Reportes).
3. Del negocio del token siempre.

**Qué cuenta cada cifra** (el criterio que el monolito no llegó a validar)

4. `tickets`: turnos del periodo que **no** están `CANCELLED`, de cita y de
   ventanilla. `cancelled` va aparte (una llegada deshecha no es un paciente).
   Siempre `tickets = attended + absent + pending`, con `pending` = `WAITING`,
   `CALLED` o `IN_SERVICE` (solo puede haber en el día de hoy; los días
   pasados los cierra SPEC-16).
5. `attended`: turnos `ATTENDED`, **incluidos** los cerrados sin confirmar
   (así los cuenta Reportes; regla 9 dice cuántos son).
6. `absent`: turnos `ABSENT` (llegó y no respondió al llamado). No es lo mismo
   que la inasistencia.
7. `appointments`: citas del periodo que no están `CANCELLED`.
8. `noShows` (inasistencia): citas `SCHEDULED` (nunca registraron llegada)
   **cuya hora ya pasó**. A media mañana no cuenta a los de la tarde, que aún
   no llegan (regla del monolito). `noShowPercent = noShows / appointments`.
9. `autoClosed`: turnos `ATTENDED` con `autoClosed = true` (los cerró el
   siguiente llamado o el fin de jornada sin que el médico lo confirmara).
   Un número alto avisa que en ese servicio no se cierra la atención.
10. `attendedPercent = attended / (attended + absent)`, sobre los cerrados.
11. **Espera** (`waitMin`): `firstCalledAt − arrivedAt` de los turnos que
    fueron llamados. Contra el **primer** llamado (repetir el llamado no la
    alarga, regla del monolito). Sin ninguno → `null`, nunca 0.
12. **Atención** (`serviceMin`): `closedAt − firstCalledAt` de los turnos
    `ATTENDED`, **sin** los cerrados sin confirmar (D2): su `closedAt` es la
    hora del siguiente llamado o del fin de jornada, no del fin de la
    consulta. Sin ninguno → `null`.
13. Tiempos en minutos con un decimal (`avg`) y enteros (`median`, `p90`,
    con `percentile_cont` de Postgres); `samples` dice sobre cuántos turnos
    se calculó, para que la pantalla avise si la muestra es chica.

**Agrupaciones**

14. `byService`: todos los servicios del negocio con actividad en el periodo,
    ordenados por `tickets` desc. y nombre. Los indicadores completos.
15. `byProfessional`: por el médico **del turno** (el que atendió), no el de
    la cita, como SPEC-27 regla 11. La inasistencia va al médico de la cita.
    Ventanilla no aparece aquí.
16. `byCounterUser`: turnos de ventanilla (`professionalId` nulo, SPEC-28)
    por el funcionario que **los cerró** (`closedBy`), y si no hay, el que los
    llamó (`calledBy`). Los cerrados por el sistema no se le apuntan a nadie
    (regla del monolito). Sin ventanilla en el periodo → `[]`.
17. `byDay`: una fila por día del periodo, también los días sin turnos (en
    cero), para que la gráfica no salte días.
18. `byHour` (D3): llegadas (`arrivedAt`) y espera promedio por hora local
    del día (0–23), solo las horas con llegadas.
19. Los nombres son los vigentes; un servicio o médico borrado sale como
    "—" (como Reportes).

**Común**

20. **Sección nueva** `statistics` ("Estadísticas"), grupo "Informes y
    registros", rol ADMIN. Un operador entra solo si se la marcan.
21. **Freno**: tipo nuevo `statistics` en `HeavyQueriesService`, 60 por
    usuario y 600 por origen por minuto (los del monolito). Pasado → 429 con
    `Retry-After`.
22. **Sin evento de auditoría**: la respuesta no lleva un solo dato de
    paciente (ni nombre, ni documento, ni código de turno). Por eso tampoco
    hay `HISTORICO_CONSULTADO`.
23. Solo lectura. Sin tiempo real: la pantalla recarga al filtrar (y, si
    quiere, al recibir `queue.changed` por el canal que ya tiene).

> Decisión pendiente D1 — **¿Un día o un periodo?**
> (a) **Periodo de hasta 92 días** (como Reportes), con `byDay` para ver la
> evolución. *Recomendado*: "¿cómo nos fue este mes?" es la pregunta normal,
> y un solo día es el caso `from = to`.
> (b) Un solo día, como el monolito (`?fecha=`). Más simple, pero para ver
> una semana hay que pedir 7 veces.

> Decisión pendiente D2 — **¿Los cerrados sin confirmar entran en el tiempo
> de atención?**
> (a) **No** (regla 12). *Recomendado*: su hora de cierre es la del siguiente
> llamado o la del fin de jornada; meterlos infla el promedio (un turno
> cerrado por el barrido de la noche "duró" horas). Siguen contando como
> atendidos y se ven en `autoClosed`.
> (b) Sí, como el monolito (no los distinguía al medir).

> Decisión pendiente D3 — **¿Incluir el reparto por hora del día
> (`byHour`)?**
> (a) **Sí**. *Recomendado*: es lo que permite decidir a qué hora poner más
> personal, y sale de la misma consulta (un `GROUP BY` más).
> (b) No: solo lo que tenía el monolito (total, por servicio, por
> funcionario) más `byDay` y `byProfessional`.

## Sin cambios / fuera de alcance

- **Histórico** (`/admin/historico`): sigue fuera; Historial y Reportes ya
  cubren la consulta por paciente.
- Exportar a PDF/Excel las estadísticas (se puede pedir después; el frontend
  puede imprimir la pantalla).
- Comparar con el periodo anterior, metas o alertas.
- Guardar resúmenes por día en una tabla (se calcula al vuelo; si un negocio
  grande lo hace lento, se decide entonces).
- Las gráficas las dibuja el frontend.

## Para el frontend

- Menú "Informes y registros": **Estadísticas** (`statistics`), según
  `sections` del usuario.
- `GET /api/statistics?from&to&serviceId&professionalId`. Periodos rápidos
  (hoy, ayer, 7 días, este mes) como en Reportes.
- Tarjetas con `total`; gráfica de líneas con `byDay`; barras con `byHour`;
  tablas `byService`, `byProfessional`, `byCounterUser`. `null` se muestra
  "—", no "0 min". Con `samples` < 5, avisar "muestra pequeña".
- Se entrega el prompt `docs/prompts/SPEC-29-frontend.md` al verificar.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/statistics/statistics.module.ts` | Nuevo (`nest g resource statistics --no-spec`, solo GET) |
| `src/statistics/statistics.controller.ts` | `GET /statistics`, `@RequireSection('statistics')`, freno |
| `src/statistics/statistics.service.ts` | Consultas agregadas (tickets y appointments) |
| `src/statistics/dto/statistics-query.dto.ts` | `from`, `to`, `serviceId`, `professionalId` |
| `src/statistics/helpers/indicators.ts` | Funciones puras: porcentajes, redondeos, `null`, días en cero, quién cuenta en ventanilla |
| `src/statistics/helpers/indicators.spec.ts` | Unitarias |
| `src/auth/interfaces/sections.ts` | Sección `statistics` |
| `src/security/heavy-queries.service.ts` | Tipo `statistics` (60/600 por minuto) |
| `src/app.module.ts` | Importa `StatisticsModule` |
| `PRODUCT.md`, `docs/MIGRACION.md` | Estadísticas sale de "fuera de alcance" |

## Criterios de aceptación

1. Día con datos conocidos (turnos de cita y ventanilla, uno ausente, uno
   cancelado, uno cerrado sin confirmar, una cita sin llegada ya pasada y otra
   futura): cada cifra de `total` coincide con la regla que la define, y
   `tickets = attended + absent + pending`.
2. La espera usa el primer llamado: repetir el llamado no la cambia.
3. El cerrado sin confirmar cuenta en `attended` y `autoClosed`, no en
   `serviceMin`.
4. La cita futura no cuenta como inasistencia; la pasada sí.
5. Día sin turnos: todo en 0, tiempos `null`, listas vacías, `byDay` con el
   día en cero.
6. Un turno de las 21:30 hora local cuenta en su día local, no en el UTC.
7. Periodo de 9 días: `byDay` trae los 9; 93 días → 400; `from > to` → 400.
8. Filtros: `serviceId`/`professionalId` recortan todo; uuid mal formado →
   400; id de otro negocio → todo en cero.
9. `byCounterUser` cuenta a quien cerró; el cierre del sistema no se apunta.
10. Otro negocio jamás aparece; sin la sección → 403; freno → 429 con
    `Retry-After`.
11. La respuesta no contiene nombres ni documentos de pacientes.
12. `npm run build`, `npm run lint` y las unitarias sin errores.

## Progreso

- [x] Aprobación del dueño (D1–D3: periodo, atención sin cierres sin confirmar, `byHour`)
- [x] Sección `statistics` y freno `statistics`
- [x] DTO y periodo (reusar `period.ts`)
- [x] Helpers puros + unitarias
- [x] Consultas agregadas (total, por servicio, profesional, funcionario, día, hora)
- [x] Build y lint
- [x] Verificación en vivo (criterios 1–11)
- [x] `PRODUCT.md`, `docs/MIGRACION.md` y prompt del frontend

## Resultado

Verificada el 2026-12-10 contra la API real (negocio `prueba`, periodo
2026-12-01 a 2026-12-10: 30 turnos de cita y de ventanilla, 2 cerrados sin
confirmar, 218 citas sin llegada).

- **56/56 en vivo**. Un script recalcula en JS, desde las filas crudas de la
  base, cada cifra de `total`, `byService` (3), `byProfessional` (18),
  `byDay`, `byHour` (hora local) y `byCounterUser`, y las compara con la
  respuesta: todas coinciden (criterios 1, 3, 5–7, 9). Además: la cita de
  mañana suma a `appointments` y no a `noShows`, y al cancelarla deja de
  contar (criterio 4); filtros, uuid mal formado (400), id de otro negocio
  (todo en cero), periodo (hoy por defecto, 92 → 200, 93 → 400, desde >
  hasta → 400), 401, 403 del operador sin la sección y 200 con ella, el otro
  negocio solo ve lo suyo, sin nombres/documentos/códigos en la respuesta, y
  el freno (429 con `Retry-After`) (criterios 8, 10, 11).
- **7 unitarias** (`helpers/indicators.spec.ts`); 341 en total, build y lint
  limpios.
- Criterio 2 (primer llamado): la espera usa `firstCalledAt`, que no cambia
  al repetir; en los datos hay 2 turnos con llamado repetido y el recálculo
  con `firstCalledAt` coincide.
- Desviación menor del contrato: `byCounterUser` trae también `tickets` y
  `attendedPercent` (el ejemplo se corrigió).
- Datos de prueba que quedan en `prueba`: dos operadores
  `verif29.sin.*` (sección `history`) y `verif29.con.*` (`statistics`), y una
  cita cancelada "Prueba SPEC29 futura" de mañana.
