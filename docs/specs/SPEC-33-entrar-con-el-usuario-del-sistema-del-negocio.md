# SPEC-33 — Entrar a DigiTurno con el usuario y la contraseña del sistema del negocio

Estado: descartada (2026-12-24) por la SPEC-54; estuvo verificada (2026-12-13, v2; aprobada 2026-12-10 con D1–D3 recomendadas). Alcance: `src/auth` (un paso más en el
login), `src/identity-providers` (nuevo: la configuración por negocio; la
entidad y el verificador se registran en `AuthModule`), y
`users` (de dónde valida cada cuenta). No cambia la entrada del médico con
PIN (SPEC-14) ni la del televisor (SPEC-30).

## Problema

El personal (recepción, administradores, auditores) ya tiene usuario y
contraseña en el sistema del negocio (Salud Plus, un ERP, el directorio de
Microsoft de la empresa…). Obligarlos a tener **otra** contraseña para
DigiTurno es fricción, y cuando alguien se va de la empresa hay que acordarse
de borrarlo en dos lados.

## Solución

El negocio configura **un proveedor de identidad** (cómo se valida un
usuario contra su sistema). Cada cuenta de DigiTurno dice si valida **aquí**
(como hoy) o **en el sistema del negocio**. La pantalla de login no cambia:
usuario y contraseña.

```
POST /api/auth/login { username, password }
  └─ buscar la cuenta (username único global, como hoy)
       ├─ authSource = LOCAL    → bcrypt, como hoy
       └─ authSource = EXTERNAL → adaptador del proveedor del negocio
              ├─ "API de login" → POST a la URL del negocio con usuario y contraseña
          sí → JWT de DigiTurno, con el rol y las secciones de la cuenta local
          no → 401 "Usuario o contraseña incorrectos." (el mismo de siempre)
```

- **DigiTurno nunca guarda la contraseña externa**: la pasa una vez al
  sistema del negocio y la olvida.
- **El rol y las secciones siguen siendo de DigiTurno**: el administrador
  decide qué ve cada uno. El sistema externo solo dice "sí, la contraseña es
  correcta" (y opcionalmente el nombre y si la cuenta sigue activa).
- Si el sistema externo dice que la cuenta está **inactiva** o el usuario
  ya no existe → no entra, aunque la cuenta local exista.

### Adaptador "API de login" (sirve para Salud Plus y casi cualquier sistema)

El negocio llena, en Ajustes → Integraciones → Inicio de sesión:

| Campo | Ejemplo | Para qué |
| --- | --- | --- |
| URL | `https://saludplus.hospital.co/api/auth/login` | Adónde mandamos las credenciales (HTTPS) |
| Método | `POST` | |
| Formato | JSON / formulario | |
| Cuerpo | `{ "usuario": "{{username}}", "clave": "{{password}}" }` | Plantilla con los dos marcadores |
| Cabeceras fijas | `X-App: DigiTurno` | Opcional (p. ej. una llave de aplicación, guardada cifrada) |
| Éxito | código 200 **y** `$.ok == true` | Cómo saber que la contraseña es buena |
| Nombre (opcional) | `$.data.nombreCompleto` | Para actualizar el nombre de la cuenta |
| Activo (opcional) | `$.data.estado == "ACTIVO"` | Para negar cuentas retiradas |
| Tiempo máximo | 8 s | Si no responde → 503 "No pudimos validar tu usuario con <nombre del sistema>. Intenta de nuevo." |

Botón **"Probar"**: el administrador escribe un usuario y contraseña de
prueba y ve qué respondió el sistema (código, tiempo y si pasó la regla),
**sin** la contraseña ni el cuerpo completo de la respuesta.

### Cómo se crean las cuentas que validan afuera

### Decisiones (2026-12-10)

- **D1 — Alta de cuentas:** solo cuentas creadas en DigiTurno por el
  administrador, marcadas "Valida con <sistema>", con rol y secciones de
  aquí. Sin alta automática.
- **D2 — Proveedores:** solo "API de login" ahora. OpenID Connect
  (Microsoft / Google) en otra spec cuando un cliente lo pida.
- **D3 — Sistema caído:** quien valida afuera no entra (503 claro); los
  administradores locales siguen entrando (regla 1).

### Modelo de datos

| Entidad (tabla) | Campo | Tipo | Notas |
| --- | --- | --- | --- |
| `IdentityProvider` (`identity_providers`) | `businessId` | uuid | uno por negocio |
| | `kind` | enum `HTTP_LOGIN` | |
| | `displayName` | text | "Salud Plus": sale en los mensajes |
| | `config` | jsonb | URL, método, formato, plantilla, reglas |
| | `secretsEncrypted` | text | cabeceras con llaves, cifradas (SPEC-03) |
| | `isActive` | bool | apagado → nadie valida afuera (sí los locales) |
| `User` | `authSource` | enum `LOCAL`, `EXTERNAL` | por defecto `LOCAL` |
| | `externalUsername` | text, null | si el usuario en el otro sistema es distinto |

### Reglas

1. El super admin y al menos un administrador por negocio siguen siendo
   `LOCAL` (no se puede pasar a `EXTERNAL` al último administrador local).
2. Los frenos de SPEC-03 aplican igual; un 401 del sistema externo cuenta
   como intento fallido.
3. URL del proveedor: HTTPS y no privada (misma regla que el webhook de
   SPEC-32), sin seguir redirecciones; la respuesta se lee hasta 64 KB.
4. Auditoría: `INICIO_SESION` con `detalle.via = "externo"`; cambios del
   proveedor → `PROVEEDOR_IDENTIDAD_ACTUALIZADO`.
5. Cambiar la contraseña desde DigiTurno no aplica a cuentas `EXTERNAL`
   (400 "Tu contraseña se cambia en <sistema>.").

### Precisiones de la implementación (v2)

6. Una cuenta `EXTERNAL` guarda como `password` el hash de una contraseña al
   azar: nadie la conoce. Crearla o pasarla a `EXTERNAL` **con** `password` →
   400; sin proveedor configurado en el negocio → 400 "Primero configura…".
   Una `LOCAL` con `externalUsername` → 400.
7. Pasar de `EXTERNAL` a `LOCAL` exige `password` en el mismo `PATCH` (400 si
   falta). Cambiar `authSource` sube `credentialsVersion`: las sesiones
   abiertas de esa cuenta caen. Al volver a `LOCAL`, `externalUsername` → null.
8. Regla 1 en Usuarios: no se puede pasar a `EXTERNAL`, apagar ni quitarle el
   rol al último administrador activo `LOCAL` (400 "Es el último
   administrador que entra con contraseña de DigiTurno…").
9. Respuesta del otro sistema: código fuera de `success.status` (p. ej. 401)
   o regla de éxito incumplida → **rechazo** (401, cuenta como fallo); 5xx,
   408, 429, redirección, más de 64 KB, sin respuesta a tiempo o JSON
   ilegible cuando hay rutas → **no disponible** (503, **no** cuenta como
   fallo). Con regla de "activa", un valor ausente cuenta como inactiva.
   Proveedor apagado o sin configurar → 503 con su propio mensaje.
10. Si el otro sistema da el nombre (`namePath`), se actualiza `fullName`.
11. "Probar": 20 por negocio cada 10 min (429 con `retryAfter`); se apunta
    `PROVEEDOR_IDENTIDAD_PROBADO` (usuario probado, resultado y código, nunca
    la contraseña). `PROVEEDOR_IDENTIDAD_ACTUALIZADO` se guarda siempre, con
    los nombres (no los valores) de las cabeceras secretas.
12. En dev (`STAGE=dev`) la URL puede ser `http://` y local, como el
    conector de SPEC-34.

Configuración (`config`, validada campo a campo, 400 con `field`):
`{ url, method: "POST", format: "json" | "form", body, headers,
success: { status: number[] (2xx, de fábrica [200]), path?, equals? },
namePath?, active?: { path, equals }, timeoutMs (1000–15000, de fábrica 8000) }`.
`equals` es un valor o una lista; el texto se compara sin mayúsculas.
Secretos: `secrets.headers` (con valor pone, vacío quita, ausente conserva).

### Contrato

| Verbo | Ruta | Rol | Cuerpo | Respuesta |
| --- | --- | --- | --- | --- |
| POST | `/api/auth/login` | público | igual | igual (un 503 nuevo si el externo no responde) |
| GET | `/api/identity-provider` | sección `integrations` | — | `{ provider \| null }` sin secretos (`secretHeaders`: solo nombres) |
| PUT | `/api/identity-provider` | sección `integrations` | `{ kind, displayName, config, secrets?, isActive }` | `{ provider }` |
| POST | `/api/identity-provider/test` | sección `integrations` | `{ username, password }` | `{ ok, statusCode, ms, name?, active?, reason?, unavailable }` (404 sin proveedor) |
| PATCH | `/api/auth/password` | sesión | igual | 400 para cuentas `EXTERNAL` |
| POST/PATCH | `/api/users[/:id]` | `users` | suma `authSource`, `externalUsername` (`password` opcional si `EXTERNAL`) | igual, con `authSource` y `externalUsername` |

## Fuera de alcance

- El médico sigue entrando con código del negocio + PIN.
- Sincronizar usuarios masivamente desde el otro sistema.

## Progreso

- [x] D1–D3 decididas
- [x] Proveedor y adaptador "API de login" (`src/identity-providers`)
- [x] Login con `authSource` (`AuthService.login`, cambio de contraseña, Usuarios)
- [x] Verificación con un servidor de prueba que imita el login externo
- [x] Prompt para el frontend (`docs/prompts/SPEC-33-frontend.md`)

## Resultado

Verificada el 2026-12-13. `npm run build` y `npm run lint` limpios; 12
unitarias nuevas (`src/identity-providers/helpers/identity-provider.spec.ts`:
validación, comparación, llamada real a un servidor local, regla 1) y la
suite completa en verde.

En vivo, **59/59** contra la API real (instancia aparte en el puerto 3011)
y un servidor que imita el login de Salud Plus (cabecera secreta, JSON con
`ok`, `nombreCompleto`, `estado`): panel (400 con `field`, secretos que no
vuelven, se conservan), Probar (buena, mala, retirada, caído, 404 sin
proveedor), alta de cuentas (400 de las combinaciones inválidas), login
externo (nombre del otro sistema, 401 igual que siempre, cuenta retirada),
regla 5, ida y vuelta LOCAL ↔ EXTERNAL con caída de sesiones, D3 (503 con
el sistema caído, lento o apagado; admin local y super admin siguen
entrando), regla 1 en un negocio aparte con un solo admin local, regla 2
(9 caídas no frenan; 8 rechazos → 429). Auditoría: `INICIO_SESION` fallido
con `via: "externo"` en el registro, `PROVEEDOR_IDENTIDAD_ACTUALIZADO` en la
base sin valores secretos; ninguna contraseña en el registro.

Quedó en la base local: proveedor de prueba **apagado** en `prueba`
(apunta a `http://127.0.0.1:4555`), cuentas `sp.*` apagadas, y el negocio
`spec33-*` apagado. Falta probarlo contra el login real de Salud Plus.
