# SPEC-34 — Conector: DigiTurno entra al sistema del negocio con sus credenciales y trae la agenda

Estado: verificada (2026-12-14, v2; aprobada 2026-12-13 con D2 y D3 recomendadas). Alcance: `src/integrations/connectors`
(nuevo), sobre el núcleo de SPEC-32. No cambia la carga por archivo
(SPEC-10), que queda de respaldo.

## Problema

Muchos sistemas (Salud Plus entre ellos, probablemente) **no** saben mandar
webhooks ni llamar APIs ajenas: solo tienen **su propia API**, a la que se
entra con un usuario o un token que el negocio ya tiene. Para esos, la
integración tiene que ir al revés: **DigiTurno entra a su sistema**, con
esas credenciales, y trae la agenda cada pocos minutos.

## Solución

Un **conector HTTP configurable** por negocio. No se programa uno por
cliente: se describe en un formulario cómo pedir y cómo leer.

```
cada N minutos (en el horario de atención) o "Sincronizar ahora"
  └─ autenticarse en su sistema (sus credenciales, guardadas cifradas)
  └─ pedir la agenda del día (y del siguiente si se configura)
  └─ leer la respuesta con el mapeo de campos
  └─ por cada cita → comando appointment.upsert del núcleo (SPEC-32)
  └─ al final → appointment.replaceDay (cancela las que ya no vienen)
  └─ guardar el resultado: creadas, actualizadas, canceladas, errores
```

Como usa los **mismos comandos** de SPEC-32, todo lo demás (eventos en vivo,
reglas de cupo, auditoría) sale igual que si el cliente nos empujara.

### Lo que se configura

| Bloque | Campos |
| --- | --- |
| **Credenciales** | Tipo: usuario y contraseña (Basic), token fijo (Bearer), llave en cabecera, **login previo** (POST a su login → tomar el token de la respuesta en `$.token` y usarlo hasta que venza), OAuth2 *client credentials*. Todo cifrado (SPEC-03) |
| **Petición** | Método, URL con marcadores (`https://…/citas?fecha={{date}}&sede={{site}}`), cabeceras, cuerpo (plantilla), paginación (ninguna / página / cursor) |
| **Lectura** | Formato JSON (D1), ruta de la lista (`$.data.citas`), y por campo de DigiTurno la ruta en su respuesta: `externalId ← $.idCita`, `patient.document ← $.paciente.documento`, `patient.name ← $.paciente.nombre`, `professionalKey ← $.medico.codigo`, `date ← $.fecha` (formato `YYYY-MM-DD` u otro indicado), `time ← $.hora`, `status ← $.estado` con tabla de equivalencias (`"ANULADA" → CANCELLED`) |
| **Calendario** | Cada cuántos minutos (5–60), entre qué horas, qué días (hoy, hoy y mañana) |

Botón **"Probar"**: hace una petición real y muestra las primeras 5 citas
**como las entendió DigiTurno** (con los datos del paciente tapados), y los
errores de mapeo, **sin** guardar nada.

### Reglas

1. Solo las citas que el conector creó (`origin = INTEGRATION`, de esta
   conexión) se cancelan por no venir; las del panel y del archivo no.
2. Si su sistema falla (red, 5xx, 401), no se cancela nada: se reintenta en
   el siguiente ciclo y el panel muestra "Última sincronización fallida:
   <motivo>". Tres fallos seguidos → aviso en vivo al administrador.
3. Una respuesta vacía cuando ayer había cientos **no** cancela el día
   entero: si desaparecería más del 50 % de las citas del día, se detiene
   y avisa (protección contra una respuesta rota).
4. URL HTTPS no privada (como SPEC-32), sin seguir redirecciones, respuesta
   ≤ 20 MB, tiempo máximo 30 s.
5. Un conector por negocio (D3); usa la conexión de SPEC-32 a la que
   pertenece (sus eventos llevan `causedBy` de esa conexión).

- **D1 — Formatos (decidida 2026-12-10):** JSON ahora; XML / SOAP cuando
  tengamos la documentación real de la API de Salud Plus.

> Decisión D2 (resuelta 2026-12-13): **solo la agenda** (citas). El
> catálogo (médicos y servicios) se puede sumar con el mismo mapeo después.

> Decisión D3 (resuelta 2026-12-13): **un conector por negocio**.

> **Bloqueo práctico:** para probarlo contra Salud Plus hace falta su
> documentación de API y un usuario de prueba (lista del monolito,
> `lib/hospital/README.md`). Sin eso se verifica con un servidor de prueba
> que imita una API de agenda.

## Progreso

- [x] D1–D3 decididas (aprobada 2026-12-13)
- [x] Credenciales y petición
- [x] Mapeo y "Probar"
- [x] Ciclo programado y "Sincronizar ahora"
- [x] Verificación con un servidor de prueba
- [x] Prompt para el frontend (`docs/prompts/SPEC-34-frontend.md`)

## v2 (2026-12-14, al implementar; no cambia el alcance)

**Rutas** (sección `integrations`; sin id porque hay uno por negocio, D3):

| Verbo | Ruta | Cuerpo | Respuesta |
| --- | --- | --- | --- |
| GET | `/integration-connector` | — | `{ connector: Connector \| null }` |
| PUT | `/integration-connector` | la configuración completa (abajo) | `{ connector }` · 400 `{ field, message }` |
| DELETE | `/integration-connector` | — | 204 |
| POST | `/integration-connector/test` | vacío (la guardada) o una configuración (sin guardarla) | `{ ok, date, received, valid, ignored, otherDay, errors[≤20], preview[≤5] }` o `{ ok: false, date, error }` |
| POST | `/integration-connector/sync` | — | `{ connector }` con `state` actualizado · 409 si ya corre |

**Configuración** (`src/integrations/connector/helpers/connector-config.ts`,
validada campo a campo, una llave que no existe es 400 con `field`):

- `integrationId` (conexión de SPEC-32 con `appointments:write`), `isActive`
  (por defecto `false`).
- `auth.type`: `none`, `basic` (`username` + `secrets.password`), `bearer`
  (`secrets.token`), `header` (`headerName` + `secrets.headerValue`), `login`
  (`username`, `loginUrl`, `loginBody` con `{{username}}`/`{{password}}`,
  `tokenPath`, `tokenTtlMinutes` 1–1440, `secrets.password`), `oauth2`
  (`tokenUrl`, `clientId`, `scope?`, `secrets.clientSecret`; lee
  `access_token`/`expires_in`). El token de login/OAuth2 se guarda en memoria
  hasta vencer; un 401 lo renueva y reintenta una vez.
- `secrets`: cifrados juntos (SPEC-03), nunca vuelven (`secretsSet` dice
  cuáles hay); los que no se manden al guardar, se conservan.
- `request`: `method` GET/POST, `url` y `body` con marcadores `{{date}}`
  (AAAA-MM-DD), `{{dateFormatted}}` (en `mapping.dateFormat`), `{{page}}`,
  `{{cursor}}` y `variables` propias (p. ej. `{{sede}}`); un marcador
  desconocido es 400. `headers`, `pagination` (`none` / `page` con `startAt`
  0–1 / `cursor` con `cursorPath`; `maxPages` 1–50; para cuando la lista
  viene vacía o no hay cursor).
- `mapping`: `listPath`, `fields` (obligatorios `externalId`,
  `patientDocument`, `patientName`, `professionalKey`, `date`; `time` salvo con
  fecha ISO; opcionales `documentType`, `serviceKey`, `status`, `procedure`,
  `cups`), `dateFormat` (`YYYY-MM-DD`, `DD/MM/YYYY`, `MM/DD/YYYY`,
  `DD-MM-YYYY`, `YYYYMMDD`, `ISO`), `statusMap` (su valor → `SCHEDULED`,
  `CANCELLED` o `IGNORE`; lo que falte = `SCHEDULED`). La hora acepta 24 h y
  12 h (`2:30 PM`, `2:30 p. m.`).
- `schedule`: `everyMinutes` 5–60 (10), `from`/`to` HH:MM (06:00–20:00),
  `days` `today` / `todayAndTomorrow`.

**Detalles:**

- Las citas que llegan con estado `IGNORE` o que no se pudieron leer **no se
  cancelan** (`keep`): solo se cancela lo que de verdad dejó de venir.
  `appointment.replaceDay` del núcleo ganó `replaceDayItems(ctx, date, items,
  keep)` sin el tope de 500 (el conector trae hasta 20 000 citas por día).
- Primero se leen todos los días; si uno falla, no se toca ninguno.
- Las citas de otro día que trae la respuesta se cuentan (`otherDay`) y se
  dejan.
- Estado en `connector.state`: `running`, `lastRunAt`, `lastSuccessAt`,
  `lastStatus` (`ok` / `failed` / `stopped`), `lastError`, `lastSummary.days[]`
  (`received`, `created`, `updated`, `unchanged`, `failed`, `cancelled`,
  `ignored`, `otherDay`, `mappingErrors`, `errors[≤20]`),
  `consecutiveFailures`.
- Aviso en vivo `connector.changed { status, failures, message }` (solo al
  personal, no a los TV): al 3.er fallo seguido, al detenerse por regla 3 y al
  volver a funcionar tras fallos. `CONECTOR_GUARDADO`, `CONECTOR_BORRADO` y
  `CONECTOR_FALLIDO` van al log.
- Ciclo: `@Cron` cada minuto en `ConnectorService`, solo conectores
  encendidos, en su horario (hora del negocio), cada `everyMinutes`; nunca
  dos a la vez del mismo conector.
- En dev (`STAGE=dev`) se permiten `http://` y direcciones de la propia
  máquina (como los webhooks de SPEC-32); fuera de dev, solo `https://`
  pública.
- Borrar la conexión de SPEC-32 borra su conector (cascada).

## Resultado (2026-12-14)

38/38 en vivo contra la API real (negocio `prueba`) y un servidor que imita
una API de agenda (login con token en `$.data.token`, 3 páginas, fecha
`DD/MM/YYYY`, hora de 12 h, estados `ANULADA`/`BORRADOR`) + 13 unitarias;
402 en total, `build` y `lint` sin errores. Probado: conexión sin
`appointments:write`, campo desconocido, ruta mal escrita, secreto que falta
y marcador desconocido → 400 con `field`; el secreto no vuelve y se guarda
cifrado; guardar sin secretos los conserva; "Probar" (11 recibidas, 9
válidas, 1 ignorada, 1 error de hora, 5 con el paciente tapado, nada
guardado; otra config sin guardarla; contraseña mala → "El login falló");
sincronizar (8 creadas, 1 fallida por médico inexistente con su motivo;
2.ª vez sin cambios; 2 que dejan de venir → canceladas; `ANULADA` →
cancelada y reactivada al volver); respuesta vacía → detenida sin cancelar;
500 → fallida sin cancelar; 3.er fallo → `connector.changed` por el canal en
vivo real; redirección no seguida; token vencido → vuelve a entrar solo; la
URL con `{{dateFormatted}}` y `{{sede}}`; el ciclo programado sincroniza solo
y respeta sus 5 minutos; borrar → 204/null/404. Falta probarlo contra Salud
Plus real (su documentación).
