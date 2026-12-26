# SPEC-41 — Ventanillas de admisiones y envío de la persona al consultorio

> Cambiada por la SPEC-61 (2026-12-25): ya no hay `show` ni `showAdmissions`; las ventanillas se marcan en la
> lista del televisor.

Estado: verificada (2026-12-21, v3; aprobada por el dueño el mismo día). Alcance:
qué muestra un televisor (SPEC-38), admisiones (SPEC-36), usuarios (SPEC-02) y
la fila del médico (SPEC-13/15).

> v1 (solo en la conversación): un televisor era de consultorios **o** de
> admisiones, y las salas tenían un tipo. El dueño lo cambió antes de empezar
> (2026-12-21): **un televisor puede mostrar consultorios, admisiones o las dos
> cosas**. Sin esa separación, las salas no llevan tipo ni hay que dividirlas.
>
> v3 (al implementar): `recent` en `GET /admissions/desk`, 409
> `has_appointment`, `usesReferralOffices` en `GET /users/roles`, una
> ventanilla con su pantalla abierta cuenta como en uso, y precisión de
> `here`. Detalle en las reglas 7, 11 y 15.

## Problema

1. **El televisor no deja elegir.** Las ventanillas de admisión de una sala
   salen siempre en todos sus televisores (SPEC-36, regla 16), aunque ese
   televisor sea para los consultorios. Tampoco se puede dejar uno solo para
   admisiones.
2. **Admisiones no lleva a ninguna parte.** Después de llamar, la admisionista
   solo puede repetir, marcar atendido o "no se presentó". La persona que va
   para un médico se pierde: no le aparece a él y hay que volver a escribirla.
3. **"Puesto" no se entiende.** En la institución se llaman **ventanillas**.
4. **El portero elige el módulo a ciegas**: no sabe cuál está menos lleno.

## Solución

```
CON PORTERO
Portero: nombre y apellido ──► módulo de admisiones (el sistema sugiere el menos lleno)
                                      │  una sola fila; llama la ventanilla que se desocupa
                                      ▼
                    TV: "Ana P. · Ventanilla 2" ──► la admisionista la atiende
                                      │
                 ┌────────────────────┴──────────────────┐
        solo vino a agendar                  va para un médico
        → Atendido, termina                  → Enviar a: CONS 02 · Dra. Ruiz
                                                         │ sin volver a escribir nada
                                                         ▼
                                       fila de la Dra. Ruiz ──► la llama ──► TV: "Ana P. · CONS 02"

SIN PORTERO
Admisionista, con la persona enfrente: nombre, apellido y "Enviar a" ──► fila del médico
```

- **Módulo de admisiones** = una sala con ventanillas activas. Sigue siendo la
  sala de SPEC-30 (con su piso); puede tener también consultorios.
- **Reparto:** una sola fila por módulo y la ventanilla libre llama a la
  siguiente (SPEC-36, D2): ninguna queda ociosa mientras otra se llena. Entre
  módulos, el sistema sugiere el de menor espera por ventanilla en uso.

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `Screen` (`screens`) | `show` | enum | Suma `none`: ningún consultorio |
| | `showAdmissions` | bool, default true | Si muestra las ventanillas de su sala |
| `UserReferralOffice` (`user_referral_offices`, nueva) | `userId`, `officeId` | uuid, uuid (clave) | Los consultorios a los que envía esa admisionista. Se borran con el usuario o el consultorio |
| `Ticket` (`tickets`) | `referredFromId` | uuid null, FK `SET NULL` | En el turno del médico: el turno de admisión del que viene. Único entre los no anulados |

### Contrato de API

**Televisor** (sección `screens`):

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| POST | `/rooms/:id/screens`, `/rooms/:id/screens/pair` | `show` acepta `none`; `showAdmissions?` (de fábrica `true`) |
| PATCH | `/screens/:id` | Igual |
| GET | `/rooms` (y las respuestas del panel) | Cada televisor suma `showAdmissions` |

`show: 'none'` con `showAdmissions: false` → 400 `El televisor tiene que mostrar
consultorios, admisiones o las dos cosas.`

**Usuarios** (sección `users`):

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| POST, PATCH | `/users`, `/users/:id` | `referralOfficeIds?: uuid[]` (solo admisionista; con otro rol se guarda vacía) |
| GET | `/users`, `/users/:id` | `referralOffices: [{ id, name, number }]` |
| GET | `/users/roles` | `usesReferralOffices: boolean` |

Errores 400: consultorio inexistente o de otro negocio; una ventanilla de
admisión o un consultorio de un servicio sin médicos.

**Registrar** (sección `admission-register`):

| Verbo | Ruta | Cambio |
| --- | --- | --- |
| GET | `/admissions/rooms` | Cada módulo suma `desksInUse` y `suggested` (uno solo en `true`) |
| GET | `/admissions/desk` | Suma `recent`: las últimas 10 atendidas hoy por esa cuenta en esa ventanilla |
| POST | `/admissions/tickets` | `roomId` pasa a ser opcional: sin él, el sistema usa el sugerido |

**Enviar al consultorio** (sección `admissions`):

| Verbo | Ruta | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- |
| GET | `/admissions/destinations` | — | `Destination[]` | — |
| POST | `/admissions/tickets/:id/refer` | `{ officeId, professionalId?, confirmDuplicate?, confirmNotHere? }` | `{ ticket, referral, alreadyApplied }` | ver abajo |
| POST | `/admissions/direct` | lo anterior + `{ deskId, firstName, lastName }` | 201 `{ ticket, referral }` | igual; además 403 sin `admission-register` |

```ts
interface Destination {
  office: { id: string; name: string; number: number | null; roomName: string | null; floor: string | null };
  available: boolean;              // false = hoy no hay a quién enviársela
  reason: string | null;           // por qué no
  doctors: {
    id: string; name: string; serviceName: string;
    waiting: number;               // en su fila ahora
    here: boolean;                 // tiene citas hoy o entró con su PIN
    hours: { from: string; to: string } | null;   // de su primera a su última cita
  }[];
}

interface Referral {               // también en AdmissionTicket.referral (o null)
  ticketId: string; number: number | null; label: string;   // "Turno 5" en la fila del médico
  status: TicketStatus;
  office: { id: string; name: string; number: number | null } | null;
  professional: { id: string; name: string } | null;
}
```

| Error al enviar | Código |
| --- | --- |
| El consultorio no está entre los suyos | 403 |
| Sin médico ese día, o el médico no atiende | 400 |
| Varios médicos en el consultorio y no se dijo cuál | 400 |
| Ya está en la fila de ese médico (mismo nombre) | 409 `already_waiting` → `confirmDuplicate: true` |
| Tiene cita hoy con ese médico y no ha llegado (mismo nombre) | 409 `has_appointment` + `appointment { id, time }` → `confirmDuplicate: true` |
| El médico no tiene citas hoy ni ha entrado | 409 `doctor_not_here` → `confirmNotHere: true` |
| No la llamó esta cuenta | 403 |
| Todavía espera, "no se presentó", anulada o de otro día | 409 / 400 |
| Ya se envió y el médico ya la llamó | 409 |

**Consultorio del médico** (SPEC-15): `GET /doctor/desk` → cada turno suma
`fromAdmissions: boolean`, y la respuesta suma `referred`: sus personas de hoy
sin cita, con `group`, `queuePosition`, `recoverable` y `recallEndedAt` (como
la agenda), para poder volver a llamar o confirmar a quien no tiene cita.

### Reglas de negocio

**Televisor**

1. Las ventanillas de una sala salen en los televisores de esa sala que tengan
   `showAdmissions`, y en ninguno de otra. Sin él: ni casilla, ni llamado, ni voz.
2. `show: 'none'` = ningún consultorio. Al menos una de las dos cosas.
3. Los televisores que ya existen quedan igual que hoy (`showAdmissions: true`).

**Nombre**

4. Se llaman **ventanillas** en todo mensaje, en el nombre de fábrica
   (`Ventanilla 3`; si ese nombre ya lo tiene otro consultorio, `Ventanilla 3
   Admisiones`) y en la voz de fábrica (`admisiones, ventanilla {number}`).
5. Las rutas y campos siguen siendo `desks` (no cambia el contrato).
6. La sección `counter` (SPEC-28) se rotula **Turnos por servicio**, para no
   confundirla con las ventanillas de admisión.

**Módulo sugerido** (desde SPEC-47 es solo una ayuda: con varias admisiones, registrar
sin `roomId` da 400)

7. Una ventanilla está **en uso** si tiene a alguien llamado, si llamó o cerró a
   alguien en los últimos 30 minutos, o si su pantalla se pidió en los últimos
   3 (el frontend la vuelve a pedir cada 60 s). Sin eso, un módulo atendido
   pero sin fila nunca se sugeriría. Lo de la pantalla vive en memoria.
8. Se sugiere el módulo con menor `(personas esperando + 1) / ventanillas en
   uso`. Si ninguno tiene ventanillas en uso, se usan las activas. Empate: el
   de más ventanillas; luego, el orden de las salas.
9. Si la cuenta tiene sala fija, se sugiere siempre la suya.

**Enviar**

10. La admisionista envía solo a **sus** consultorios; el administrador, a todos
    los que atienden con médico.
11. Un destino está disponible si hoy hay un médico activo en ese consultorio
    (contando los consultorios temporales, SPEC-09). Con varios, se elige; si
    solo uno está aquí hoy (`here`), se usa ese. `here` = entró con su PIN y
    sigue activo, o su última cita fue hace no más de una hora.
12. Enviar **cierra** el turno de admisión como atendido y **crea** el del
    médico en una sola transacción: o las dos cosas o ninguna.
13. El turno del médico lleva el nombre tal como se registró, su propio número
    (SPEC-39) y **la hora del envío como su lugar** en la fila: queda después
    de las citas de antes de esa hora y antes de las de después. Como todo
    puntual, va antes de quien llegó tarde a su cita.
14. Enviar otra vez al mismo sitio (doble toque) no crea otro: `alreadyApplied`.
    A otro sitio, mientras el médico no la haya llamado: se anula el turno
    anterior y se crea el nuevo.
15. También se puede enviar a quien ya se marcó como atendida hoy (se olvidó
    enviarla). A quien "no se presentó", no.
16. **Envío directo** (sin portero, la persona ya está enfrente): registra a la
    persona como atendida en esa ventanilla, sin llamarla por el televisor, y la
    envía. No toca a quien esté esperando ni a quien esa ventanilla tenga abierta.
17. Se registran `ADMISION_ENVIADA` (consultorio, médico, si se cambió el
    destino) y el alta directa como `ADMISION_REGISTRADA`.

## Decisiones

- **D1** (el dueño, 2026-12-21): un televisor puede mostrar consultorios,
  admisiones o ambas cosas. Las salas no llevan tipo.
- **D2** (propuesta aceptada): el lugar en la fila del médico es la hora del envío.
- **D3** (propuesta aceptada): la pantalla `counter` pasa a "Turnos por servicio".
- **D4** (propuesta aceptada): sin médico ese día, el consultorio no se puede elegir.

## Sin cambios / fuera de alcance

- Enviar a un servicio sin médico (de fila compartida, SPEC-28).
- Quien **ya tiene cita** hoy con ese médico: su llegada se registra desde la
  agenda (SPEC-13), que respeta la hora de su cita. Aquí solo se avisa
  (`has_appointment`).
- Estadísticas y reportes cuentan los dos turnos (el de admisión y el del
  médico): son dos atenciones.
- Agendar la cita desde esta pantalla (se hace en Agenda).
- Que un televisor muestre las ventanillas de otra sala.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/screens/**`, `src/screen-filter/**` | `none`, `showAdmissions` y su filtro |
| `src/auth/entities/user-referral-office.entity.ts`, `src/users/**` | Consultorios de la admisionista |
| `src/admissions/referrals.service.ts` | Nuevo: destinos, enviar, envío directo |
| `src/admissions/**` | Ventanillas, módulo sugerido, `referral` en la persona |
| `src/tickets/**` | `referredFromId`, crear el turno del médico |
| `src/doctor-desk/**` | `fromAdmissions`, `referred` |
| `scripts/sql/spec41-ventanillas.sql` | Columnas (fuera de dev) y renombrar puestos y frase |

## Para el frontend

Prompt en `docs/prompts/SPEC-41-frontend.md`.

## Criterios de aceptación

1. Un televisor con solo consultorios no recibe ventanillas ni sus llamados;
   uno con solo admisiones no recibe consultorios; con ambos, los dos. Ninguno → 400.
2. Las ventanillas nuevas nacen "Ventanilla N" y la voz dice "ventanilla".
3. El módulo sugerido es el menos cargado; registrar sin sala usa ese.
4. Asignar consultorios a una admisionista; solo ve y usa los suyos (403 si no).
5. Llamar y enviar: el turno de admisión queda atendido, la persona aparece en
   la fila del médico, él la llama y sale en el televisor de consultorios.
6. Doble toque no duplica; cambiar de destino mueve; ya llamada → 409.
7. Sin portero: registrar y enviar en un paso.
8. Sin médico → 400; médico que no está → 409 con confirmación.
9. Otro negocio → 404/403. `build`, `lint` y `test` sin errores.

## Progreso

- [x] Aprobación del dueño (2026-12-21)
- [x] Televisor: `none` y `showAdmissions`
- [x] Ventanillas: nombre, voz y mensajes; módulo sugerido
- [x] Consultorios de la admisionista (usuarios)
- [x] Destinos, enviar y envío directo
- [x] Consultorio del médico: `fromAdmissions` y `referred`
- [x] SQL
- [x] Verificación contra la API
- [x] Prompt para el frontend

## Resultado

Verificada el 2026-12-21 en un negocio propio: **87/87 en vivo** contra la API
(SSE real de cuatro televisores, del personal y del consultorio) y **441
pruebas unitarias**; `build` y `lint` limpios.

- Base local: respaldo `pg_dump` y `scripts/sql/spec41-ventanillas.sql`
  corridos ("puesto 1/2/3" de `prueba` → "Ventanilla 1/2/3"). Fuera de dev, el
  mismo archivo va **antes** de desplegar.
- Orden de candados: ventanilla → sala → médico → código → número.
