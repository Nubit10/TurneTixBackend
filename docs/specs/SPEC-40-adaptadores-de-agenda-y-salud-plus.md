# SPEC-40 — Adaptadores de agenda: Salud Plus como adaptador propio

Estado: verificada (2026-12-18, contra un servidor que imita a Salud Plus; aprobada con D1–D4 recomendadas; v2). Alcance: `src/integrations/connector`
(se parte en adaptadores), adaptador nuevo `saludplus`. Reemplaza la forma de
configurar el conector de SPEC-34 para Salud Plus; el conector genérico de
SPEC-34 sigue igual, como un adaptador más. No cambia la carga por archivo
(SPEC-10), que queda de respaldo, ni el núcleo de SPEC-32.

## Problema

El conector de SPEC-34 es **genérico**: el administrador describe en un
formulario cómo entrar, qué URL pedir y en qué ruta JSON está cada campo.
Sirve para cualquier sistema, pero para Salud Plus obliga a que alguien
escriba a mano rutas como `$.result[*].idCita` y una tabla de estados, y
cualquier error deja el negocio sin agenda.

Ahora tenemos la **documentación real** de Salud Plus
(`https://api-pruebas.saludplus.co/scalar/`, módulos *Salud Plus* y
*Citas*). Su API es fija y la conocemos, así que no tiene sentido que cada
hospital la describa: DigiTurno debe **saber hablar con Salud Plus** y pedir
solo las credenciales.

Lo que dice su documentación (leída el 2026-12-18):

- **Token de servidor a servidor** — `POST /api/auth/token` con
  `{ clientId, clientSecret, idInstitucion }` → `{ result: { token,
  expiresIn } }` (segundos; hoy ~24 h). Sin refresh token: al vencer, se
  vuelve a pedir. 401 si el cliente no existe, está inactivo o el secreto
  no coincide. El token va en `Authorization: Bearer <token>` y sirve para
  cualquier API de Salud Plus que el usuario de integración tenga permitida.
- **Citas de un rango** — `GET /api/citas/asignar-citas/citas-rango`
  `?fechaInicial=AAAA-MM-DD&fechaFinal=AAAA-MM-DD&PageNumber&PageSize`
  (máx. 500 por página, `meta.hasNextPage`), `incluirCanceladas`,
  `idUsuario` (un profesional). "Pensado para terceros, p. ej. las citas de
  hoy". Cada cita: `idCita`, `fechaHoraInicio`, `fechaHoraFin`, `estado`
  (`Asignada`, `Admisionada`, `Incumplida`, `Cancelada`), `tipoAtencion`,
  `idUsuario` + `profesional`, `idConsultorio` + `consultorio`, `sede`,
  `idProcedimiento`, `consulta`, `entidad`.
- **Esa lista no trae al paciente** (lo dice la documentación: "No devuelve
  datos del paciente"). El documento y el nombre solo salen en
  `GET /api/citas/asignar-citas/detalle?idCita=` (`documentoPaciente`,
  `nombrePaciente`, `codigoProcedimiento`…), **una cita por llamada**.
- Toda respuesta viene en el sobre `{ isSuccessful, isError, errorMessage,
  messages, meta, result }`.
- Ambientes: `api-pruebas.saludplus.co`, `api-preprod.saludplus.co`,
  `api.saludplus.co`.

## Solución

### Adaptadores

El conector se parte en **un motor común** y **adaptadores**. El motor es lo
que ya existe y no cambia: el ciclo cada minuto, el horario, "Probar",
"Sincronizar ahora", `replaceDayItems`, la protección del 50 %, los avisos
`connector.changed` y el estado. El adaptador es lo único que sabe de
**un** sistema:

```ts
interface AgendaAdapter {
  kind: 'generic' | 'saludplus';          // el catálogo de adaptadores
  validate(config, secrets): ConfigError | null;
  /** Las citas de un día, ya en la forma de DigiTurno. Sin guardar nada. */
  readDay(date, run): Promise<{
    items: MappedAppointment[];            // la misma forma de hoy
    errors: MappingError[];
    otherDay: number;
  }>;
}
```

| Adaptador | Qué configura el administrador | Qué sabe por sí solo |
| --- | --- | --- |
| `generic` (SPEC-34, sin cambios) | Todo: credenciales, petición, mapeo | Nada |
| `saludplus` (nuevo) | Ambiente, `clientId`, `clientSecret` (cifrado), `idInstitucion` y el calendario | El token, la URL, la paginación, el sobre, los estados, el detalle del paciente y cómo leer fecha y hora |

Un negocio sigue teniendo **un** conector (D3 de SPEC-34), ahora con
`adapter: 'generic' | 'saludplus'`. Los conectores que ya existen quedan
como `generic`. Agregar otro sistema mañana = escribir otro adaptador, sin
tocar el motor.

### Cómo trabaja el adaptador de Salud Plus

```
cada ciclo, por cada día (hoy, o hoy y mañana)
  1. token: el guardado en memoria si le quedan > 5 min;
     si no, POST /api/auth/token { clientId, clientSecret, idInstitucion }
     (un 401 en cualquier llamada → token nuevo y se reintenta UNA vez)
  2. GET citas-rango?fechaInicial=D&fechaFinal=D&incluirCanceladas=true
     &PageSize=500&PageNumber=1,2,… hasta hasNextPage = false (tope 50 páginas)
  3. por cada cita que DigiTurno NO conoce todavía (o le falta el paciente):
     GET detalle?idCita=… → documento y nombre del paciente
     (las ya conocidas reusan lo guardado: no se piden otra vez)
  4. a la forma de DigiTurno:
       externalId      ← "sp-<idCita>"
       professionalId  ← el médico enlazado a su idUsuario (ver D2, v2)
       date, time      ← fechaHoraInicio (hora del negocio)
       patientDocument ← documentoPaciente,  patientName ← nombrePaciente
       procedure       ← consulta,           cups ← idProcedimiento
       status          ← Asignada → SCHEDULED, Cancelada → CANCELLED,
                         Admisionada → SCHEDULED (D3), Incumplida → IGNORE
  5. el motor hace lo de siempre (upsert, cancelar lo que dejó de venir)
```

### Configuración (`PUT /integration-connector`)

```json
{
  "adapter": "saludplus",
  "integrationId": "…",           // la conexión de SPEC-32, como hoy
  "isActive": true,
  "saludplus": {
    "environment": "pruebas",     // pruebas | preprod | produccion
    "clientId": "digiturno-hospital",
    "idInstitucion": 1
  },
  "secrets": { "clientSecret": "…" },   // cifrado; nunca vuelve
  "schedule": { "everyMinutes": 10, "from": "06:00", "to": "20:00", "days": "today" }
}
```

Con `adapter: "generic"` el cuerpo es el de SPEC-34, sin cambios (si falta
`adapter`, es `generic`: el frontend de hoy sigue funcionando).

"Probar" con Salud Plus: pide el token, la primera página de hoy y el
detalle de hasta 5 citas; muestra cuántas hay, las 5 como las entendió
DigiTurno (paciente tapado) y los médicos que no se reconocen. No guarda
nada. Errores con mensaje claro: "Salud Plus no aceptó el clientId o el
secreto." (401 del token), "El usuario de integración no tiene permiso para
leer citas." (403), "Salud Plus no responde." (red/5xx/tiempo).

### Reglas

1. Las URL de Salud Plus son **fijas** por ambiente (lista cerrada en el
   código): no se escribe ninguna URL, así que no hay riesgo de que el
   conector llame a una dirección interna.
2. El token vive solo en memoria y nunca se registra ni se devuelve. El
   `clientSecret` se guarda cifrado (SPEC-03), como los secretos de hoy.
3. **Detalle solo de lo nuevo:** una cita ya guardada con su paciente no se
   vuelve a pedir; si en Salud Plus cambian el paciente de una cita (raro),
   no se entera hasta que cambie el `idCita`. Como mucho **4 detalles a la
   vez** y **300 por ciclo**; lo que quede, en el siguiente ciclo (la cita
   se crea cuando ya tiene paciente).
4. Una cita sin documento o sin nombre en el detalle → error de mapeo (no
   se crea, se cuenta y se muestra), como hoy.
5. Si la lista o el token fallan, no se cancela nada (regla 2 de SPEC-34).
   Si falla solo un detalle, esa cita queda para el siguiente ciclo y **no**
   cuenta como "dejó de venir".
6. Todo lo demás del motor (horario, 50 %, avisos, `causedBy`) igual que en
   SPEC-34.

### Decisiones

> Decisión D1 (resuelta 2026-12-18: la recomendada) — **El paciente.** La lista no lo trae; pedir el
> detalle de cada cita nueva es una llamada por cita (unas cientos la
> primera vez del día, luego solo las nuevas). Opciones: (a) **pedir el
> detalle de cada cita nueva** (funciona ya, con los topes de la regla 3);
> (b) pedirle a Salud Plus que agregue `documentoPaciente` y
> `nombrePaciente` a `citas-rango` para su usuario de integración, y
> mientras tanto (a). **Recomendada: (b) con (a) mientras tanto.** Sin el
> paciente no hay turno con nombre (SPEC-39) ni búsqueda por documento en
> la llegada.

> Decisión D2 (resuelta 2026-12-18: la recomendada) — **Qué médico es.** Salud Plus identifica al
> profesional por `idUsuario` (y su nombre en `profesional`). Opciones:
> (a) `professionalKey = "sp-<idUsuario>"` y el administrador lo enlaza una
> vez a su médico de DigiTurno (pantalla de "médicos sin enlazar" en
> Probar); (b) **enlazar solo por nombre la primera vez** (con los alias de
> SPEC-10) y guardar `sp-<idUsuario>` en `externalKey`; si no hay
> coincidencia exacta, queda en "sin enlazar" para hacerlo a mano.
> **Recomendada: (b).** (Crear médicos nuevos desde Salud Plus queda fuera:
> D2 de SPEC-34, solo agenda.)

> Decisión D3 (resuelta 2026-12-18: la recomendada) — **"Admisionada".** En Salud Plus significa que el
> paciente ya fue admitido (llegó y pasó por admisiones). Opciones:
> (a) **tratarla como programada** (la llegada se sigue registrando en
> DigiTurno, como hoy); (b) registrar la llegada sola en DigiTurno cuando
> pase a Admisionada (el turno nace sin que nadie toque nada). **Recomendada:
> (a) ahora** y (b) en una spec aparte cuando el hospital lo pida, porque
> cambia el flujo de la recepción.

> Decisión D4 (resuelta 2026-12-18: la recomendada) — **El consultorio.** Cada cita trae `idConsultorio`
> y `consultorio`. Opciones: (a) **ignorarlo**: el consultorio sale de la
> parrilla de DigiTurno, como hoy; (b) usarlo para ubicar al médico ese día.
> **Recomendada: (a)**; (b) necesita enlazar los consultorios de los dos
> sistemas.

## v2 (2026-12-18, al implementar; no cambia el alcance)

- **D2, dónde se guarda el enlace.** Los médicos que vinieron del reporte
  (SPEC-10) ya usan `externalKey` (su nombre normalizado): escribir ahí
  `sp-<idUsuario>` rompería la carga por archivo. El enlace se guarda **en
  el conector**: `professionalLinks: { "<idUsuario>": "<professionalId>" }`.
  Por cada cita: si su `idUsuario` está enlazado, ese médico; si no, se busca
  un médico **activo** con el mismo nombre (`comparableName` de SPEC-10, sin
  tildes ni mayúsculas) y, si hay **exactamente uno**, se enlaza y se guarda
  solo. Si no, la cita no se carga (no se cancela) y el médico sale en
  `unlinked` (`{ externalUserId, name, appointments }`) del resumen y de
  "Probar".
- **Enlazar a mano:** `PUT /integration-connector/professional-links`
  `{ externalUserId: "123", professionalId: "<uuid>" | null }` (null
  desenlaza) → `{ connector }`. 404 si el médico no es del negocio; 400 si
  el conector no es de Salud Plus.
- **Paciente ya conocido:** sale de la cita guardada con `externalId =
  "sp-<idCita>"` (su documento y nombre): no hace falta otra tabla.
- **Fecha y hora:** `fechaHoraInicio` sin zona es la hora del negocio; con
  zona (`Z` u offset) se pasa a la hora del negocio.
- **Ambiente `local`** solo en dev (`STAGE=dev`) y con
  `SALUDPLUS_DEV_URL` en `.env`: para verificar con un servidor que imita a
  Salud Plus. Fuera de dev, 400.
- El ejemplo del dueño manda una cabecera `Authorization` al pedir el token;
  la documentación no la pide y no se manda. Si `api-pruebas` la exigiera,
  se agrega como secreto opcional.
- **Memoria de pacientes por día.** Una cita que el núcleo rechaza (p. ej.
  el paciente ya tiene otra a esa hora) no queda guardada, y sin memoria
  costaría un detalle por ciclo. El adaptador recuerda, por conector y por
  día, los pacientes ya pedidos (tope 50 000), y las citas que Salud Plus
  dio **sin** paciente no se vuelven a preguntar hasta 30 minutos después.
  Se olvida al guardar o borrar el conector y al reiniciar la API (entonces
  sale de la base como antes). "Probar" con una configuración sin guardar
  no deja memoria.

## Sin cambios / fuera de alcance

- El conector genérico (SPEC-34): mismo contrato y comportamiento.
- Entrar con el usuario de Salud Plus (SPEC-33): sigue siendo su "API de
  login" configurable. Pasarlo a un adaptador de Salud Plus sería otra spec
  (su `POST /api/auth/Login` ya está documentado).
- Escribir en Salud Plus (llamados, admisiones, su sala de espera): nada.
- Catálogo de médicos y servicios desde Salud Plus.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/integrations/connector/adapters/agenda-adapter.ts` | Nuevo: la interfaz y el registro de adaptadores |
| `src/integrations/connector/adapters/generic.adapter.ts` | Nuevo: lo de hoy (petición + mapeo de SPEC-34) movido aquí, sin cambios |
| `src/integrations/connector/adapters/saludplus/*` | Nuevo: ambientes, token, `citas-rango`, `detalle`, estados, lectura de fecha y hora (puro, con pruebas) |
| `src/integrations/connector/entities/integration-connector.entity.ts` | `adapter` (por defecto `generic`), `saludplus` (jsonb, null en genéricos) |
| `src/integrations/connector/helpers/connector-config.ts` | Validación por adaptador |
| `src/integrations/connector/connector.service.ts` | El motor llama al adaptador; enlazar médicos (D2) |
| `docs/prompts/SPEC-40-frontend.md` | Nuevo: el selector de adaptador y el formulario corto de Salud Plus |

## Criterios de aceptación

1. Un conector guardado antes de esta spec sigue sincronizando igual (es
   `generic`), y el `PUT` sin `adapter` se comporta como hoy.
2. Con `adapter: "saludplus"` y credenciales buenas, "Probar" trae las
   citas de hoy con paciente; con secreto malo → 400/422 con
   "Salud Plus no aceptó el clientId o el secreto." y nada guardado.
3. El token se pide una vez y se reusa; vencido o con 401 se pide otro y la
   petición se repite una sola vez.
4. Paginación: 1 200 citas en 3 páginas llegan todas.
5. El detalle se pide solo para citas nuevas; un segundo ciclo sin cambios
   no hace ninguna llamada de detalle.
6. `Cancelada` cancela; `Incumplida` no toca nada; una cita que deja de
   venir se cancela (regla 1 de SPEC-34).
7. Un médico se enlaza según D2 y los que no, salen en "sin enlazar".
8. El secreto no vuelve en ninguna respuesta ni en el log.
9. Verificación con un servidor que imita Salud Plus (token, sobre,
   páginas, detalle) y, si el dueño da credenciales de `api-pruebas`, contra
   Salud Plus de verdad.
10. `npm run build` y `npm run lint` sin errores; unitarias del adaptador.

## Progreso

- [x] D1–D4 decididas (las recomendadas, 2026-12-18)
- [x] Spec aprobada por el dueño (2026-12-18)
- [x] Motor y adaptador `generic` (sin cambios de comportamiento)
- [x] Adaptador `saludplus`: token, lista, detalle, estados
- [x] Enlazar médicos (D2)
- [x] Verificación con servidor simulado (37/37)
- [ ] Verificación contra `api-pruebas` (credenciales del dueño)
- [x] Prompt para el frontend (`docs/prompts/SPEC-40-frontend.md`)

## Resultado

**2026-12-18 — 37/37 en vivo** contra la API del 3010 y un servidor que
imita a Salud Plus (token, sobre `isSuccessful/meta/result`, `citas-rango`
paginado de 500, `detalle`, 401 por token vencido, 403), con el ambiente
`local` (`SALUDPLUS_DEV_URL`). **430 unitarias** (9 nuevas en
`saludplus-api.spec.ts`), `npm run build` y `npm run lint` limpios.

Lo comprobado, por criterio:

1. Conector genérico guardado sin `adapter` → `generic`; "Probar" igual que
   SPEC-34.
2. Secreto malo → `ok:false` "Salud Plus no aceptó el clientId o el
   secreto." y nada guardado; sin secreto al pasar a Salud Plus → 400
   `secrets.clientSecret` (no hereda los del genérico); `request` o ambiente
   desconocido → 400 con su `field`.
3. Un solo token para "Probar" y todos los ciclos; con el token revocado
   (401) se pide otro y el ciclo termina bien.
4. 1 100 citas de hoy en 3 páginas: `received` 1 100.
5. Primer ciclo: 300 detalles (tope) y `pendingPatient`; los siguientes
   completan; un ciclo sin cambios: **0** detalles (tampoco las 2 que Salud
   Plus dio sin paciente, que quedan como error `paciente`).
6. Cancelada → cancelada; Incumplida → sin tocar; Admisionada →
   programada; la que deja de venir → cancelada; 403 → falla con "no tiene
   permiso para leer citas" sin cancelar nada.
7. Dos médicos enlazados solos por nombre (mayúsculas y tildes distintas);
   el desconocido en `unlinked` con sus citas; enlazarlo a mano carga sus
   citas; `null` lo desenlaza; 404 con un médico de otro negocio; 400 con
   un idUsuario no numérico.
8. El secreto no vuelve (`secretsSet.clientSecret: true`), se guarda
   cifrado y ni el secreto ni el token aparecen en el log.
9. Hora con zona (`12:20Z`) → 07:20 del negocio; 973 citas cargadas = las
   esperadas.

Al implementar apareció la memoria de pacientes (v2): sin ella, una cita
rechazada por el núcleo pedía su detalle en cada ciclo.

**Falta:** probarlo contra `api-pruebas` con credenciales reales (el dueño
las pone en el formulario, no en el chat). Datos de prueba: las citas
`sp-*` de hoy en `prueba` quedaron **canceladas** y el conector de prueba
borrado.
