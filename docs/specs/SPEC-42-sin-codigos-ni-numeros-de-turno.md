# SPEC-42 — Sin códigos ni números de turno: siempre por el nombre

Estado: en curso (2026-12-21, v2; **fases 1 y 2 verificadas**; el dueño entregó el alcance por escrito).
**El frontend confirmó el 2026-12-21** que ya no lee los campos viejos. Falta su
prueba por el túnel para pasar el 3010 a la fase 2, y el código del negocio
(después del 2026-12-28). Cambia SPEC-04, 12, 13, 15, 17, 19, 22, 24, 28, 32 y 39.

## Decisión del dueño (2026-12-21)

El sistema deja de manejar códigos y números de turno (`C-001`, `CAJ-001`,
`ADM-004`, "Turno 12") y prefijos de servicio. Se llama siempre por el **nombre**:
televisor, voz, consultorio, ventanilla, admisiones, comprobante, historial y
reportes. El registro en la fila sigue en la base; se identifica con su `id`, que
no se muestra.

**Los únicos códigos que usa una persona, y que no se tocan:** el PIN del médico
(`JPG-482193`) y la vinculación del televisor (6 dígitos y QR). El `code` técnico
de los errores (`stale_screen`, `confirm_call`…) tampoco se toca.

Reemplaza de SPEC-39: D1 (número por fila), D2 (el televisor recibía el nombre
completo solo con la columna Paciente) y D4 (la voz dice el número).

## Por qué dos fases

En el frontend actual, `code: null` en la cartelera significa "consultorio
libre": quitarlo de una vez dejaría los televisores vacíos.

- **Fase 1:** se agrega lo nuevo y se deja de exigir lo viejo. `code`, `nextCode`,
  `ticketCode`, `prefix`, `number`, `label` y `nextNumber` siguen saliendo igual.
- **Fase 2:** se quitan.

## Fase 1

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Service` (`services`) | `prefixAuto` | bool, default false | El prefijo lo puso el sistema: interno, y cede ante uno escrito. No sale en la API |

SQL fuera de dev: `scripts/sql/spec42-fase1.sql`.

### Contrato

| Ruta | Cambio |
| --- | --- |
| `POST`, `PATCH /services` | `prefix` opcional (`null` o `""` = sin prefijo) |
| `POST /walk-in-tickets` | `{ serviceId, firstName?, lastName?, confirmDuplicate? }`; 409 `already_waiting` con `ticket` |
| `GET /counter` y sus acciones | `patientName: string \| null` en `waiting[]`, `open`, `ticket`, `closed`, `openTicket` |
| `GET /tickets/board`, `GET /screens/board`, `slot` de `ticket.called` | `ticketId: string \| null`; `patientName` siempre que haya alguien llamado |
| `GET /tickets/unrecorded-closes` | `patientName` en cada aviso |
| `GET /brand/logo/:codigo` | Acepta también el `id` del negocio |
| `/v1/integration` | `POST /walk-in-tickets`: `firstName`, `lastName` opcionales. Turnos en eventos y respuestas: `ticketId`. `prefix` opcional en el servicio |

### Reglas

1. **Servicio sin prefijo.** Se le pone uno interno libre, sacado del nombre, para
   que `code` nunca llegue vacío. Nunca se rechaza por prefijo repetido.
2. Un prefijo **escrito** que coincide con uno interno se queda con él: el
   servicio que lo tenía recibe otro interno. Con otro escrito, 400 como hoy.
3. La carga del reporte ya no falla por quedarse sin letras (26 servicios).
4. **Ventanilla:** los dos nombres o ninguno. Con uno solo, 400. Mismas
   validaciones y mayúsculas que admisiones. Sin nombres (frontend viejo), el
   turno nace sin nombre.
5. La misma persona (sin tildes ni mayúsculas) ya en la fila de ese servicio hoy,
   esperando o en atención → 409; `confirmDuplicate: true` la registra. Bajo el
   candado de la fila: el doble toque no se cuela.
6. **Cartelera:** `ticketId: null` = consultorio libre. Con alguien llamado,
   `patientName` viene siempre (`null` solo en un turno viejo sin nombre). Libre,
   la clave no viene. `documentLast4`, `program` y `specialty`, como antes.
7. El nombre completo viaja ahora a todo televisor vinculado, aunque la columna
   Paciente esté apagada. El canal ya exige sesión; al negocio de al lado no llega.
8. **Mensajes:** ninguno nombra un código ni un número: el nombre, o "este
   paciente" si el turno no lo tiene.
9. **Orden:** a igual lugar en la fila (dos citas a la misma hora), quien llegó
   primero y luego `id`. Antes desempataba el código, que seguía la llegada: el
   orden real no cambia.
10. **Integraciones:** el nombre del paciente sigue sin salir en eventos ni
    webhooks. Sacar turno no responde `already_waiting`: las repeticiones las
    resuelve `Idempotency-Key`, y un 409 nuevo rompería a quien ya integra.
11. El nombre no se escribe en los logs, en el registro de auditoría de estas
    acciones ni en las URL.

## Fase 2 (v2; el frontend confirmó el 2026-12-21)

1. **Servicios:** sin `prefix` en `/services`, `/walk-in-tickets/services`,
   `/counter/options`, `/counter` e integraciones. Mandarlo → 400.
2. **Turnos:** ninguna respuesta ni evento trae `code`, `number`, `label`,
   `nextCode`, `nextNumber`, `ticketCode` ni `ticketNumber`. Se quedan
   `publicName`, `personName`, `place` y `ticketId`. **No son del turno y siguen:**
   el `number` de consultorios y ventanillas, el `label` de la agenda,
   `/office-assignments` y los roles, el `code` de la vinculación del televisor y
   el de los errores.
3. **Reportes:** sin el filtro `code` (mandarlo → 400).
4. **Columnas de la cartelera:** sin `code`. Lo guardado se corrige **al leerlo**:
   se quita `code` y se enciende `patient` (se agrega de primera si no existe).
   Con otras cinco activas no se enciende: el máximo es cinco, y el televisor
   recibe el nombre igual.
5. **Voz:** sin las piezas `code` ni `number`. Lo guardado se corrige al leerlo: se
   quitan, y `patient` va de primera si falta. De fábrica: paciente y
   consultorio. Las ventanillas de admisión dicen el nombre y el lugar. Un turno
   sin nombre se dice "Siguiente paciente".
6. **Entregar turno:** `firstName` y `lastName` obligatorios, también en
   integraciones.
7. **Equipos bloqueados:** sin `code`. `attempts[].key` es un id al azar por
   equipo. Por dentro (bloqueo y registro de auditoría), igual.
8. **Por dentro:** `voiceIdOf` y el `identifier` de la auditoría usan `ticketId`. El
   "próximo" de la cartelera desaparece.
9. **Base:** se borran `services.prefix`, `prefixAuto`, `tickets.code`, `number` y
   `queueRef` con `scripts/sql/spec42-fase2.sql`, **después** de una copia de
   seguridad y con la API parada: el código viejo no arranca sin ellas y el nuevo
   no puede guardar turnos mientras `code` y `prefix` sean obligatorias.
10. **Buscar en la agenda sin el nombre en la URL** (pregunta del frontend):
    `POST /appointments/schedule/search` y
    `POST /appointments/schedule/:professionalId/search`, con los mismos campos en el
    cuerpo y la misma respuesta. Los `GET` siguen hasta que el frontend cambie.

**Orden de salida.** El frontend pidió probar por el túnel **antes** de quitar los
campos. La API del 3010 sigue en la fase 1 hasta que el dueño confirme esa prueba;
la fase 2 se verifica aparte, en otro puerto y con una copia de la base.

## Después del 2026-12-28 (no antes; y no mientras alguien entre así)

- Quitar las entradas con `businessCode`, `GET /brand/logo/:codigo` (el frontend
  confirmó que ninguna pantalla la usa) y `business.code` de las respuestas.
- Integraciones: `business.code` del sobre de los eventos y de `GET /me`; antes,
  avisar a quien tenga una conexión activa.

## Fuera de alcance

- El PIN del médico y la vinculación del televisor.
- Poner nombre a los turnos viejos que no lo tienen.

## Criterios de aceptación (fase 1)

1. Crear un servicio sin `prefix` → 201, y sus turnos llevan `code`.
2. Un turno con nombre: sale en la fila, el llamado, el televisor, la voz y el
   comprobante.
3. La misma persona dos veces → 409 `already_waiting`; con `confirmDuplicate`, 201.
4. Cartelera: libre `ticketId: null`; ocupado, `ticketId` y `patientName`.
5. `{ serviceId }` sin nombre y `prefix` incluido siguen funcionando; `code` se envía.
6. Ningún mensaje con código ni número.
7. PIN del médico y vinculación del televisor, igual que hoy.
8. Integraciones: `ticketId` sale; el nombre no.
9. `build`, `lint` y `test` sin errores.

## Criterios de aceptación (fase 2)

1. Ninguna respuesta, evento ni conexión externa trae los campos de la regla 2 ni
   `prefix`.
2. Un negocio con la columna y la pieza `code` guardadas queda con `patient`.
3. Sin nombre o apellido → 400; con ellos, 201.
4. Equipos bloqueados sin `code`; bloquear y desbloquear funciona.
5. Orden de las filas, repetir, cerrar, volver a llamar, historial y reportes, igual.
6. Turnos y servicios viejos siguen tras borrar las columnas.
7. PIN del médico y vinculación del televisor, igual.
8. La agenda se busca por `POST` con la misma respuesta que el `GET`.
9. `build`, `lint` y `test` sin errores.

## Progreso

- [x] Alcance del dueño por escrito (2026-12-21)
- [x] F1: servicios sin prefijo
- [x] F1: ventanilla con nombre y `already_waiting`
- [x] F1: cartelera, canal, cierres sin registrar
- [x] F1: mensajes, orden, logo por id, integraciones
- [x] F1: SQL, verificación y prompt (`docs/prompts/SPEC-42-fase-1-frontend.md`)
- [x] Confirmación del frontend (2026-12-21)
- [x] F2: turnos, cartelera, canal y voz
- [x] F2: servicios, reportes, historial, equipos bloqueados, integraciones
- [x] F2: agenda por `POST`
- [x] F2: SQL, verificación con una copia de la base y prompt (`docs/prompts/SPEC-42-fase-2-frontend.md`)
- [ ] El frontend probó por el túnel; pasar el 3010 y la base local a la fase 2
- [ ] Después del 2026-12-28: código del negocio

## Resultado de la fase 2 (2026-12-21)

89/89 en vivo en el puerto 3011, con el código nuevo y una **copia** de la base
local tras `spec42-fase2.sql` (443 turnos conservados), + 445 unitarias; `build` y
`lint` limpios. Un barrido de 220 respuestas y eventos (panel, consultorio,
televisor, canal e integración) no encontró código, número ni prefijo. La copia se
borró al terminar. No se probó en un televisor físico ni con el frontend, y el
servidor no se miró.

**Para pasar un ambiente a la fase 2** (el 3010 y la base local siguen en la 1):

1. `scripts/sql/spec42-usos-viejos.sql`, para saber quién usa lo viejo.
2. Parar la API y hacer `pg_dump`. Local: ya hay una copia en
   `D:\MVPs\DigiTurno\respaldos\digiturno-antes-de-spec42-fase2-2026-12-21.sql`
   (repetirla si hubo cambios).
3. `scripts/sql/spec42-fase2.sql`.
4. Compilar y arrancar.

**Ojo:** en dev, arrancar este código sin esos pasos borra las columnas solo
(`synchronize`).

## Resultado de la fase 1 (2026-12-21)

78/78 en vivo contra la API del 3010 en un negocio propio (canal SSE real,
integración real) + 445 unitarias; `build` y `lint` limpios. El nombre no
aparece en los logs ni en la auditoría de estas acciones. No se probó en un
televisor físico ni con el frontend.

**Usos viejos en la base local** (`scripts/sql/spec42-usos-viejos.sql`, solo lee;
hay que correrlo también en el servidor, que no se miró):

- **Médicos con PIN viejo:** 0 en `prueba` y `hospital-chinu`. Hay 73 en negocios
  de pruebas anteriores (`s14…` a `s32…`).
- **Televisores vinculados con el PIN de 3 dígitos:** 0.
- **`GET /brand/logo/:codigo`:** ninguna ruta actual del backend la necesita: el
  médico y el televisor reciben el logo al entrar. Solo serviría a una pantalla
  que recuerde el código antes de entrar; lo confirma el frontend. Ya acepta el `id`.
- **Integraciones:** ninguna conexión activa de un negocio real lee turnos ni
  eventos. `saludplus` (en `prueba`) solo tiene permisos de citas y catálogo y
  nunca se ha usado.
