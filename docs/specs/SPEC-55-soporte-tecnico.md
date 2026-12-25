# SPEC-55 — Soporte técnico: tickets, y avisos al dueño en la web y en el celular

Estado: implementada (2026-12-24, v2; falta un aviso real en el celular, que necesita HTTPS; pedida por el dueño ese día: «Quiero que construyas eso»). Alcance:
módulos nuevos `src/support` y `src/push`, cuatro tablas nuevas, un aviso nuevo en el canal en vivo,
y el municipio en `businesses`. Frontend: su SPEC-66.

> v2, el mismo día y antes de publicarse: el dueño pidió que cada solicitud sea un **ticket** con
> historial, que se sepa el rol, el nombre, la institución y el municipio, y que el aviso llegue
> también al celular.

## Problema

Cuando algo falla en una institución, no hay dónde avisar. El dueño quiere que **todos los usuarios**
de Turnetix puedan abrir un ticket con fotos, videos y archivos, que le llegue a él (el
superadministrador) sin tener la página abierta, y que se atienda por jornadas.

## Solución

```
Usuario o médico → POST /api/support/tickets → support_tickets + support_messages
                                                  ├─► support.changed  → la web del dueño y la de esa persona
                                                  └─► Web Push         → el celular y el computador del dueño
```

### Avisos sin cargar el servidor

**Web Push**, el sistema de avisos de los navegadores: el servidor hace una sola petición corta por
ticket y Google, Apple, Mozilla o Microsoft despiertan el teléfono. No hay consultas repetidas ni
una conexión abierta. Funciona con Turnetix agregado a la pantalla de inicio (en iPhone es
obligatorio, desde iOS 16.4).

- El contenido va cifrado de extremo a extremo (RFC 8291): esas empresas no lo leen. Aun así no lleva
  el texto del ticket, que puede nombrar a un paciente: solo el número, el tema, la institución, el
  municipio, la persona y su rol.
- Un aviso por ticket nuevo. Si el cliente escribe varias veces seguidas en el mismo ticket, uno solo
  hasta que el dueño lo lea.
- Fuera de la jornada, el aviso llega sin sonido, salvo que el ticket tenga prioridad.
- Las llaves (VAPID) las crea el servidor la primera vez y quedan cifradas en la base: no hay nada que
  configurar.

### Jornadas

> Desde la SPEC-58 el horario lo fija el dueño en su panel, y los avisos suenan a toda hora salvo que él
> lo apague. Lo de abajo es el horario de partida.

De lunes a viernes, de 8:00 a. m. a 12:00 m. y de 2:00 p. m. a 6:00 p. m., hora de Colombia, salvo
festivos (`helpers/support-hours.ts`, un solo lugar).

| Momento | Ticket sin prioridad | Ticket con prioridad |
| --- | --- | --- |
| En jornada | Abierto (`open`) | Abierto |
| Fuera de jornada | En pausa (`paused`): el dueño no responde; lo que escriba el cliente se guarda | Sigue abierto |
| Al empezar la jornada | Vuelve a estar abierto, con todo lo escrito | Abierto |

La pausa **se calcula con el reloj**, no se guarda: no depende de una tarea programada ni de que el
servidor estuviera encendido a las 12.

### Modelo de datos

| Tabla | Campos |
| --- | --- |
| `support_tickets` | `number` (consecutivo), `businessId`, `userId` o `professionalId`, `requesterName`, `requesterRole`, `topic`, `status` (`OPEN`, `CLOSED`), `isPriority`, `unreadBySupport`, `unreadByRequester`, `lastText`, `lastFromSupport`, `lastMessageAt`, `closedAt`, `closedBy` |
| `support_messages` | `ticketId`, `fromSupport`, `authorName`, `text`, `fileName`, `fileKind`, `fileType`, `fileBytes`, `storedAs`, `fileDeletedAt` |
| `push_keys` | Una sola fila: `publicKey` y `privateKey` cifrada |
| `push_subscriptions` | `userId`, `endpoint`, `p256dh`, `auth`, `device`, `site`, `lastSentAt` |
| `businesses` | Nuevos `city` y `department` |

### Contrato de API

| Verbo | Ruta | Quién | Cuerpo | Respuesta |
| --- | --- | --- | --- | --- |
| GET | `/support/summary` | ADMIN, ADMISSIONS, PORTER | — | `{ schedule, unread, open }` |
| GET | `/support/tickets?scope=mine\|all&limit=&offset=` | igual; `all` solo cuenta para ADMIN | — | `{ schedule, limits, total, items }` |
| POST | `/support/tickets` | igual | `multipart`: `topic`, `text`, `file?` | 201 `{ schedule, limits, ticket }` |
| GET | `/support/tickets/:id` | igual | — | `{ schedule, limits, ticket }` |
| POST | `/support/tickets/:id/messages` | igual | `multipart`: `text?`, `file?` | igual |
| POST | `/support/tickets/:id/read` | igual | — | 204 |
| GET | `/support/files/:messageId` | igual | — | El archivo |
| — | `/doctor/support/…` | Médico con PIN | Las mismas siete rutas | |
| GET | `/platform/support/summary` | SUPER_ADMIN | — | `{ schedule, open, unread }` |
| GET | `/platform/support/tickets?status=&q=&limit=&offset=` | igual | — | `{ schedule, limits, total, items }` |
| GET | `/platform/support/tickets/:id` | igual | — | `{ schedule, limits, ticket }` |
| POST | `/platform/support/tickets/:id/messages` | igual | `multipart` | igual |
| POST | `/platform/support/tickets/:id/read` | igual | — | 204 |
| PATCH | `/platform/support/tickets/:id` | igual | `{ isPriority }` | igual |
| POST | `/platform/support/tickets/:id/close` | igual | — | igual |
| GET | `/platform/support/files/:messageId` | igual | — | El archivo |
| SSE | `/platform/support/stream` | igual | — | `support.changed` de todos los negocios |
| GET | `/platform/push` | igual | — | `{ publicKey, devices }` |
| POST | `/platform/push/devices` | igual | `{ endpoint, keys: { p256dh, auth }, device, site? }` | `{ publicKey, devices }` |
| DELETE | `/platform/push/devices/:id` | igual | — | 204 |
| POST | `/platform/push/test` | igual | — | `{ sent, failed }` |
| POST, PATCH | `/businesses` | igual | + `city?`, `department?` | + `city`, `department` |

`support.changed { ticketId, change, userId, professionalId }`, con `change`: `created`, `asked`,
`answered`, `priority` o `closed`. Sin el texto ni el nombre. En `/realtime/stream` y
`/doctor/stream` solo le llega a la persona de ese ticket (y a los administradores de su negocio); a
los televisores y a las integraciones, nunca.

### Reglas de negocio

1. Cada persona ve sus tickets. El administrador ve, además, los de toda su institución, pero solo
   escribe en los suyos.
2. Un ticket nuevo lleva tema y texto. Un mensaje lleva texto (hasta 2.000 caracteres), un archivo, o
   los dos. Hasta 5 tickets abiertos por persona.
3. Archivos: PNG, JPG, WEBP, MP4, MOV, WEBM, PDF, Word, Excel, PowerPoint y texto. El tipo sale de los
   bytes, no del nombre. Hasta 50 MB cada uno y 30 por ticket.
4. Los archivos se guardan **solo mientras el ticket está abierto**, en el disco del servidor propio
   (`SUPPORT_FILES_DIR`), nunca en Cloudinary. Se bajan solo con la sesión de quien puede ver el
   ticket (404 para los demás).
5. En pausa, el superadministrador recibe 409 al responder: marca la prioridad para seguir.
6. La prioridad la pone y la quita solo el superadministrador, y solo él cierra.
7. Cerrar borra del disco todos los archivos del ticket. La conversación escrita queda guardada. Un
   ticket cerrado no admite más mensajes: se abre otro.
8. Un barrido diario borra del disco lo que ya no tenga mensaje (un borrado que falló, un negocio
   eliminado).
9. Un equipo que ya no recibe avisos (404 o 410 del navegador) se quita solo. Solo se aceptan
   direcciones de Google, Apple, Mozilla y Microsoft.

## Fuera de alcance

- Avisos por correo o WhatsApp, y avisos al celular de los clientes.
- Varios agentes de soporte con tickets asignados.

## Criterios de aceptación

1. Un administrador, una admisionista, un portero y un médico abren un ticket, adjuntan y ven la
   respuesta.
2. Nadie lee el ticket ni los archivos de otro, salvo el administrador los de su institución.
3. Fuera de jornada: 409 al responder sin prioridad y 201 con ella.
4. Al cerrar, los archivos desaparecen del disco y la ruta responde 404.
5. El cifrado del aviso da el resultado del ejemplo de la RFC 8291.
6. `npm run build` y `npm run lint` sin errores.

## Progreso

- [x] Horario con festivos, tipos de archivo y sus pruebas
- [x] Tablas y `scripts/sql/spec55-soporte.sql`
- [x] Servicio y rutas de los tres lados
- [x] Aviso en vivo, sin televisores ni integraciones
- [x] Web Push: cifrado, llaves, equipos y envío
- [x] Municipio del negocio
- [x] Barrido diario
- [x] Comprobación en vivo contra la base local
- [ ] Un aviso real en el celular del dueño (necesita HTTPS)

## Resultado

Probada en vivo contra la base local con los cinco roles: abrir con foto, video y archivo, responder,
prioridad fuera de horario y cerrar (los archivos desaparecen del disco y el texto queda). En la lista,
las fotos que acompañan un texto ya no lo tapan (`nextPreview`). Web Push probado con el navegador del
equipo. Fuera de dev, antes de desplegar: `scripts/sql/spec55-soporte.sql`, y en la VPS
`SUPPORT_FILES_DIR` en una carpeta fuera del código.
