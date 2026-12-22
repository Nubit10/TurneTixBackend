# Prompt para el frontend — SPEC-39: Turnos con el nombre de la persona y un número de orden

> **Estado del backend:** SPEC-39 está **implementada y verificada** (D1–D4).
> Se puede probar por el túnel (`docs/NGROK.md`).

Este prompt **se suma** a los de ventanilla (SPEC-28), admisiones (SPEC-36),
consultorio (SPEC-15), cartelera y televisores (SPEC-19, 30/31, 38) y voz
(SPEC-22). Solo cambia lo que se dice aquí.

## 0. Qué cambia, en una frase

El turno **deja de mostrarse por su código** (`CPM-001`, `C-007`): ahora se
muestra **por la persona y un número sencillo** en su fila del día
("Ana Pérez · Turno 12"). En el televisor, "Ana P. · Turno 12 →
Ventanilla 1". La voz dice "Ana Pérez, turno 12, ventanilla 1". La
**ventanilla pide nombre y apellido** (obligatorios).

`code` y `nextCode` **siguen llegando** (no se rompe nada), pero **no los
muestres** en ninguna pantalla.

## 1. Cómo se numera (para entender lo que ves)

- Un número **por fila y por día**, que vuelve a 1 cada día. La fila es:
  el **médico** (turnos de cita), el **servicio** (ventanilla) o la
  **sala** (admisiones).
- El número **nunca se repite ni se reusa** en la fila: un turno anulado o
  ausente se queda con el suyo. Llamar fuera de orden **no** cambia números.
- Turnos de días anteriores a este cambio llegan con `number: null` y
  `label: "Turno —"`.

## 2. Tipos (campos nuevos)

```ts
// En TODO turno de una pantalla con sesión: /doctor/desk (currentTicket, queue,
// agenda[].ticket), /counter (open y waiting[]), /admissions/* (tickets),
// respuestas de llamar/repetir/atender, comprobante (receipt) y
// POST /walk-in-tickets.
interface TicketIdentity {
  number: number | null;   // 12. null = turno viejo
  label: string;           // "Turno 12" | "Turno —". Úsalo tal cual
  personName: string | null; // Nombre completo ("Ana Pérez Gómez"); null si no hay
}

// En cada casilla de la cartelera (GET /screens/board, GET /tickets/board)
// y en el evento ticket.called:
interface BoardSlot {
  // …lo de antes…
  number: number | null;
  label: string | null;      // "Turno 12"
  publicName: string | null; // "Ana P." — SIEMPRE viene (aunque no haya columna Paciente)
  place: string;             // "Ventanilla 1", "CONS 01 - CONSULTA EXTERNA": a dónde ir
  nextNumber: number | null; // el número del que sigue en esa fila
}

// Reportes (GET /reports/tickets): cada fila suma number y label.
// Historial (GET /history): cada cita con turno suma ticketNumber.
// Avisos de cierres sin registrar (GET /tickets/unrecorded-closes): number y label.
```

## 3. Ventanilla: entregar turno (cambia el cuerpo)

```json
POST /api/walk-in-tickets
{ "serviceId": "e1ae2725-…", "firstName": "Ana", "lastName": "Pérez" }
→ 201 {
  "ticket":  { "id": "…", "code": "CPM-018", "number": 18, "label": "Turno 18",
               "personName": "Ana Pérez", "status": "WAITING", … },
  "receipt": { "ticketId": "…", "number": 18, "label": "Turno 18",
               "personName": "Ana Pérez", "service": "Caja PMEK", "ahead": 2, … }
}
```

| Caso | Respuesta |
| --- | --- |
| Falta el nombre | 400 `Escribe el nombre.` |
| Falta el apellido | 400 `Escribe el apellido.` |
| Nombre o apellido de menos de 2 o más de 40 letras | 400 (mensaje del servidor, muéstralo tal cual) |

En el formulario de entregar turno: dos campos obligatorios **Nombre** y
**Apellido** (2–40 letras cada uno), arriba del selector de servicio. El
comprobante impreso muestra el **nombre** y **"Turno 18"** en grande; quita
el código.

La API de integraciones (`POST /v1/integration/walk-in-tickets`) también
pide `firstName` y `lastName`; ya está en el manifiesto público.

## 4. Pantallas con sesión (médico, ventanilla, admisiones, llegada)

En **cada** lugar donde hoy pintas `code`:

- Muestra `label` en grande ("Turno 12") y `personName` al lado o debajo.
- Si `personName` es null, solo `label`.
- Listas de espera (fila del médico, `waiting` de la ventanilla, fila de la
  sala): una línea por persona, "Turno 12 · Ana Pérez Gómez".
- Mensajes de confirmación que mencionen el turno (p. ej. "¿Llamar a …
  antes de hora?"): usa "Turno 12 (Ana Pérez)". Los mensajes de error que
  manda el servidor ya vienen escritos así.
- Pantalla de llegada (recepción): el comprobante de la cita ahora trae
  `number`, `label` y `personName`: muestra "Turno 3" en vez de "C-003".

## 5. El televisor (`/tv` y la app Turnos TV)

Cada casilla llamada muestra, en este orden:

```
 Ana P.        Turno 12        → Ventanilla 1
 publicName    label           place
```

- `publicName` es primer nombre + inicial del apellido. **No** armes el
  nombre tú: usa el campo. Si es null, solo `label`.
- `place` es el consultorio, módulo o puesto **tal como está en el
  catálogo**. Reemplaza al número de consultorio que mostrabas antes.
- "Sigue": usa `nextNumber` ("Sigue: Turno 13"); si es null, no lo
  muestres. Ya **no** muestres `nextCode`.
- La columna **Paciente** de la cartelera (SPEC-19) sigue igual: si está
  activa, llega `patientName` (nombre completo) y lo puedes mostrar; si no,
  la clave no viene. `publicName` llega **siempre**.
- El evento `ticket.called` trae los mismos campos: usa `publicName`,
  `label` y `place` en el aviso grande del llamado.

## 6. Ajustes → Voz

- La pieza nueva se llama **`number`** ("turno 12"). En el selector de
  piezas, muéstrala como **"Número de turno"**.
- La pieza **`code`** sigue llegando en `pieceOptions` por compatibilidad,
  pero dice lo mismo que `number`. **No la ofrezcas** en el selector; si un
  negocio la tiene guardada, muéstrala como "Número de turno" (puedes
  reemplazarla por `number` al guardar).
- De fábrica las piezas son `patient`, `number`, `office` → "María López,
  turno 12, consultorio número 3." (ver `previews` de `GET /settings/voice`).
- El resto de la pantalla de voz no cambia.

## 7. Reportes e historial

- Tabla de **Reportes**: columna nueva **"Turno"** con `label`; quita la
  columna del código (o déjala escondida para exportar si la quieres).
- **Historial**: donde hoy muestras el código del turno de una cita, usa
  `ticketNumber` ("Turno 3"); si es null, "—".
- Los PDF/Excel que arma el navegador: "Turno" en lugar de "Código".

## 8. Prueba final (por el túnel)

1. **Ventanilla:** entrega un turno sin apellido → ves "Escribe el
   apellido.". Con "Ana" "Pérez" → comprobante con "Ana Pérez" y "Turno N".
   Entrega otro del mismo servicio → N+1. Otro servicio → empieza aparte.
2. Llama a Ana desde la ventanilla: la pantalla muestra "Turno N · Ana
   Pérez"; el televisor muestra "Ana P. · Turno N → Ventanilla …" y la voz
   dice "Ana Pérez, turno N, ventanilla …".
3. **Llegada:** registra tres citas del mismo médico → Turno 1, 2 y 3 en el
   comprobante. Otro médico → empieza en 1.
4. **Médico:** su fila muestra "Turno 1 · ANA SOFIA PEREZ GOMEZ"…; al llamar,
   el TV muestra "Ana P. · Turno 1 → CONS …" y "Sigue: Turno 2".
5. **Admisiones:** registra dos personas en una sala → 1 y 2; anula la
   primera y registra otra → 3 (no 1).
6. Apaga la columna **Paciente** de la cartelera: el TV sigue mostrando "Ana
   P." y nunca el nombre completo. Vuelve a encenderla.
7. **Ajustes → Voz:** el selector ofrece "Número de turno" y no "Código".
8. En **ninguna** pantalla aparece ya un código tipo `CPM-001`.
