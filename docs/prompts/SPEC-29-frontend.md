# Prompt para el frontend — SPEC-29: Estadísticas

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Añade una pantalla de **solo consulta** del administrador: **Estadísticas**
(sección `statistics`), en el grupo del menú **"Informes y registros"**, junto
a Historial de turnos y Reportes. Responde "¿cómo está funcionando la
atención?": cuánto espera la gente, cuánto dura la consulta, cuántos citados
no llegan, qué servicio o médico se atrasa y a qué horas se llena la sala.

Muéstrala solo si el usuario tiene `statistics` en `sections` (el
administrador la tiene siempre; a un operador hay que marcársela en Usuarios).

**URL base de la API:** `https://49ca-2803-b2a0-82-185d-3db8-fb9b-740c-5c40.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1` y el `Authorization: Bearer`.
Los errores traen `message` en español: muéstralo tal cual.

## 1. La ruta

`GET /api/statistics?from=AAAA-MM-DD&to=AAAA-MM-DD&serviceId=<uuid>&professionalId=<uuid>`

- Todo es opcional. **Sin fechas → hoy.** Máximo **92 días** (ambos
  incluidos). Periodos rápidos (los arma la pantalla): Hoy, Ayer, Últimos 7
  días, Este mes, Personalizado.
- Filtros: servicio (`GET /api/services`) y profesional
  (`GET /api/professionals`). Recortan toda la respuesta.
- La respuesta **no tiene datos de pacientes**: solo cifras.
- No escucha el canal en vivo: recarga al cambiar un filtro (con un pequeño
  retardo). Si quieres que "Hoy" se actualice solo, recarga como mucho cada
  30–60 s.

Errores: `400` (fecha mal escrita, más de 92 días, desde > hasta, uuid
inválido), `403` (sin la sección), `429` con cabecera `Retry-After`
(segundos): demasiadas consultas seguidas (60 por minuto); espera y
reintenta.

## 2. La respuesta

```jsonc
{
  "period": { "from": "2026-12-01", "to": "2026-12-10", "days": 10 },
  "total": {                 // "Indicadores" (el mismo bloque en byService y byProfessional)
    "tickets": 30,           // turnos (sin cancelados) = attended + absent + pending
    "attended": 11,          // incluye los cerrados sin confirmar
    "absent": 6,             // llegó y no respondió al llamado
    "pending": 13,           // aún en la sala (WAITING, CALLED, IN_SERVICE)
    "cancelled": 0,          // llegadas deshechas (aparte)
    "autoClosed": 2,         // atendidos que el médico no confirmó
    "appointments": 240,     // citas agendadas (sin canceladas)
    "noShows": 218,          // citados que no llegaron y cuya hora ya pasó
    "noShowPercent": 90.8,   // noShows / appointments, o null
    "attendedPercent": 64.7, // attended / (attended + absent), o null
    "waitMin":    { "avg": 14.2, "median": 11, "p90": 31, "samples": 17 },
    "serviceMin": { "avg": 12.7, "median": 10, "p90": 24, "samples": 9 }
  },
  "byService":      [ { "serviceId": "…", "name": "Consulta externa", /* …Indicadores */ } ],
  "byProfessional": [ { "professionalId": "…", "name": "Dra. Pérez", /* …Indicadores */ } ],
  "byCounterUser":  [ { "userId": "…", "name": "Ana Gómez", "tickets": 5, "attended": 3,
                        "absent": 2, "attendedPercent": 60, "waitMin": {…}, "serviceMin": {…} } ],
  "byDay":  [ { "date": "2026-12-01", "tickets": 0, "attended": 0, "noShows": 0, "waitAvgMin": null } ],
  "byHour": [ { "hour": 7, "arrivals": 12, "waitAvgMin": 18.5 } ]
}
```

Qué significa cada tiempo (ponlo en un "?" junto a cada tarjeta):
- **Espera**: de la llegada del paciente al **primer** llamado (repetir el
  llamado no la alarga).
- **Atención**: del primer llamado al cierre, solo atendidos y **sin** los
  cerrados sin confirmar (su hora de cierre no es la del fin de la consulta).
- `avg` con un decimal; `median` y `p90` en minutos enteros ("9 de cada 10
  esperaron menos de 31 min"). `samples`: sobre cuántos turnos.

Reglas de pantalla:
- `null` se muestra **"—"**, nunca "0 min" ni "0 %".
- Si `samples` < 5: rótulo pequeño "muestra pequeña" junto al tiempo.
- `autoClosed` > 0: aviso suave "N atenciones no se confirmaron: el tiempo
  de atención no las incluye".
- `byDay` trae **todos** los días del periodo (también los vacíos): úsalo
  tal cual para la gráfica de líneas (turnos y atendidos; espera en un eje
  aparte). Con un solo día, no muestres la gráfica.
- `byHour` trae solo las horas con llegadas (0–23, hora local del negocio):
  barras de llegadas y la espera promedio encima. Rellena las horas vacías
  entre la primera y la última con 0.
- `byService` y `byProfessional`: tablas ordenadas como llegan (más turnos
  primero). Columnas: nombre, turnos, atendidos, ausentes, % atendidos,
  inasistencia (`noShows` y `noShowPercent`), espera prom., atención prom.
- `byCounterUser`: tabla "Ventanilla" (quien cerró el turno); ocúltala si
  viene vacía. `byProfessional` no trae ventanilla.
- Un nombre "—" es un servicio o médico borrado.

## 3. Prueba final

1. Entra como `admin.prueba`, abre Estadísticas: carga **hoy**.
2. Periodo `2026-12-01` a `2026-12-10`: la gráfica muestra 10 días, con días
   en cero; hay cifras por servicio (Consulta externa, Odontología, Caja
   PMEK), varios médicos y la tabla de Ventanilla.
3. Filtra por Consulta externa: las tarjetas cambian y la tabla de
   Ventanilla desaparece si no tiene turnos.
4. Pide 2026-01-01 a 2026-04-03 (93 días): se ve el mensaje de error del
   servidor.
5. Un operador sin la sección no ve la opción en el menú (y la ruta da 403).
