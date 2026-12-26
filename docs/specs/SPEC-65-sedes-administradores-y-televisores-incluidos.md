# SPEC-65 — Un cliente con varias sedes, quién administra cada una y los televisores que ya vienen en el plan

Estado: implementada (2026-12-26, v4). Corregida dos veces por el dueño ese día: v3, la sede adicional es un paquete propio de
$250.000 con 2 televisores; v4, **el dueño de la institución no administra ninguna sede**. Alcance: `src/platform`,
`src/plan-limits`, `src/auth` (entrada y token), `src/users` (quién puede cambiar a quién) y `src/businesses`. No toca
turnos, citas, llamados ni televisores en sala. Frontend: su SPEC-79. Las dos se publican juntas.

## Problema

1. Al crear un cliente solo se crea **una** sede. Las demás se agregan después, una por una.
2. Un administrador lleva **una** sede o **todas**. No se puede decir «esta persona lleva dos de las tres».
3. El plan Esencial dice «3 televisores», pero solo el primero está incluido: con 3 se suman dos televisores
   adicionales. El plan ya los trae y no deberían cobrarse.
4. Existe un precio de puesta en marcha que el dueño no va a manejar.

## Solución

```
Cliente (organizations)
   ├─ Dueño: Carlos ── una cuenta aparte (OWNER). No administra ninguna sede; ve su plan y, más adelante, métricas
   ├─ Sede Principal ── va en el plan ($400.000): 3 televisores incluidos + los adicionales ── administra: Ana
   ├─ Sede Norte     ── opcional ($250.000): 2 televisores incluidos + los adicionales ── administra: Ana
   └─ Sede Sur       ── opcional ($250.000): 2 televisores incluidos + los adicionales ── administra: Luis

Ana entra una sola vez ─► elige sede ─► POST /my-sites/:id/enter ─► token de esa sede ─► solo ve esa sede
```

Sigue valiendo la regla de la SPEC-56: **una sede es un negocio**, y el token dice en cuál se está. Por eso nada del
trabajo diario cambia: cada consulta ya filtra por el negocio del token.

### Modelo de datos

| Tabla | Campo | Cambio |
| --- | --- | --- |
| `user_sites` | `userId`, `businessId` | **Nueva.** Las sedes que un administrador lleva **además** de la suya (`users.businessId`). Llave primaria doble, índice por `businessId`, borrado en cascada por los dos lados |
| `users` | `role` | Valor nuevo, `OWNER`: el dueño de la institución (v4) |
| `users` | `organizationId` | En un `ADMIN`, igual que hoy: lleva **todas** las sedes del cliente, también las que se abran después. En un `OWNER`, de qué cliente es dueño |
| `plans` | `maxScreens` → `includedScreens` | Se renombra: los televisores que el plan incluye **en la sede principal**. Deja de ser un máximo |
| `plans` | `siteIncludedScreens` | **Nuevo** (v3). Los que ya vienen en **cada sede adicional**, dentro de `extraSitePrice`. De fábrica, 2 |
| `plans` | `setupPrice`, `siteSetupPrice` | **Se borran** |
| `businesses` | `contractedScreens` → `extraScreens` | Los que tiene **además** de los incluidos. De fábrica, 0. El total siempre se calcula: incluidos + adicionales |
| `payments` | `concept` | Se quita `SETUP` del enum |

Por qué así:

- La sede de siempre se queda en `users.businessId`, y `user_sites` solo guarda las otras: el dato no está en dos
  sitios y ninguna cuenta actual hay que migrarla.
- Se guardan los adicionales y no el total: si mañana el Esencial incluye 4 en la principal, todos sus clientes los tienen sin tocar
  nada, y cambiar de plan no cobra por accidente un televisor que el plan nuevo ya trae.

### Contrato de API

| Verbo | Ruta | Rol | Cambio |
| --- | --- | --- | --- |
| POST | `/platform/clients` | SUPER_ADMIN | `sites[]` reemplaza a `site`; `owner` es solo el dueño, y quien administra va en `admins[]` |
| POST | `/platform/clients/:id/sites` | SUPER_ADMIN | `extraScreens`; `admin` (cuenta nueva) o `adminIds` (los que ya hay); ninguno si alguien lleva todas |
| PATCH | `/platform/sites/:id` | SUPER_ADMIN | `extraScreens` en vez de `contractedScreens`; sin `authorizeExtraScreens` |
| GET | `/platform/clients`, `/:id` | SUPER_ADMIN | `owners[]` (los dueños) y, aparte, `admins[]` (quién administra qué); cada sede con `includedScreens`, `extraScreens`, `totalScreens`; sin `abovePlan` |
| GET / POST / PATCH | `/platform/plans` | SUPER_ADMIN | `includedScreens` y `siteIncludedScreens`; sin `maxScreens`, `setupPrice` ni `siteSetupPrice` |
| POST | `/platform/clients/:id/payments` | SUPER_ADMIN | `concept`: `SUBSCRIPTION` u `OTHER` |
| GET / POST / PATCH | `/platform/users` | SUPER_ADMIN | Para un `ADMIN`: `allSites` o `siteIds[]` reemplazan a `isOwner`; la lista dice qué sedes lleva. Admite `role: OWNER`, que no lleva sedes |
| GET | `/my-sites` | ADMIN con más de una sede | Antes, solo quien llevaba todas. Ahora devuelve solo las suyas |
| POST | `/my-sites/:businessId/enter` | ADMIN con más de una sede | Igual. 404 si no es suya, 400 si está apagada |
| GET | `/my-plan` | ADMIN, OWNER | `includedScreens` y `siteIncludedScreens`; en `sites[]`, las que lleva o, para el dueño, todas las de su institución |
| POST / GET | `/auth/login`, `/auth/check-status` | todos | Campo nuevo `managesSites`: `true` si lleva más de una |

Cuerpo para crear un cliente:

```json
{
  "name": "IPS Salud del Sinú", "planId": "…", "period": "MONTHLY", "startsOn": "2027-01-01",
  "sites": [
    { "name": "Sede Principal", "city": "Montería", "department": "Córdoba", "extraScreens": 0 },
    { "name": "Sede Norte", "city": "Cereté", "department": "Córdoba", "extraScreens": 1 },
    { "name": "Sede Sur", "city": "Sahagún", "department": "Córdoba", "extraScreens": 0 }
  ],
  "owner": { "fullName": "…", "username": "…", "password": "…" },
  "admins": [
    { "fullName": "…", "username": "…", "password": "…", "sites": [0, 1] },
    { "fullName": "…", "username": "…", "password": "…", "sites": [2] }
  ]
}
```

- `sites`: de 1 a 20. La primera es la principal, la que lleva el valor del plan. Las demás son opcionales.
- `owner`: obligatorio. Es una cuenta con sus credenciales y nada más: no cuenta como administrador de ninguna sede.
- `admins`: de 1 a 20. Cada uno lleva `"allSites": true` **o** `sites` con las posiciones de la lista; nunca los dos.
- Un error dice dónde está: `{ "message": "…", "field": "admins.1.username" }` u `owner.username`. La pantalla vuelve a ese paso y a ese
  campo. Reemplaza lo de hoy, que lo adivina por las palabras del mensaje.

### Reglas de negocio

**Televisores y precio**

1. Mensualidad = `monthlyPrice` (sede principal) + `extraSitePrice` por cada sede más + `extraScreenPrice` por cada
   televisor **adicional** + publicidad, si la tiene. Los incluidos no suman nunca: la principal trae `includedScreens`
   dentro del plan, y cada sede más trae `siteIncludedScreens` dentro de `extraSitePrice`.
2. El tope para conectar televisores en una sede es los incluidos de esa sede + sus adicionales (`assertScreenFree`). Un cliente sin plan
   sigue sin tope.
3. Agregar adicionales ya no pide una autorización aparte: elegir cuántos, viendo lo que cuestan, es la autorización.
   Desaparecen `authorizeExtraScreens` y el código `above_plan_screens`. Hasta 99 adicionales por sede.
4. Bajar los adicionales, o pasar a un plan que incluye menos, no desconecta ningún televisor: los conectados siguen, y
   no entra otro hasta estar bajo el tope. La ficha lo dice: «5 conectados de 3».
5. Si una sede tiene más televisores conectados que su tope (pasa al asignarle su primer plan a un cliente que ya los
   tenía), la ficha propone cuántos adicionales le faltan. No se cobran solos: los confirma el dueño.
6. El precio acordado manda sobre todo lo anterior, como hoy. Los pagos ya registrados no cambian.

**Sin puesta en marcha**

7. Se quita de los planes, la cotización, los pagos, los textos y los planes de fábrica (`first-plans.ts`).
8. Un pago ya registrado con ese concepto **no se borra**: pasa a «Otro», con el mismo valor y la misma fecha, y
   «Puesta en marcha» queda en su nota. Los ingresos de ese mes no cambian.

**Quién administra qué**

9. Un `ADMIN` alcanza: todas las sedes del cliente si tiene `organizationId`; si no, la suya y las de `user_sites`.
   Los demás roles, solo la suya. Una función única lo decide, `siteInReach`, que reemplaza a `siteOfOwner`: la usan la
   entrada, el token y `/my-sites`. No hay otra puerta entre sedes.
10. Dentro de una sede puede todo lo que hoy puede un administrador: televisores, salas, consultorios, usuarios, ajustes.
11. `user_sites` solo admite cuentas `ADMIN` y sedes del mismo cliente. Si la cuenta deja de ser `ADMIN`, sus filas se
    borran en la misma transacción.
12. **Ninguna sede queda sin quien la administre.** Quitarle una sede a su único administrador activo, apagarlo o
    cambiarle el rol responde 400 `site_without_admin` y dice qué sede es. Cuentan los que la llevan desde otra sede;
    hoy `checkKeepsAnAdmin` solo mira las cuentas propias de la sede.
13. **Nadie cambia una cuenta que llega más lejos que la suya.** El administrador de Norte no puede cambiarle la
    contraseña a quien lleva Norte y Sur: tomaría Sur. `checkOwnerAccount` pasa a comparar las sedes de los dos.
14. En «Usuarios» de una sede salen también los administradores que la llevan desde otra, para que se sepa quién entra;
    solo para ver (`isFromAnotherSite`), salvo que quien mira alcance lo mismo.
15. Qué sedes lleva cada quién lo decide solo Turnetix. Dentro de su sede, un administrador puede seguir creando otro
    administrador, que nace solo con esa sede.
16. Pasar una sede a otro cliente borra sus filas de `user_sites`: quien la llevaba junto a otras deja de verla. Si era
    su sede propia, se queda con ella y pierde las demás, como hoy le pasa al dueño. Si la sede que se va, o alguna de
   las que quedan, se quedaría sin administrador, no se mueve hasta darle uno (regla 12).

**Entrar y cambiar de sede**

17. Al entrar, `managesSites` le dice al frontend si muestra «Tus sedes» o abre la única sede. El token arranca en la
    sede propia o, si está apagada, en la primera encendida.
18. Si Turnetix le quita una sede mientras está adentro, su siguiente petición responde 401 y vuelve a entrar. Lo que
    estaba haciendo no se guarda en una sede que ya no es suya.
19. Cada entrada a una sede queda en la auditoría de esa sede (`SEDE_ABIERTA`), y cada cambio de sedes de una cuenta
    también, con quién lo hizo.
20. `/my-sites` y `/my-plan` siguen sin precios ni datos de pacientes.

**Crear un cliente**

21. Cliente, sedes y cuentas se crean en **una sola transacción**: o queda todo, o nada. Los nombres de sede y los
    usuarios repetidos dentro del mismo envío se rechazan antes de tocar la base.
22. Toda sede debe tener al menos un administrador en `admins`; si no, 400 `site_without_admin`.

23. El dueño y cada administrador entran con **su propio usuario y contraseña** (pedido del dueño, 2026-12-26):
    `fullName`, `username` y `password` son obligatorios en `owner` y en cada uno de `admins`, y nunca se comparte una
    cuenta.
24. **La sede principal siempre está encendida**: es la que usa el plan. Apagarla responde 400; para cerrar todo, se
    suspende el cliente (v3).

**El dueño de la institución (v4)**

25. Es un rol propio, `OWNER`, con una cuenta propia. **No administra nada:** no alcanza ninguna sede, no tiene
    secciones y no cuenta como administrador en la regla 12. Todas las rutas de una sede le responden 403.
26. Lo único que lee es `/my-plan`, con todas las sedes de su institución y sin precios. Las métricas que verá más
    adelante van en su propia spec.
27. Solo Turnetix lo crea y lo cambia, desde el panel. En «Usuarios» de la sede no aparece, y con su id responden 404:
    un administrador no puede cambiarle la contraseña al dueño. Tampoco se cuenta entre los usuarios de una sede.
28. Un administrador y el dueño son cuentas distintas. Una cuenta no cambia de una cosa a la otra.
29. Su cuenta vive en la sede principal (`users.businessId`) y es de un cliente (`users.organizationId`). Si esa sede
    pasa a otro cliente, él se queda con el suyo; si su cliente desaparece por quedarse sin sedes, su cuenta se apaga.
30. Las cuentas que ya había siguen como estaban: quien llevaba todas las sedes sigue siendo administrador. El dueño de
    esos clientes se crea desde su ficha.

> **D1, corregida por el dueño (2026-12-26, v3).** La v2 les daba a las sedes adicionales los mismos televisores del plan
> por $200.000. No es así: la adicional es un paquete aparte, de **$250.000 con 2 televisores**. Cada televisor de más
> vale $50.000 en cualquiera de las dos. Los clientes de la base local son de prueba: no se les conserva el valor de antes.

> **Corrección del dueño (2026-12-26, v4).** Las v2 y v3 ponían al dueño como administrador de la principal y lo ofrecían
> para las demás. «El dueño no va a administrar nada»: es un usuario que quizás más adelante vea métricas. La sede
> principal tiene su propio administrador, y cada sede adicional la lleva ese mismo administrador u otra persona.

### Migración: `scripts/sql/spec65-sedes-y-televisores.sql`

Obligatoria en **toda** base antes de arrancar esta versión, también en dev: `synchronize` borraría las columnas viejas
sin copiar nada. Orden: parar la API, `pg_dump`, el script y arrancar. Va en una transacción y se puede repetir.

1. `plans.maxScreens` se renombra a `includedScreens`.
2. `plans.siteIncludedScreens`, con 2. La primera vez, la sede adicional del Esencial pasa de $200.000 a $250.000;
   repetir el script no pisa el precio que se haya puesto después en Planes. `businesses.extraScreens` = lo contratado
   menos lo incluido en esa sede (principal o adicional), nunca menos de 0; 0 si no tiene plan. Después se borra
   `contractedScreens`.
3. Los pagos `SETUP` pasan a `OTHER` con su nota, y el enum se rehace sin ese valor.
4. Se borran `setupPrice` y `siteSetupPrice`. **Es lo único que se pierde**: los precios de puesta en marcha de los dos
   planes. Quedan en la copia.
5. Se crea `user_sites`, y `users_role_enum` recibe el valor `OWNER`.
6. De `plans.features` se quitan «Un televisor incluido, con llamado por nombre y voz» y «Hasta 4 televisores por sede»,
   solo si siguen escritos igual. El primero queda como «Llamado por nombre y voz»; la cantidad la dice
   `includedScreens` y no un texto que se puede contradecir.

El script imprime, antes de confirmar, la mensualidad de cada cliente antes y después.

## Sin cambios / fuera de alcance

- Admisionistas y porteros: siguen en una sola sede.
- Las métricas del dueño: por ahora entra y ve su plan.
- Que el administrador de la institución reparta las sedes entre los suyos. Se puede agregar después sin cambiar el
  modelo.
- Ver juntos los turnos, citas o reportes de varias sedes: el inicio solo muestra cifras del día.
- Soporte técnico sigue siendo de cada sede.
- Facturación electrónica y pagos en línea.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `src/auth/entities/user-site.entity.ts` | Nuevo. La relación usuario y sede |
| `src/auth/helpers/site-reach.ts` | Reemplaza a `owner-site.ts`: `sitesInReach`, `siteInReach`, `anyActiveSite` |
| `src/auth/strategies/jwt.strategy.ts`, `auth.service.ts`, `helpers/public-user.ts` | Usan `site-reach`; `managesSites` |
| `src/platform/clients.service.ts`, `dto/client.dto.ts`, `client-reader.service.ts` | Varias sedes y administradores en una transacción; `admins[]` |
| `src/platform/platform-users.service.ts`, `dto/platform-user.dto.ts` | `allSites` y `siteIds` |
| `src/platform/my-sites.service.ts`, `helpers/my-plan.ts` | Solo las sedes de quien pregunta |
| `src/platform/helpers/billing.ts`, `first-plans.ts`, `plans.service.ts`, `dto/plan.dto.ts`, entidades, `interfaces/billing.ts` | Televisores incluidos; sin puesta en marcha |
| `src/plan-limits/plan-limits.service.ts` | Tope = incluidos + adicionales |
| `src/users/helpers/permission-policy.ts`, `users.service.ts` | Reglas 12, 13 y 14 |
| `src/auth/interfaces/user-role.ts` | `OWNER`; sigue fuera de `BUSINESS_ROLES`, lo que se crea desde Usuarios (v4) |
| `scripts/sql/spec65-sedes-y-televisores.sql` | Nuevo |

## Criterios de aceptación

1. Esencial con 3 televisores y una sede: $400.000, sin adicionales. Con 4: $450.000. Con otra sede de 2: $650.000;
   si esa otra tiene 3: $700.000.
2. Un cliente con 3 sedes y 2 administradores (uno con dos sedes, otro con una) se crea en una petición. Con un usuario
   repetido en el segundo, no queda nada creado y el error señala `admins.1.username`.
3. Cada administrador ve en `/my-sites` solo las suyas, y entrar a una ajena, del mismo cliente o de otro, da 404. Se
   prueban todos los cruces: propia, asignada, del mismo cliente sin asignar, de otro cliente, apagada e inexistente.
4. Con un token de Norte, ninguna ruta de `/users`, `/rooms`, `/screens`, `/appointments`, `/tickets` y `/reports`
   devuelve ni cambia nada de Sur, aunque la persona lleve las dos.
5. El administrador de una sede no puede cambiarle la contraseña, el usuario, el rol ni el estado a uno que lleva más.
6. No se puede dejar una sede sin administrador, por ninguno de los caminos de la regla 12.
7. Quitar una sede deja fuera en la siguiente petición a quien estaba en ella.
8. La migración, en una copia de la base: mismas sedes, cuentas y pagos; la suma de los pagos no cambia; el pago de
   $500.000 queda en «Otro» con su nota; repetirla no cambia nada.
9. Ni `setup` ni «puesta en marcha» aparecen en `src/` ni en `/api/docs-json`.
10. El dueño entra y solo le responde `/my-plan`: ni `/users`, ni `/rooms`, ni `/screens`, ni `/my-sites`. Una sede cuya
    única persona es el dueño se rechaza con `site_without_admin`. El administrador no lo ve ni lo puede cambiar.
11. `npm run build`, `npm run lint` y las pruebas unitarias sin errores.

## Progreso

- [x] Aprobación del dueño y decisión D1 (2026-12-26)
- [x] Reglas puras y sus pruebas: precio, alcance de sedes, permisos entre cuentas
- [x] Migración, probada en una copia
- [x] Planes, cobro y topes; fuera la puesta en marcha
- [x] `user_sites`, entrada, token y `/my-sites`
- [x] Crear un cliente con varias sedes y administradores
- [x] Cuentas del panel y Usuarios de la sede
- [x] Verificación contra la base, con todos los cruces entre sedes
- [x] v4: el dueño con su propio rol, sin sedes que administrar
- [x] v4 verificada en una copia y pasada a la base local
