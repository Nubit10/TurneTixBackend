# Prompt para el frontend — SPEC-27: Historial de turnos y Reportes

> Copiar desde aquí hacia abajo y pegarlo al Claude del desarrollador frontend.

---

Añade dos pantallas de **solo consulta** del administrador, en un grupo del
menú **"Informes y registros"**:

- **Historial de turnos** (sección `history`): qué pasó con cada cita en días
  anteriores y cuántos pacientes vio cada médico cada día.
- **Reportes** (sección `reports`): los turnos de un periodo con su resumen y
  el **PDF** (se arma en el navegador, como en el sistema anterior).

Muestra cada opción solo si el usuario la tiene en `sections` (el
administrador las tiene siempre; a un operador hay que marcárselas en
Usuarios).

**URL base de la API:** `https://e9e3-2803-b2a0-82-8c76-7dc1-9051-c28a-223d.ngrok-free.app/api`
(túnel de ngrok; cambia si se reinicia). Manda en **todas** las peticiones
la cabecera `ngrok-skip-browser-warning: 1` y el `Authorization: Bearer`.
Los errores traen `message` en español: muéstralo tal cual.

## 1. El periodo (las dos pantallas)

- Fechas `AAAA-MM-DD` en `from` y `to` (query). Máximo **92 días** (ambos
  incluidos).
- Sin fechas: el Historial devuelve **ayer**; los Reportes, **hoy**. Hoy se
  puede pedir en las dos.
- Periodos rápidos (los arma la pantalla): Hoy, Ayer, Últimos 7 días (hoy − 6
  a hoy), Este mes (día 1 a hoy), Personalizado.
- Si la respuesta trae `truncated: true`: avisa "Hay más resultados de los
  que caben; acota el periodo o filtra".
- Las pantallas **no** escuchan el canal en vivo: recargan al cambiar un
  filtro (con un pequeño retardo al teclear).

Errores: `400` (fecha mal escrita, más de 92 días, desde > hasta, filtro
inválido), `403` (sin la sección), `429` con cabecera `Retry-After`
(segundos): demasiadas consultas seguidas; espera y reintenta.

## 2. Historial de turnos — `GET /history`

Query: `from`, `to`, `professionalId`, `serviceId`, `status`
(`NOT_ARRIVED | UNCLOSED | ATTENDED | ABSENT`).

```ts
type HistoryStatus = 'NOT_ARRIVED' | 'UNCLOSED' | 'ATTENDED' | 'ABSENT';
interface HistoryRow {
  appointmentId: string;
  date: string;               // AAAA-MM-DD
  time: string;               // HH:mm, hora de la cita (hora del negocio)
  startsAt: string;           // ISO
  patientName: string;
  patientDocument: string;
  documentType: string | null;
  professionalId: string;
  serviceId: string;
  officeId: string | null;    // donde la llamaron; si no, el consultorio del médico
  status: HistoryStatus;
  ticketCode: string | null;  // null: no llegó
  arrivedAt: string | null;   // ISO: cuando registró su llegada
  firstCalledAt: string | null; // ISO: el PRIMER llamado
  recalls: string | null;     // "CONS 04 · 10:30, CONS 02 · 11:00"
  movedFrom: string | null;   // id del médico que la tenía antes
  unconfirmedClose: 'NEXT' | 'END_OF_DAY' | null;
}
interface DoctorDay {
  date: string;
  professionalId: string;
  shift: 'MORNING' | 'AFTERNOON' | 'FULL_DAY' | null;
  from: string; to: string;   // HH:mm del primer y último paciente
  scheduled: number;          // citados
  attended: number; absent: number; notArrived: number; unclosed: number;
  moved: number;              // de esos, los que no eran suyos de origen
}
interface History {
  from: string; to: string;
  appointments: HistoryRow[]; // la más reciente primero
  doctorsByDay: DoctorDay[];  // el día más reciente primero
  truncated: boolean;
}
```

Pantalla:

- Filtros: periodo, médico, servicio, estado. Nombres de médicos, servicios
  y consultorios: de sus catálogos (`/professionals`, `/services`,
  `/offices?all=true`).
- **Pestaña Citas**: tabla con fecha, hora, paciente, documento, médico,
  consultorio, estado, turno, llegada, llamado, rellamados. Etiquetas:
  `ATTENDED` "Atendida", `ABSENT` "No se presentó", `UNCLOSED` "Sin cerrar",
  `NOT_ARRIVED` "No llegó". Si `unconfirmedClose` es `NEXT`: "Atendida · sin
  confirmar"; si es `END_OF_DAY`: "Atendida · sin confirmar (fin de
  jornada)". Si `movedFrom`: "Movida de <médico>".
- **Pestaña Médicos por día**: una fila por día y médico con su jornada y los
  conteos. Siempre cuadra `scheduled = attended + absent + notArrived +
  unclosed`. Arriba, tarjetas con el **total del periodo** (suma de las filas)
  y el % de atendidos (`attended / scheduled`, redondeado; sin citados
  muestra "—", no 0 %). Una vista "Total del periodo" suma por médico (y
  cuenta en cuántos días trabajó).
- El filtro de **estado** recorta solo la pestaña Citas: los conteos de los
  médicos son del día completo. En Médicos por día, ese filtro muestra los
  médicos que tienen al menos uno en ese estado.

## 3. Reportes — `GET /reports/tickets`

Query: `from`, `to`, `serviceId`, `officeId`, `professionalId`, `status`
(`WAITING | CALLED | IN_SERVICE | ATTENDED | ABSENT | CANCELLED`), `code`
(exacto, sin importar mayúsculas, hasta 20).

```ts
interface ReportRow {
  ticketId: string; code: string; date: string; status: TicketStatus;
  arrivedAt: string; firstCalledAt: string | null;
  servedAt: string | null; closedAt: string | null;
  patient: string;        // o "Sin nombre"
  document: string;       // "CC 1234567" o "—"
  professionalId: string | null; professional: string;  // nombre o "—"
  serviceId: string; service: string;
  officeId: string | null; office: string;              // o "Sin llamar"
  procedure: string;      // o "—"
  recalls: string;        // o "—"
  unconfirmedClose: 'NEXT' | 'END_OF_DAY' | null;
}
interface Report {
  from: string; to: string;
  rows: ReportRow[];      // fecha más reciente primero; dentro del día, por llegada
  summary: {
    total: number; attended: number; absent: number;
    averageWaitMin: number | null;   // llegada → primer llamado; null = nadie llamado
    byStatus: Record<TicketStatus, number>;
  };
  byProfessional: Array<{
    professionalId: string | null; name: string; service: string;
    total: number; attended: number; absent: number; cancelled: number;
    pending: number;      // en espera, llamados o en atención
    attendedPercent: number; averageWaitMin: number | null;
  }>;                     // por total descendente; "Sin profesional" al final
  truncated: boolean;
}
```

- `summary` y `byProfessional` cuentan **todo** el periodo filtrado, aunque
  `rows` venga recortado: úsalos tal cual, no los recalcules con las filas.
- Tarjetas: Total, Atendidos, Ausentes, Espera promedio ("—" si es `null`).
  Tabla "Por profesional" y la tabla de turnos (paciente, documento, médico,
  servicio, consultorio, procedimiento, llegada, llamado, estado, rellamados,
  y el código del turno al final, como referencia).
- **PDF** (en el navegador, con jsPDF + autotable, como el monolito): título
  con el nombre del negocio y el periodo en palabras ("1 – 8 dic 2026"), el
  logo de `GET /brand` (`logo.url`; si `logo` es `null` o la imagen falla, sin logo: que un logo
  roto no impida el PDF), las tarjetas del resumen, la tabla por profesional
  y la de turnos. Hazlo con la misma respuesta que pinta la pantalla.

## 4. Prueba final (por el túnel)

1. Entra como `admin.prueba`. En el menú aparecen "Historial de turnos" y
   "Reportes".
2. Historial sin tocar nada: muestra ayer. Elige **Hoy**: hay citas
   atendidas, "No se presentó", "Sin cerrar" y "No llegó"; al menos una dice
   "sin confirmar" y una trae rellamados.
3. Médicos por día: cada fila cuadra; filtra estado "No se presentó": la
   tabla de citas se recorta y los conteos de los médicos no cambian.
4. Pide 93 días: aparece el mensaje del servidor ("El rango máximo es de 92
   días…").
5. Reportes → Hoy: el total coincide con la suma de "Por profesional"; busca
   un código en minúsculas (ej. `c-005`): sale ese turno. Descarga el PDF y
   revisa que tenga el logo, el resumen y las dos tablas.
6. Un operador sin estas secciones no las ve en el menú (y la API le
   responde 403).
