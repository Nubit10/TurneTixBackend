# SPEC-58 — El dueño fija el horario del soporte y ningún ticket se queda sin aviso

Estado: implementada (2026-12-25, v2; pedida por el dueño ese día). Alcance: `src/support` y `src/push`.
Una tabla nueva. Frontend: su SPEC-70. Cambia de la SPEC-55 la sección «Jornadas» y el sonido del aviso.

**v2 (2026-12-25):** el dueño prefiere cerrar el soporte fuera de servicio «para no saturarlo» y que diga
qué día se vuelve. Fuera de horario ya no entran tickets ni mensajes, salvo que él lo permita.

## Problema

1. El horario de atención estaba escrito en el código (lunes a viernes, 8 a 12 y 2 a 6, sin festivos).
   El dueño quiere decidir **hasta qué hora se atiende** y **qué días se cierra** sin pedir un cambio.
2. «Me tiene que llegar una notificación siempre». El aviso por ticket ya existía, con tres huecos:
   - si Google, Apple o Microsoft fallaban un momento, el aviso se perdía: no se reintentaba;
   - con el equipo apagado más de 24 horas (un fin de semana) el aviso caducaba;
   - fuera de horario llegaba sin sonido, y eso no lo había pedido el dueño.

## Solución

```
Dueño → PUT /api/platform/support/hours → support_hours (una fila)
                                             └─► supportSchedule(horario, ahora) → pausa, textos y avisos
```

El estado de un ticket (abierto o en pausa) se sigue **calculando con el reloj**: cambiar el horario
tiene efecto en el acto, sin tareas programadas.

### Qué manda en cada día

1. Un **día especial**: cerrado, o con otras horas.
2. Un **festivo de Colombia**, si el dueño cierra en festivos.
3. El horario de **ese día de la semana**.

Así, un día especial con horas abre también en un festivo.

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `support_hours` | `id` | int | Siempre 1 |
| | `week` | jsonb | `[{ day, shifts: [{ from, to }] }]`; `day` de 0 (domingo) a 6; el que falta está cerrado |
| | `closedOnHolidays` | bool | |
| | `specialDays` | jsonb | `[{ from, to, shifts, note }]`; `shifts` vacío = cerrado |
| | `ringOffHours` | bool | Los avisos suenan también fuera de horario |
| | `acceptsOffHours` | bool | v2. Recibir tickets y mensajes fuera de servicio. De fábrica, `false` |
| | `updatedAt` | timestamptz | |

Sin fila rige el horario de partida: el que ya había, con los avisos sonando siempre.

### Contrato de API

| Verbo | Ruta | Quién | Cuerpo | Respuesta |
| --- | --- | --- | --- | --- |
| GET | `/platform/support/hours` | SUPER_ADMIN | — | `{ week, closedOnHolidays, specialDays, ringOffHours, acceptsOffHours, schedule }` |
| PUT | `/platform/support/hours` | igual | `{ week, closedOnHolidays, specialDays, ringOffHours, acceptsOffHours }` | igual |

`schedule`, que ya iba en todas las respuestas del soporte, gana tres campos:

- `closure`: `{ note }` si hoy está cerrado por un día especial; si no, `null`.
- `upcoming`: el próximo día especial, ya en texto, desde 15 días antes («El jueves 31 de diciembre no
  atendemos (Fin de año).»); si no, `null`.
- `receiving` (v2): si ahora mismo entran tickets y mensajes (en jornada, o `acceptsOffHours`).

v2: abrir un ticket, o escribir en uno sin prioridad, cuando no se recibe: **409** con
`code: 'support_off_hours'` y un `message` listo para mostrar («No estamos en servicio (Navidad).
Volvemos el lunes 28 de diciembre a las 8:00 a. m.»).

`opensAt` puede ser `null` si no hay ninguna apertura en los próximos dos años.

### Reglas de negocio

1. Hasta 3 tramos por día. Cada uno termina después de empezar y no se cruza con otro del mismo día.
2. Tiene que quedar al menos un día de la semana con horario. Para cerrar unos días están los especiales.
3. Un día especial es una fecha o un rango de hasta 366 días. Dos no se pueden cruzar. Hasta 60.
4. Los días especiales que ya pasaron se quitan solos.
5. Cambiar el horario queda en los eventos de seguridad (`HORARIO_DE_SOPORTE_ACTUALIZADO`).
6. **Un aviso por cada ticket nuevo, siempre.** Lo que falla por un momento (sin red, 429 o 5xx) se
   intenta hasta 3 veces; con el equipo apagado, espera una semana.
7. Los avisos suenan a toda hora. Con `ringOffHours` apagado, los de fuera de horario llegan sin
   sonido, salvo los de prioridad.
8. **Fuera de servicio no entran tickets ni mensajes** (v2), salvo con `acceptsOffHours`. Un ticket con
   prioridad sigue abierto en los dos sentidos. Lo revisa el servidor, no solo la pantalla: un ticket
   enviado justo al cerrar también recibe el 409.

## Sin cambios / fuera de alcance

- Horarios distintos por cliente o por plan. Avisos por correo o WhatsApp.
- El horario se consulta cada minuto en las pantallas abiertas; no hay un evento en vivo para él.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/support/helpers/support-hours.ts` | El horario entra como dato; textos, validación y próxima apertura |
| `src/support/support-hours.service.ts` | Nuevo. Leer y guardar |
| `src/support/entities/support-hours.entity.ts`, `dto/support-hours.dto.ts` | Nuevos |
| `src/support/support.service.ts`, `helpers/ticket-notice.ts` | Usan el horario guardado |
| `src/push/push.service.ts` | Reintentos y espera de una semana |
| `scripts/sql/spec58-horario-de-soporte.sql` | Fuera de dev, antes de desplegar |

## Criterios de aceptación

1. Cambiar la hora de cierre pausa o reabre los tickets sin reiniciar nada.
2. Un día especial cerrado pausa los tickets, dice el motivo y cuándo se vuelve.
3. Horas cruzadas, fechas imposibles o una semana vacía: 400 con el motivo.
4. Solo el SUPER_ADMIN lee o cambia el horario: 401 y 403 para los demás.
5. Un ticket nuevo de cada rol manda su aviso; un fallo pasajero no lo pierde.
6. `npm run build` y `npm run lint` sin errores.

## Progreso

- [x] Horario como dato, con sus pruebas
- [x] Tabla, servicio y rutas
- [x] Avisos: reintentos, espera y sonido
- [x] Verificación en vivo
- [ ] Un aviso real en el celular del dueño (necesita HTTPS)

## Resultado

Probada en vivo contra la base local, un festivo (25-dic-2026). El horario: 28 comprobaciones (15 cuerpos
inválidos dan 400 con el motivo; los demás roles, 401 o 403). Los tickets: 24, abriendo uno con cada rol;
cambiar el horario pausa o reabre sin reiniciar. Los avisos: un Chrome real suscrito a Google recibió y
mostró cada ticket nuevo entre 0,2 y 0,7 segundos después, con otra página abierta y también fuera de
horario con `ringOffHours` apagado. Los reintentos están probados con pruebas unitarias, no con una caída
real de Google. 619 unitarias.

v2, en una copia de la base: con el soporte cerrado, los cuatro roles reciben 409 con el motivo y el día en
que se vuelve; el de prioridad sigue; con `acceptsOffHours` el ticket se guarda. 629 unitarias. Fuera de dev, antes de desplegar: `scripts/sql/spec58-horario-de-soporte.sql`.
