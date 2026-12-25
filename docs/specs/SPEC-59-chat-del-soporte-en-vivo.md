# SPEC-59 — El chat del soporte en vivo: escribiendo, en línea y saludo

Estado: implementada (2026-12-25, v1; pedida por el dueño ese día). Alcance: `src/realtime` y `src/support`.
Una columna nueva. Frontend: su SPEC-71.

## Problema

El dueño quiere que el chat del soporte se sienta atendido: ver cuándo la otra persona **está escribiendo**,
cuándo está **en línea**, y que quien escribe reciba enseguida un **saludo corto y formal**, con «buenos
días» o «buenas tardes» según la hora.

## Solución

```
Quien escribe → POST …/tickets/:id/typing ─► LiveSignals ─► canal SSE de la otra persona
Se abre o se cierra un canal ─────────────► LiveSignals ─► support.presence
Ticket nuevo, o primer mensaje del día ───► greet() ─► support_messages (isAutomatic)
```

### Señales, no eventos

`support.typing` y `support.presence` viajan por los canales SSE que ya estaban abiertos, pero no son
eventos: no llevan número, no se guardan y no se repiten al reconectar. Una señal vieja no le sirve a nadie.
Los televisores no las reciben.

| Señal | Datos | Quién la recibe |
| --- | --- | --- |
| `support.typing` | `ticketId`, `person` | De la institución: solo el dueño. Del dueño: quien abrió el ticket y los administradores de esa institución |
| `support.presence` | `person`, `online` | Del dueño: todas las instituciones. De una persona: solo el dueño |

`person` es `support`, `user:<id>` o `doctor:<id>`. Nunca va el texto que se está escribiendo.

### Contrato de API

| Verbo | Ruta | Quién | Respuesta |
| --- | --- | --- | --- |
| POST | `/support/tickets/:id/typing` | Personal | 204; 404 si el ticket no es suyo |
| POST | `/doctor/support/tickets/:id/typing` | Médico | igual |
| POST | `/platform/support/tickets/:id/typing` | SUPER_ADMIN | 204 |

El detalle de un ticket gana `other: { person, online }`: con quién se habla y si está en línea. Cada
mensaje gana `automatic`.

### Modelo de datos

| Tabla | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `support_messages` | `isAutomatic` | bool | De fábrica, `false` |

### Reglas de negocio

1. «En línea» es tener Turnetix abierto, en cualquier pantalla. Al cerrarlo, se espera 10 segundos antes
   de decir que salió: recargar la página o un corte corto no lo sacan.
2. El dueño ve quién está en línea; una institución solo ve si el soporte lo está, nunca a sus compañeros.
3. En un ticket cerrado no se avisa que escriben.
4. **Saludo:** al abrir un ticket, y con el primer mensaje de cada día en uno que sigue abierto. No en cada
   mensaje. Antes de las 12:00, «buenos días»; hasta las 7:00 p. m., «buenas tardes»; después, «buenas
   noches». Hora de Colombia.
5. En jornada: «Hola, buenas tardes. Gracias por escribirnos. En un momento uno de nuestros ingenieros te
   responde.» Con el soporte cerrado y `acceptsOffHours`, dice que quedó guardado y cuándo se vuelve.
6. El saludo no cuenta como respuesta: no cambia el último mensaje de la lista ni los no leídos.

## Fuera de alcance

- «Visto» por mensaje, y la última hora en que alguien estuvo en línea.
- Cambiar el texto del saludo desde el panel.
- Varios procesos de la API: la presencia vive en la memoria de uno solo, como el resto del tiempo real.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/realtime/helpers/live-signals.ts` | Nuevo. Quién escucha, quién está en línea y a quién le llega cada señal |
| `src/realtime/interfaces/realtime-event.ts`, `realtime.service.ts` | Señales sin número ni repetición |
| `src/support/helpers/support-greeting.ts` | Nuevo. El texto del saludo y cuándo va |
| `src/support/support.service.ts` y los tres controladores | `typing`, `other` y el saludo |
| `scripts/sql/spec59-chat-del-soporte.sql` | Fuera de dev, antes de desplegar |

## Criterios de aceptación

1. Lo que escribe una persona solo lo sabe la otra parte de ese ticket.
2. Un ticket ajeno o de otra institución: 404. Sin sesión, 401. Un administrador en la ruta del dueño, 403.
3. Un corte de 3 segundos no saca de línea; a los 10, sí.
4. El saludo sale una vez por ticket y día, después de lo que escribió la persona.
5. `npm run build` y `npm run lint` sin errores.

## Progreso

- [x] Señales y presencia, con sus pruebas
- [x] Rutas `typing`, `other` en el detalle y `automatic` en los mensajes
- [x] Saludo, con sus pruebas
- [x] Verificación en vivo

## Resultado

31 comprobaciones contra la API en una copia de la base, con seis personas conectadas a la vez (dueño,
administrador, dos de admisiones, portero y médico, más otra institución), y el recorrido en Chrome del
frontend. Al cerrar el navegador, la persona sale de línea a los 10,4 segundos. 629 unitarias.
