# Prompt para el frontend — SPEC-41: ventanillas de admisiones y envío al consultorio

> **Estado del backend:** SPEC-41 está **implementada y verificada**. Se prueba
> por el túnel (`docs/NGROK.md`; cabecera `ngrok-skip-browser-warning: 1`).
> Spec: `docs/specs/SPEC-41-ventanillas-de-admisiones-y-envio-al-consultorio.md`.
>
> Copia todo lo que sigue y entrégaselo al Claude del frontend.

---

Este prompt **cambia** lo de SPEC-36 (Admisiones) y SPEC-38 (qué muestra un
televisor). Lo demás sigue igual. Rutas con `Authorization: Bearer <token>` y
prefijo `/api`. Los errores son `{ statusCode, message }`, a veces con `code`:
muestra `message` tal cual, ya está en español.

## 0. El flujo completo

```
CON PORTERO
Portero escribe nombre y apellido → módulo de admisiones (el sistema sugiere el menos lleno)
   → la ventanilla que se desocupa llama → TV: "Ana P. · Ventanilla 2"
   → la admisionista la atiende y elige:
        · Atendido (solo vino a agendar o a un trámite)
        · Enviar a: CONS 02 · Dra. Ruiz → aparece en la fila de la doctora
             → la doctora la llama → TV: "Ana P. · CONS 02"

SIN PORTERO
La admisionista, con la persona enfrente: nombre, apellido y "Enviar a" → fila del médico
```

**Nadie vuelve a escribir el nombre**: se escribe una sola vez.

## 1. Palabras que cambian (en TODA la app)

| Antes | Ahora |
| --- | --- |
| Puesto, puestos (de admisión) | **Ventanilla, ventanillas** |
| Sala, en la pantalla del portero | **Módulo de admisiones** |
| "Ventanilla" (la pantalla `counter`, SPEC-28) | **Turnos por servicio** |

- Busca "puesto" en todo el frontend y cámbialo: "Agregar ventanilla", "Elige
  tu ventanilla", "Esta sala no tiene ventanillas". No debe quedar ninguno.
- Los campos y rutas **no** cambian: siguen siendo `desks`, `deskId`,
  `/rooms/:id/desks`, `/desks/:id`.
- El nombre de fábrica ya llega como "Ventanilla 3".

## 2. Salas → Televisor → "Qué muestra"

Hoy la pantalla mezcla consultorios y ventanillas sin explicar por qué. Ahora
cada televisor dice qué muestra: **consultorios, admisiones o las dos cosas**.

`RoomScreen` (en `GET /rooms` y las respuestas del panel):

```ts
show: 'room' | 'offices' | 'all' | 'none';   // nuevo: 'none' = ningún consultorio
showAdmissions: boolean;                      // nuevo: las ventanillas de SU sala
```

Los dos se mandan en `POST /rooms/:id/screens`, `POST /rooms/:id/screens/pair`
y `PATCH /screens/:id`. De fábrica: `show: 'room'`, `showAdmissions: true`.

Diseño: dos interruptores grandes, cada uno con su detalle debajo.

1. **Consultorios** — "Las personas van directo al consultorio." Encendido,
   muestra las tres opciones de siempre: los de su sala (`room`), elegir
   (`offices`), todo el negocio (`all`). Apagado = `show: 'none'`.
2. **Admisiones** — "Las ventanillas de esta sala: Ventanilla 1, 2 y 3."
   (`showAdmissions`). Lista `room.desks`. Si la sala no tiene ventanillas,
   deja el interruptor deshabilitado con "Esta sala no tiene ventanillas".

- No dejes apagar los dos: al intentarlo, "El televisor tiene que mostrar
  consultorios, admisiones o las dos cosas" (la API responde 400).
- Al apagar y volver a encender Consultorios, recuerda la opción que tenía.
- En la tarjeta del televisor, un resumen: "Consultorios de la sala",
  "Admisiones" o "Consultorios y admisiones".
- En la ficha de la sala, **separa en dos bloques** "Consultorios de esta sala"
  y "Ventanillas de admisiones" (ocúltalo tras "Agregar ventanillas" si no
  tiene ninguna).

## 3. Usuarios → Admisionista: "Consultorios a los que envía"

- `GET /users/roles` trae `usesReferralOffices: boolean`. Muestra el campo solo
  si es `true` (hoy, solo la admisionista).
- `GET /users` y `/users/:id` traen
  `referralOffices: [{ id, name, number }]`.
- `POST /users` y `PATCH /users/:id` aceptan `referralOfficeIds: string[]`
  (**la lista completa**). En el PATCH, si no la mandas, conserva la que tenía;
  `[]` la vacía.
- Selector múltiple con buscador, agrupado por servicio, con "marcar todos del
  servicio". Sale de `GET /offices?all=true`, **sin** las ventanillas de
  admisión ni los consultorios de servicios de fila compartida
  (`queueMode: 'SHARED'`): esos dan 400.
- Si queda vacío, aviso ámbar: "Sin consultorios asignados no podrá enviar
  personas a un médico".

## 4. Portero: el módulo sugerido

`GET /admissions/rooms`:

```ts
{ id; name; floor: string | null; waiting: number;
  desksActive: number; desksInUse: number;   // nuevo: con alguien atendiendo ahora
  mine: boolean; suggested: boolean }[]      // nuevo: uno solo en true
```

- `suggested` es el módulo con menos espera por ventanilla atendiendo. Si la
  cuenta tiene sala fija, es la suya.
- El sugerido va **ya seleccionado** y marcado "Sugerido": el portero escribe
  el nombre y da Enter. Puede tocar otro módulo si hace falta.
- Cada tarjeta: nombre, piso, "4 esperando · 2 ventanillas atendiendo".
- `POST /admissions/tickets { firstName, lastName, roomId? }`: `roomId` es
  **opcional**. Si el portero no tocó ningún módulo, **no lo mandes**: el
  servidor elige el mejor en ese instante. Si eligió uno, mándalo.
- La respuesta dice a dónde fue. Muéstralo muy grande, para decírselo a la
  persona: **"Módulo 1 · Piso 1 · Turno 5"** (`ticket.room`, `ticket.label`).
- Vuelve a pedir la lista con `admissions.changed` y después de registrar.

## 5. Ventanilla de la admisionista

### 5.1 Datos

`GET /admissions/desk?officeId=…` suma:

- `recent: AdmissionTicket[]`: las últimas 10 que esta cuenta atendió hoy en
  esa ventanilla.
- En cada `AdmissionTicket`, `referral: Referral | null`: a dónde se envió.

```ts
interface Referral {
  ticketId: string; number: number | null; label: string;   // "Turno 5", en la fila del médico
  status: 'WAITING' | 'CALLED' | 'IN_SERVICE' | 'ATTENDED' | 'ABSENT';
  office: { id: string; name: string; number: number | null } | null;
  professional: { id: string; name: string } | null;
}
```

**Importante:** vuelve a pedir `GET /admissions/desk` **cada 60 segundos**
mientras la pantalla esté abierta, además de con los eventos. Así el servidor
sabe que esa ventanilla está atendiendo y le manda personas; sin eso, un módulo
sin fila parecería vacío y no se sugeriría.

### 5.2 Destinos: `GET /admissions/destinations`

```ts
interface Destination {
  office: { id: string; name: string; number: number | null; roomName: string | null; floor: string | null };
  available: boolean;
  reason: string | null;           // "Hoy no hay médico en este consultorio."
  doctors: {
    id: string; name: string; serviceName: string;
    waiting: number;               // personas en su fila ahora
    here: boolean;                 // entró con su PIN o todavía tiene citas hoy
    hours: { from: string; to: string } | null;   // "08:00"–"11:40"
  }[];
}
```

Trae solo los consultorios de esa admisionista (al administrador, todos los
que hoy tienen médico). Pídelo al abrir la pantalla, al abrir "Enviar a", y con
`queue.changed` o `board.changed` (espera unos 2 s para juntar eventos).

### 5.3 Llamar y enviar

Al llamar, la persona abierta sale grande y **de una vez, en la misma
pantalla** (sin ventana aparte), los destinos:

```
┌──────────────────────────────────────────────┐
│  Ana Pérez                    Turno 5        │
│  [ Volver a llamar ]   [ No se presentó ]    │
│                                              │
│  Enviar a                                    │
│  ┌───────────────┐ ┌───────────────┐         │
│  │ CONS 02       │ │ CONS 05       │  …      │
│  │ Dra. Ruiz     │ │ Dr. Soto      │         │
│  │ 3 esperando   │ │ 0 esperando   │         │
│  └───────────────┘ └───────────────┘         │
│                                              │
│  [ Atendido, no va a consultorio ]           │
└──────────────────────────────────────────────┘
```

- **Un toque en la tarjeta envía.** Sin "¿Seguro?": después sale un aviso
  "Ana Pérez va para CONS 02 con la Dra. Ruiz · Turno 5" con el botón
  **Cambiar destino**.
- Con varios médicos en un consultorio, **una tarjeta por médico**: así siempre
  mandas `professionalId`.
- `available: false`: en gris, al final, con `reason`. No se puede tocar.
- `here: false`: tarjeta normal con "No ha entrado hoy" en ámbar.
- Con más de 8 destinos, un buscador (consultorio o médico).
- Sin destinos: "No tienes consultorios asignados. Pídeselo al administrador".
  Los demás botones siguen funcionando.

`POST /admissions/tickets/:id/refer`

```json
{ "officeId": "…", "professionalId": "…" }
```

→ 200 `{ ticket, referral, alreadyApplied }`. **Cierra** a la persona como
atendida y la pone en la fila del médico, las dos cosas a la vez: **no** llames
también a `/attended`. `alreadyApplied: true` = doble toque; trátalo como éxito.

| Respuesta | Qué hacer |
| --- | --- |
| 409 `code: 'doctor_not_here'` | Diálogo con `message` → repetir con `confirmNotHere: true` |
| 409 `code: 'already_waiting'` | Ya hay alguien con ese nombre en esa fila. Diálogo → `confirmDuplicate: true` |
| 409 `code: 'has_appointment'` | Tiene cita hoy con ese médico (`appointment: { id, time }`). Diálogo: "Registrar su llegada en Citas" (enlace, si tiene la sección) o "Enviarla sin cita" → `confirmDuplicate: true` |
| 409 sin `code` | El médico ya la llamó, o todavía espera. Mostrar y recargar |
| 400 | Ya no hay médico, o hay que elegirlo. Mostrar y volver a pedir destinos |
| 403 | No es su consultorio, o la llamó otra persona. Mostrar y recargar |

Si confirmas dos cosas seguidas, manda **las dos** banderas en el último intento.

### 5.4 "Atendidos hace poco" (`recent`)

Lista corta y plegable: nombre, a dónde se envió y cómo va ("En la fila",
"Llamada", "Atendida"). En cada una:

- sin `referral`: botón **Enviar a…** (se marcó atendida y se olvidó enviarla);
- con `referral.status === 'WAITING'`: **Cambiar destino**. Es la misma ruta
  `refer` con otro consultorio: sale de la fila anterior y entra en la nueva;
- con cualquier otro estado, solo se muestra: el médico ya la llamó.

### 5.5 Sin portero: "Registrar y enviar"

Solo si `canRegister` es `true`. Un formulario con nombre, apellido y las
mismas tarjetas de "Enviar a": escribe, toca el consultorio y listo.

`POST /admissions/direct`

```json
{ "deskId": "…", "firstName": "Ana", "lastName": "Pérez", "officeId": "…", "professionalId": "…" }
```

→ 201 `{ ticket, referral }`. Mismos errores y banderas que `refer`. No la llama
por el televisor (ya está enfrente) ni toca a quien esté esperando ni a la
persona que esa cuenta tenga abierta (sigue abierta). Para no confundir, oculta
el formulario mientras haya una abierta. Si en esa ventanilla está atendiendo
**otra** cuenta → 409: muestra `message`.

- Cuándo mostrarlo: con la fila vacía, abierto; con gente esperando, detrás del
  botón "Registrar a alguien aquí". Lo principal sigue siendo "Llamar".
- Si la persona debe esperar su turno en admisiones, es el registro de siempre
  (`POST /admissions/tickets`).

## 6. Consultorio del médico

`GET /doctor/desk`:

- Cada turno (`queue`, `currentTicket` y los de la agenda) suma `fromAdmissions: boolean`.
  Muestra una etiqueta discreta **"De admisiones"**. Esos turnos no tienen cita:
  `appointmentTime` es `null` → escribe "Sin cita", no una hora vacía.
- Nuevo `referred`: sus personas de hoy sin cita.

```ts
referred: { group: string; ticket: DoctorTicket; queuePosition: number | null;
            recoverable: boolean; recallEndedAt: string | null }[]
```

  Son los mismos campos que en `agenda`. Muéstralas en una sección "Enviadas
  por admisiones" junto a la agenda, con los mismos botones (volver a llamar,
  confirmar el cierre). `agenda` **no** las incluye.
- `queuePosition` cuenta a todas juntas: es normal que la agenda empiece en 2
  si la primera es de admisiones.
- Llamar, repetir, atendido y no se presentó son las rutas de siempre. Llega
  `queue.changed` cuando admisiones le envía a alguien: ya lo escuchas.

## 7. La app del televisor

No cambia nada: la API ya manda a cada televisor solo lo suyo. Un televisor
solo de admisiones recibe solo ventanillas; uno solo de consultorios no recibe
ni el llamado ni la voz de admisiones.

## 8. Prueba final (por el túnel)

1. En una sala con 2 ventanillas y 1 consultorio, crea tres televisores: solo
   consultorios, solo admisiones y ambos. Intenta apagar las dos cosas: no deja.
2. Edita una admisionista y asígnale 2 consultorios con médico hoy.
3. Como portero, registra a "Ana Pérez" sin tocar el módulo: va al sugerido.
4. Como admisionista, llama: "Ana P." sale en los televisores de admisiones y
   de ambos, **no** en el de solo consultorios.
5. Toca un consultorio: Ana sale de la ventanilla y aparece en la fila del
   médico con "De admisiones", sin escribir nada.
6. Desde "Atendidos hace poco", cámbiala al otro consultorio: cambia de fila.
7. Como médico, llámala: sale en los televisores de consultorios y de ambos.
   Intenta cambiarla de destino: ya no deja.
8. Con la fila vacía, usa "Registrar y enviar" con otra persona.
9. Busca "puesto" en toda la app: no queda ninguno.
