# Prompt para el frontend — SPEC-33: Entrar con el usuario del sistema del negocio

> **Retirado (2026-12-24)** por la SPEC-54: ya no se aplica.

> **Estado del backend:** SPEC-33 está **implementada y verificada**. Se puede
> probar por el túnel (`docs/NGROK.md`; cabecera `ngrok-skip-browser-warning: 1`).
> Spec completa: `docs/specs/SPEC-33-entrar-con-el-usuario-del-sistema-del-negocio.md`.

Este prompt **se suma** a los de Integraciones (SPEC-32/34) y Usuarios. Solo
añade lo que se dice aquí.

## 0. Qué es, en una frase

El personal puede entrar a DigiTurno **con el usuario y la contraseña que ya
tiene en el sistema del negocio** (Salud Plus, un ERP…). El administrador
configura una vez cómo se valida ("API de login") y marca qué cuentas validan
afuera. **La pantalla de login no cambia.** El rol y las secciones siguen
siendo de DigiTurno.

## 1. Login (`/login`): solo un error nuevo

`POST /api/auth/login { username, password }` igual que siempre. Nuevo:

| Código | Cuándo | Qué mostrar |
| --- | --- | --- |
| **503** | El sistema del negocio no respondió, respondió con error, o su inicio de sesión está apagado | El `message` tal cual (p. ej. "No pudimos validar tu usuario con Salud Plus. Intenta de nuevo."). **No** digas "contraseña incorrecta" |
| 401 | Igual que hoy (también si el otro sistema dijo que no o la cuenta está retirada allá) | "Usuario o contraseña incorrectos." |
| 429 | Igual que hoy | Igual que hoy |

La respuesta de éxito trae dos campos más en el usuario: `authSource`
(`'LOCAL' | 'EXTERNAL'`) y `externalUsername` (`string | null`). El
`fullName` puede venir actualizado desde el otro sistema.

## 2. Mi cuenta → Cambiar contraseña

Si `user.authSource === 'EXTERNAL'`, **esconde** el formulario y muestra:
"Tu contraseña se cambia en <nombre del sistema>." (el backend igual
responde 400 con ese texto si alguien lo intenta: `PATCH /api/auth/password`).
El nombre del sistema solo lo ve quien tiene la sección `integrations`; para
los demás usa el `message` del 400 o el texto genérico "en el sistema del negocio".

## 3. Integraciones → pestaña "Inicio de sesión" (sección `integrations`)

```
GET  /api/identity-provider        → { provider: Provider | null }
PUT  /api/identity-provider        → { provider }        (crear o reemplazar; uno por negocio)
POST /api/identity-provider/test   → TestResult          (no guarda nada; 20 cada 10 min por negocio → 429)
```

Errores del `PUT`: **400** `{ field: "config.success.path", message }`. Pinta
el mensaje **junto al campo** que dice `field`.

```ts
type Expected = string | number | boolean | (string | number | boolean)[];

interface Provider {
  id: string;
  kind: 'HTTP_LOGIN';
  displayName: string;          // "Salud Plus": sale en los mensajes al personal
  isActive: boolean;            // apagado → nadie entra con el otro sistema (los locales sí)
  config: {
    url: string;                // https:// (en dev, http://localhost también)
    method: 'POST';
    format: 'json' | 'form';
    body: string;               // plantilla con {{username}} y {{password}} (los dos, obligatorios)
    headers: Record<string, string>;   // cabeceras fijas SIN secreto
    success: { status: number[]; path: string | null; equals: Expected | null };
    namePath: string | null;    // ruta al nombre completo (opcional)
    active: { path: string; equals: Expected } | null;  // ruta al estado y valor(es) de "activa"
    timeoutMs: number;          // 1000–15000, de fábrica 8000
  };
  secretHeaders: string[];      // NOMBRES de las cabeceras secretas guardadas (nunca su valor)
  updatedAt: string | null;
}

// PUT: lo mismo sin id/secretHeaders/updatedAt, más los secretos (opcionales)
interface ProviderInput {
  kind?: 'HTTP_LOGIN';
  displayName: string;
  isActive?: boolean;           // de fábrica true
  config: { url; format?; body; headers?; success: { status?; path?; equals? }; namePath?; active?; timeoutMs? };
  secrets?: { headers: Record<string, string> };  // con valor: pone/reemplaza; "" o null: quita; ausente: se conserva
}

interface TestResult {
  ok: boolean;                  // entraría
  statusCode: number | null;    // lo que respondió el otro sistema (null = no respondió)
  ms: number;
  name?: string | null;         // el nombre que leyó con namePath
  active?: boolean | null;      // si pasó la regla de "activa" (null = no hay regla)
  reason?: string;              // por qué no (cuando ok = false)
  unavailable: boolean;         // true = el login respondería 503 (caído / lento / mal configurado)
}
```

Rutas JSON: `$.ok`, `$.data.nombreCompleto`, `$.items[0].estado`. Para
`equals`, el texto se compara **sin importar mayúsculas** (`"ACTIVO"` = `"Activo"`).

### El formulario

1. **Sistema**: nombre (`displayName`) y el interruptor `isActive`.
2. **Petición**: URL, formato (JSON / formulario), cuerpo con un botón para
   insertar `{{username}}` y `{{password}}` (en JSON van entre comillas:
   `{ "usuario": "{{username}}", "clave": "{{password}}" }`), cabeceras fijas
   y **cabeceras secretas** (campo tipo contraseña; muestra "guardada" para
   las de `secretHeaders` y deja escribir otra o quitarla).
3. **Cómo saber que entró**: códigos de éxito (de fábrica 200) y, opcional,
   ruta + valor (p. ej. `$.ok` = `true`).
4. **Opcional**: ruta al nombre; ruta al estado + valor(es) de "activa";
   tiempo máximo.
5. **Probar**: usuario y contraseña de prueba → muestra `ok`, código, tiempo,
   nombre y si está activa, o `reason`. Limpia la contraseña al terminar. Si
   `unavailable`, dilo distinto: "El sistema no respondió bien: el personal
   vería un error y no podría entrar."

## 4. Usuarios: "¿Cómo entra?"

`POST /api/users` y `PATCH /api/users/:id` aceptan:

```ts
authSource?: 'LOCAL' | 'EXTERNAL';   // de fábrica LOCAL
externalUsername?: string | null;    // solo EXTERNAL: el usuario allá, si no es el mismo
```

- En el formulario: un selector **"Entra con: contraseña de DigiTurno / usuario
  de <Salud Plus>"**. Con EXTERNAL **esconde la contraseña** y muestra
  "Usuario en <sistema>" (opcional; vacío = el mismo de DigiTurno).
- Si el negocio no tiene inicio de sesión configurado (`GET /api/identity-provider`
  da `null`), deshabilita la opción EXTERNAL con un enlace a Integraciones.
- En la lista, una etiqueta en las cuentas EXTERNAL ("Entra con Salud Plus").
- Errores 400 (muéstralos tal cual):
  - EXTERNAL con contraseña → "Esta cuenta entra con Salud Plus: no lleva contraseña de DigiTurno."
  - EXTERNAL sin proveedor → "Primero configura el inicio de sesión con el sistema del negocio…"
  - LOCAL con `externalUsername` → no lo mandes.
  - Pasar de EXTERNAL a LOCAL **sin** `password` → "Para que entre con contraseña de DigiTurno, escribe una contraseña." (al cambiar a LOCAL, pide la contraseña en el mismo formulario).
  - El último administrador activo con contraseña de DigiTurno no se puede
    pasar a EXTERNAL, apagar ni quitarle el rol: "Es el último administrador que entra con contraseña de DigiTurno…".
- Cambiar `authSource` cierra las sesiones abiertas de esa cuenta.

## 5. Prueba final (por el túnel)

1. Integraciones → Inicio de sesión: configura uno contra un servidor de
   prueba, guarda, recarga: la cabecera secreta sale como "guardada", sin valor.
2. "Probar" con una contraseña buena (ok, nombre) y una mala (ok = false, 401).
3. Usuarios: crea una admisionista "Entra con <sistema>" sin contraseña.
4. Cierra sesión y entra con ella usando la contraseña **del otro sistema**:
   entra y el nombre viene de allá. Mi cuenta no deja cambiar la contraseña.
5. Apaga el inicio de sesión: esa cuenta ve el 503 con su mensaje; el
   administrador local sigue entrando.
