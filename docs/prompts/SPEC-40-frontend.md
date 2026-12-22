# Prompt para el frontend — SPEC-40: Adaptadores de agenda (Salud Plus propio)

> **Estado del backend:** SPEC-40 está **implementada y verificada** (contra
> un servidor que imita a Salud Plus; falta probarla contra `api-pruebas` con
> credenciales reales). Se puede probar por el túnel (`docs/NGROK.md`;
> cabecera `ngrok-skip-browser-warning: 1`).
> Spec: `docs/specs/SPEC-40-adaptadores-de-agenda-y-salud-plus.md`.

Este prompt **se suma** a `SPEC-34-frontend.md` (el conector "Traer la agenda
de su sistema"). Todo lo de SPEC-34 sigue igual; aquí se agrega un **selector
de sistema** y un **formulario corto para Salud Plus**.

## 0. Qué cambia, en una frase

El conector ahora tiene **adaptadores**. "Otro sistema" es el formulario
genérico de SPEC-34 (credenciales, URL, mapeo). **"Salud Plus"** pide solo
**ambiente, clientId, secreto e institución**: DigiTurno ya sabe hablar con
su API (token, citas del día, paciente de cada cita). Sigue habiendo **un
conector por negocio**.

## 1. Rutas

Las mismas de SPEC-34, más una:

```
GET    /api/integration-connector                     → { connector: Connector | null }
PUT    /api/integration-connector                     → { connector }
DELETE /api/integration-connector                     → 204
POST   /api/integration-connector/test                → TestResult (no guarda)
POST   /api/integration-connector/sync                → { connector }
PUT    /api/integration-connector/professional-links  → { connector }   ← NUEVA
```

Errores de `PUT`/`test`: **400** `{ field, message }` como siempre.

## 2. Tipos

```ts
type Adapter = 'generic' | 'saludplus';
type SaludPlusEnvironment = 'pruebas' | 'preprod' | 'produccion'; // 'local' existe solo en desarrollo: NO lo muestres

// PUT con Salud Plus:
interface SaludPlusBody {
  adapter: 'saludplus';
  integrationId: string;          // conexión de SPEC-32 con appointments:write (igual que antes)
  isActive?: boolean;
  saludplus: {
    environment: SaludPlusEnvironment;
    clientId: string;             // ≤ 200
    idInstitucion?: number | null; // entero ≥ 1; vacío = el del cliente
  };
  secrets?: { clientSecret?: string }; // obligatorio la primera vez; después, solo si cambia
  schedule?: ConnectorSchedule;   // igual que SPEC-34
}
// PUT genérico: el cuerpo de SPEC-34, con adapter: 'generic' (o sin adapter).

// Lo que llega en GET / PUT / sync (se suma a Connector de SPEC-34):
interface Connector {
  adapter: Adapter;
  saludplus: { environment: string; clientId: string; idInstitucion: number | null } | null;
  auth: … | null;      // null con Salud Plus
  request: … | null;   // null con Salud Plus
  mapping: … | null;   // null con Salud Plus
  professionalLinks: Record<string, string>; // idUsuario de Salud Plus → professionalId de DigiTurno
  secretsSet: { …; clientSecret: boolean };
  state: { …; lastSummary: { days: DaySummary[] } | null };
}

interface DaySummary {           // lo de SPEC-34, más:
  unlinked?: UnlinkedProfessional[]; // médicos de Salud Plus sin enlazar
  pendingPatient?: number;           // citas esperando el detalle del paciente (siguiente ciclo)
}
interface UnlinkedProfessional { externalUserId: string; name: string; appointments: number }

// "Probar" con Salud Plus suma unlinked y pendingPatient (mismas formas).
```

## 3. Pantalla "Traer la agenda de su sistema"

1. **Arriba, "¿Qué sistema usa el negocio?"** con dos tarjetas: **Salud
   Plus** y **Otro sistema**. Al abrir, marca la de `connector.adapter` (sin
   conector: ninguna marcada). Cambiar de tarjeta cambia el formulario de
   abajo; **no se guarda hasta "Guardar"**.
2. **Formulario de Salud Plus** (corto):
   - Conexión (el mismo selector de SPEC-34).
   - **Ambiente**: Pruebas / Preproducción / Producción.
   - **Client ID** (texto).
   - **Secreto** (contraseña). Si `secretsSet.clientSecret`, muéstralo como
     "•••••• guardado" con un botón "Cambiar"; solo se manda si se cambió.
   - **Institución** (número, opcional, ayuda: "El idInstitucion que te dio
     Salud Plus. Déjalo vacío si solo tienes una").
   - Calendario (cada cuántos minutos, horario, hoy / hoy y mañana): el de
     SPEC-34.
   - Ayuda fija: "Pídele a Salud Plus un usuario de integración
     (client_credentials) con permiso de **lectura en Asignar Citas**."
3. **Otro sistema**: el formulario de SPEC-34 tal cual.
4. **Pasarse de un sistema a otro** borra los secretos del anterior: si el
   usuario cambia de tarjeta y guarda, pide el secreto del nuevo (el servidor
   responde 400 `secrets.clientSecret` si falta).

## 4. "Probar" y el resumen con Salud Plus

Mismo botón y mismo cuadro de SPEC-34 (recibidas, válidas, 5 citas con el
paciente tapado, errores). Además:

- **Errores claros** (vienen en `error` con `ok: false`, muéstralos tal cual):
  "Salud Plus no aceptó el clientId o el secreto.", "El usuario de
  integración de Salud Plus no tiene permiso para leer citas.", "Salud Plus
  no responde: …".
- "Probar" lee **solo la primera página** (hasta 500) y el paciente de 5
  citas: dilo en el cuadro ("Muestra de la primera página").
- Si `pendingPatient > 0` en el resumen de una sincronización: "N citas
  esperan los datos del paciente; se cargan en los próximos ciclos." (Es
  normal la primera vez del día: DigiTurno pide el paciente de a 300 por
  ciclo.)
- Errores con `field: "paciente"`: "Salud Plus no trae el documento o el
  nombre del paciente de esta cita." Muéstralos en la lista de errores de
  siempre.

## 5. Médicos sin enlazar (nuevo)

Salud Plus identifica al médico por su `idUsuario`. DigiTurno lo enlaza
solo cuando hay **exactamente un** médico activo con el mismo nombre (sin
importar tildes ni mayúsculas). Los que no, llegan en `unlinked` (de "Probar"
y de `lastSummary.days[].unlinked`) y **sus citas no se cargan** hasta
enlazarlos.

- Si hay `unlinked`, muestra un aviso: **"N médicos de Salud Plus sin
  enlazar (M citas sin cargar)"** con un botón "Enlazar".
- El botón abre una tabla: nombre en Salud Plus, citas de hoy y un selector
  con los médicos de DigiTurno (`GET /professionals`, solo activos).
  Al elegir:

```json
PUT /api/integration-connector/professional-links
{ "externalUserId": "103", "professionalId": "8c1f…" }
→ 200 { connector }   // connector.professionalLinks["103"] = "8c1f…"
```

- Lista también los **ya enlazados** (`professionalLinks`, con el nombre del
  médico de DigiTurno) con un botón "Quitar enlace":
  `{ "externalUserId": "103", "professionalId": null }`.
- Errores: 400 (idUsuario no numérico, id inválido), 404 "Ese médico no
  existe en este negocio.", 400 "Enlazar médicos solo aplica al conector de
  Salud Plus.".
- Después de enlazar, sugiere "Sincronizar ahora".

## 6. Probar sin credenciales reales (simulador)

Mientras no haya credenciales de `api-pruebas`, el backend tiene un
**simulador de Salud Plus** (`scripts/simular-saludplus.mjs`), que el dueño
deja corriendo. Se usa con el ambiente **`local`**, que solo existe en
desarrollo: **no lo pongas en el selector**. Para probar, mándalo a mano
(consola del navegador, Postman o un selector oculto solo en dev):

```json
PUT /api/integration-connector
{
  "adapter": "saludplus",
  "integrationId": "<id de una conexión con appointments:write>",
  "isActive": false,
  "saludplus": { "environment": "local", "clientId": "digiturno", "idInstitucion": 1 },
  "secrets": { "clientSecret": "s3cr3t-de-prueba" }
}
```

(Son credenciales **del simulador**, no de Salud Plus.) `isActive: false`
para que no corra solo; "Probar" y "Sincronizar ahora" sí funcionan.

El simulador trae **12 citas de hoy**: tres médicos de `prueba` que se
enlazan solos (Álvaro Macea, Astrid Fadul y Carlos De León) y uno que **no
existe** (`idUsuario` 103, "MEDICO QUE NO EXISTE EN DIGITURNO", 2 citas
sin cargar). Hay una Cancelada, una Admisionada y una Incumplida.

Lo que debe verse:
- "Probar" con `clientSecret` cualquiera → "Salud Plus no aceptó el
  clientId o el secreto."
- "Probar" bien → `received: 12`, 5 citas con el paciente tapado y
  `unlinked` con el médico 103.
- "Sincronizar ahora" → resumen con citas creadas y el aviso "1 médico de
  Salud Plus sin enlazar".
- Enlazar el 103 a cualquier médico, sincronizar otra vez → se cargan sus 2
  citas (una viene sin paciente: sale en errores con `field: "paciente"`).
- Al terminar, `DELETE /api/integration-connector`.

## 7. Prueba final (por el túnel)

1. Con un conector genérico guardado: la pantalla abre en "Otro sistema" y
   todo funciona como antes.
2. Cambia a **Salud Plus**, ambiente **Pruebas**, clientId y secreto
   inventados → "Probar" muestra "Salud Plus no aceptó el clientId o el
   secreto." y nada se guardó.
3. Guarda sin secreto → error junto al campo Secreto.
4. Con credenciales reales de `api-pruebas` (si el dueño las tiene): Probar
   trae citas de hoy; Sincronizar crea citas; los médicos que no coinciden
   salen en "sin enlazar"; enlaza uno y sincroniza de nuevo.
5. Recarga: el secreto no aparece (solo "guardado").
