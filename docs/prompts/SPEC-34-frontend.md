# Prompt para el frontend — SPEC-34: Conector con el sistema del negocio

> **Estado del backend:** SPEC-34 está **implementada y verificada**. Se puede
> probar por el túnel (`docs/NGROK.md`; cabecera `ngrok-skip-browser-warning: 1`).
> Spec completa: `docs/specs/SPEC-34-conector-con-el-sistema-del-negocio.md`.

Este prompt **se suma** a `SPEC-32-frontend.md` (panel de Integraciones). Solo
añade lo que se dice aquí.

## 0. Qué es, en una frase

Hay sistemas que no saben mandarnos la agenda. Para esos, **DigiTurno entra a
su sistema** con las credenciales del negocio, pide la agenda cada N minutos y
la carga sola. Se configura en un formulario: no se programa nada por
cliente. Hay **uno por negocio**.

## 1. Dónde va

En **Integraciones** (sección `integrations`), una pestaña o tarjeta
**"Traer la agenda de su sistema"**. Necesita una conexión de SPEC-32 con el
permiso `appointments:write`: si no hay, ofrece crearla.

## 2. Rutas

```
GET    /api/integration-connector          → { connector: Connector | null }
PUT    /api/integration-connector          → { connector }        (crear o reemplazar)
DELETE /api/integration-connector          → 204
POST   /api/integration-connector/test     → TestResult           (no guarda nada)
POST   /api/integration-connector/sync     → { connector }        (sincroniza ya; 409 si ya corre)
```

Errores de `PUT` y `test`: **400** `{ field: "mapping.listPath", message }`.
Pinta el mensaje **junto al campo** que dice `field`.

## 3. Tipos

```ts
type AuthType = 'none' | 'basic' | 'bearer' | 'header' | 'login' | 'oauth2';
type DateFormat = 'YYYY-MM-DD' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'DD-MM-YYYY' | 'YYYYMMDD' | 'ISO';

interface ConnectorBody {                 // lo que mandas en PUT (y en test, opcional)
  integrationId: string;                  // conexión de SPEC-32 con appointments:write
  isActive?: boolean;                     // false = no corre solo (Probar y Sincronizar sí)
  auth: {
    type: AuthType;
    username?: string;                    // basic, login
    headerName?: string;                  // header (p. ej. "X-Api-Key")
    loginUrl?: string;                    // login
    loginBody?: string;                   // login: '{"usuario":"{{username}}","clave":"{{password}}"}'
    tokenPath?: string;                   // login: '$.data.token'
    tokenTtlMinutes?: number;             // login: 1–1440 (30)
    tokenUrl?: string; clientId?: string; scope?: string;   // oauth2
  };
  secrets?: {                             // SOLO los que cambian. Si no mandas uno, se conserva
    password?: string; token?: string; headerValue?: string; clientSecret?: string;
  };
  request: {
    method?: 'GET' | 'POST';              // GET
    url: string;                          // 'https://his.x.com/citas?fecha={{dateFormatted}}&pagina={{page}}&sede={{sede}}'
    headers?: Record<string, string>;
    body?: string | null;                 // solo POST
    variables?: Record<string, string>;   // { sede: 'principal' } → {{sede}}
    pagination?: { type: 'none' | 'page' | 'cursor'; startAt?: 0 | 1; cursorPath?: string; maxPages?: number };
  };
  mapping: {
    listPath: string;                     // '$.data.citas'
    dateFormat?: DateFormat;              // 'YYYY-MM-DD'
    fields: {
      externalId: string; patientDocument: string; patientName: string;
      professionalKey: string; date: string;
      time?: string;                      // obligatorio salvo dateFormat 'ISO'
      documentType?: string; serviceKey?: string; status?: string; procedure?: string; cups?: string;
    };
    statusMap?: Record<string, 'SCHEDULED' | 'CANCELLED' | 'IGNORE'>;   // { ANULADA: 'CANCELLED' }
  };
  schedule?: { everyMinutes?: number; from?: string; to?: string; days?: 'today' | 'todayAndTomorrow' };
  // 5–60 (10), '06:00'–'20:00', 'today'
}

interface Connector extends Omit<ConnectorBody, 'secrets'> {
  id: string;
  integrationName: string | null;
  secretsSet: { password: boolean; token: boolean; headerValue: boolean; clientSecret: boolean };
  state: {
    running: boolean;
    lastRunAt: string | null; lastSuccessAt: string | null;
    lastStatus: 'ok' | 'failed' | 'stopped' | null;
    lastError: string | null;
    lastSummary: { days: DaySummary[] } | null;
    consecutiveFailures: number;
  };
  updatedAt: string | null;
}

interface DaySummary {
  date: string; received: number; created: number; updated: number; unchanged: number;
  failed: number; cancelled: number; ignored: number; otherDay: number; mappingErrors: number;
  errors: { externalId: string | null; field: string | null; message: string }[];   // hasta 20
}

type TestResult =
  | { ok: true; date: string; received: number; valid: number; ignored: number; otherDay: number;
      errors: { index: number; externalId: string | null; field: string; message: string }[];
      preview: { externalId: string; patient: { document: string; name: string; documentType?: string };
                 professionalKey: string; serviceKey?: string; date: string; time: string; status?: 'CANCELLED' }[] }
  | { ok: false; date: string; error: string };
```

Las rutas JSON van como `$.a.b`, `$.lista[0].id` (sin comodines).

## 4. El formulario (4 bloques)

1. **Credenciales:** un selector de tipo que muestra solo sus campos. Los
   secretos como campos de contraseña **vacíos**, con "Guardado ✓" si
   `secretsSet.x` es `true` y "Escribe uno nuevo para cambiarlo". Nunca
   mandes un secreto vacío: si el campo está vacío, no lo mandes.
2. **Petición:** método, URL, cabeceras (clave/valor), cuerpo (solo POST),
   variables (clave/valor) y paginación. Al lado de la URL, ayuda con los
   marcadores: `{{date}}` (2026-12-13), `{{dateFormatted}}` (en el formato de
   fecha elegido), `{{page}}`, `{{cursor}}` y las variables.
3. **Lectura:** ruta de la lista, formato de fecha y una fila por campo de
   DigiTurno (obligatorios marcados), más la tabla de estados (su valor →
   Programada / Cancelada / Ignorar).
4. **Calendario:** cada cuántos minutos, de qué hora a qué hora, hoy u hoy y
   mañana, e interruptor **Encendido**.

Botones: **Probar** (manda el formulario actual a `test`, sin guardar),
**Guardar** (`PUT`), **Sincronizar ahora** (`sync`) y **Borrar**.

**Probar** muestra: recibidas / válidas / ignoradas / de otro día, la tabla
con las 5 primeras **como las entendió DigiTurno** (el paciente ya viene
tapado) y los errores de lectura (`#índice`, id, campo, motivo). Con
`ok: false`, el `error` en rojo.

## 5. Estado y avisos

- Tarjeta de estado: "Última sincronización: hace 3 min ✓" o
  "Falló: <lastError>" / "Detenida: <lastError>", "Último éxito …", y por
  día: creadas, actualizadas, sin cambios, canceladas, con error (desplegable
  con `errors`).
- `stopped` = la respuesta borraría más de la mitad de las citas del día: no
  se cambió nada. Dilo así, en ámbar.
- En el canal en vivo del personal (`/realtime/stream`) llega
  `connector.changed { status, failures, message }` al **3.er fallo
  seguido**, al **detenerse** y al **volver a funcionar**. Con `failed` o
  `stopped`, avisa al administrador (banner o toast) y relee `GET`.
- Mientras `state.running`, deshabilita "Sincronizar ahora".

## 6. Prueba final (por el túnel)

1. En Integraciones, crea una conexión con `appointments:write`.
2. Abre "Traer la agenda", elige esa conexión y llena el formulario con
   un servicio de prueba (o guárdalo con una URL inventada: `Probar` debe
   mostrar el error en rojo, no romper la pantalla).
3. Guarda con un campo mal (p. ej. ruta `data.citas`): el error aparece
   junto a "Ruta de la lista".
4. Guarda bien, recarga: los secretos salen como "Guardado ✓", sin valor.
5. "Sincronizar ahora": la tarjeta de estado cambia sola.
