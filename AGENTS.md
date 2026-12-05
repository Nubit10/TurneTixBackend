# DigiTurno — backend NestJS

API de DigiTurno: sistema de turnos **multi-negocio**. NestJS 11 · TypeORM ·
PostgreSQL · JWT (Passport).

**Es una migración.** El backend sale, módulo por módulo, del monolito Next.js
`C:\Users\Daniel Rivero\Documents\Sistema De Turnos` (un solo hospital).
Ese monolito es la **fuente de verdad de las reglas** y es de solo lectura.
Producto: `PRODUCT.md`. Plan, orden de módulos y decisiones abiertas:
`docs/MIGRACION.md`. Pruebas del frontend vía ngrok: `docs/NGROK.md`.

> **Las conversaciones se borran.** Este archivo es la memoria del proyecto.
> Todo agente (o persona) que empiece una sesión **lee este archivo completo
> primero**, y antes de terminar **actualiza la sección "Estado"**. Si algo no
> está escrito aquí o en `docs/specs/`, no existe para la próxima sesión.

---

## Estado

> Única fuente de verdad del avance. Se actualiza al cerrar cada sesión.

**Fase:** 3 — Migrando. Módulos 1 y 2 verificados; módulo 3: SPEC-04 verificada.
**Producto:** definido (`PRODUCT.md`): turnero multi-negocio migrado del monolito.
**Decisiones globales (resueltas):** rutas nuevas REST en inglés (no se copia
el contrato del monolito, sí sus reglas), tiempo real por SSE, negocio
identificado por su cuenta: el personal entra solo con usuario y contraseña
(`username` único en toda la plataforma, D3 v3); televisores y médicos usarán
el código del negocio. Glosario obligatorio en `docs/MIGRACION.md`.
**Siguiente paso:** que el frontend conecte Servicios y Consultorios (SPEC-04,
verificada) y escribir SPEC-05 (programas y especialidades). Luego SPEC-06
(profesionales).
**Para entrar en local** (`POST /api/auth/login` con `{ username, password }`):
`admin` → negocio `hospital-chinu` (creado a mano el 2026-12-05 para el
frontend); `admin.prueba` → negocio `prueba` (del seed); los dos con la
contraseña `SEED_BUSINESS_ADMIN_PASSWORD`. Super admin `superadmin`.
Contraseñas en `.env` (`SEED_*`). `hospital-chinu` vive solo en la base local:
si se borra la base, hay que crearlo otra vez con `POST /api/businesses`.
**Entorno:** API en el puerto **3010** (el 3000 lo usan otros proyectos).
Postgres en Docker (`DigiTurnoDB`). Túnel para el frontend: `npm run tunel`.

### Specs

| Spec | Título | Estado | Notas |
| --- | --- | --- | --- |
| [SPEC-01](docs/specs/SPEC-01-base-del-proyecto.md) | Base del proyecto (config, BD, validación, auth, common) | verificada | v2: puerto 3010 y `CORS_ORIGINS=*` para ngrok. Su `User` lo reemplaza SPEC-02 |
| [SPEC-02](docs/specs/SPEC-02-negocios-y-cuentas.md) | Negocios y cuentas (multi-negocio, login por usuario, roles, secciones) | verificada | v3: login solo usuario + contraseña, `username` único global. 38/38 comprobaciones. Ver "Resultado" |
| [SPEC-03](docs/specs/SPEC-03-auditoria-y-seguridad.md) | Auditoría y seguridad (registro de eventos, frenos, cifrado) | verificada | Módulo 2. 23 unitarias + 7 en vivo. El frontend solo ve 429 con `Retry-After` |
| [SPEC-04](docs/specs/SPEC-04-servicios-y-consultorios.md) | Catálogo: servicios y consultorios | verificada | Módulo 3, parte 1/3. 24/24 en vivo. Reglas que dependen de turnos/citas/profesionales quedan como métodos con nombre |

### Bitácora (solo las últimas 5 sesiones; lo viejo se borra)

- **2026-12-05** — SPEC-04 implementada y verificada: `src/services`,
  `src/offices` (número de consultorio), `@RequireSection` con varias llaves,
  helpers `auth/helpers/business-scope.ts` y `section-access.ts`.

- **2026-12-05** — Leído el catálogo del monolito. Módulo 3 partido en tres
  specs; SPEC-04 (servicios y consultorios) en borrador, con la tabla de reglas
  que se activan cuando existan turnos, citas, profesionales y televisores.

- **2026-12-05** — SPEC-03 aprobada, implementada y verificada: `src/security`
  (registro de eventos con lista blanca, limitador común, freno general por IP
  y por persona con 429 + `Retry-After`, consultas pesadas, `TRUST_PROXY`,
  cifrado). Cuentas y login ya dejan sus apuntes. Pruebas: `npm test`.

- **2026-12-05** — El frontend ya inicia sesión contra el backend por ngrok.
  Leído `lib/seguridad`; SPEC-03 (módulo 2) en borrador. Acordado: cada
  módulo se conecta con el frontend al verificarse (paso 5 de "Cómo se migra").

- **2026-12-05** — SPEC-02 v3 aprobada, implementada y verificada (38/38): el
  login ya no lleva `businessCode`; `username` único en toda la plataforma; el
  admin del seed pasa a `admin.prueba` (base local migrada a mano).

---

## Metodología: Spec-Driven Development

**No se escribe código sin una spec aprobada.** El flujo de cada
funcionalidad es:

```
borrador ──► aprobada ──► en curso ──► implementada ──► verificada
   │             │            │
   └──► descartada   └──► bloqueada (dice por qué y qué la desbloquea)
```

| Estado | Significa | Quién lo mueve |
| --- | --- | --- |
| `borrador` | Spec escrita, falta decisión del dueño | Agente |
| `aprobada` | El dueño dijo sí. Se puede implementar | **Solo el dueño** |
| `en curso` | Hay código a medias. La spec lista qué falta | Agente |
| `bloqueada` | No puede avanzar; la spec dice por qué | Agente |
| `implementada` | Código completo, compila y pasa lint/tests | Agente |
| `verificada` | Criterios de aceptación probados contra la API real | Agente + dueño |
| `descartada` | No se hace. Se conserva el archivo y el motivo | Dueño |

Reglas:

1. **Una spec por funcionalidad**, en `docs/specs/SPEC-NN-titulo-en-kebab.md`,
   numeración consecutiva, nunca se reutiliza un número. Usa
   `docs/specs/_PLANTILLA.md`.
2. La línea `Estado:` de la spec y la tabla de arriba **siempre coinciden**.
   Al cambiar una, cambia la otra.
3. Una spec `en curso` tiene la sección **"Progreso"** con checkboxes. Es lo que
   permite retomar tras borrar la conversación: marca cada paso al terminarlo,
   no al final.
4. Si al implementar la spec resulta incorrecta, **se corrige la spec primero**
   (y se anota la versión: v2, v3…), luego el código.
5. Decisiones abiertas van en la spec como `> Decisión pendiente: …`. No se
   implementa lo que depende de una decisión pendiente.

### Al empezar una sesión

1. Lee este archivo.
2. Abre solo la(s) spec(s) `en curso` o la que el dueño indique.
3. Continúa desde el primer checkbox sin marcar de "Progreso".

### Al terminar una sesión

1. Marca los checkboxes hechos en la spec y su `Estado:`.
2. Actualiza **Estado** aquí: fase, tabla de specs, siguiente paso.
3. Añade una línea a la bitácora (fecha, qué se hizo, qué quedó pendiente).
   Deja solo las 5 últimas.

---

## Cómo se migra un módulo

1. Toca el siguiente módulo de la tabla de `docs/MIGRACION.md`.
2. Lee en el monolito su `lib/<dominio>/`, sus rutas `app/api/...` y **sus
   pruebas** `tests/*.test.mjs`: ahí están las reglas y los casos borde.
3. Escribe la spec con el modelo **multi-negocio**: `negocioId` en cada
   entidad, unicidades por negocio, el negocio siempre del token.
4. Tras aprobarla, implementa y verifica. Marca el módulo en `docs/MIGRACION.md`.
5. **Se conecta enseguida con el frontend** (decisión del dueño, 2026-12-05):
   cada spec lleva una sección "Para el frontend" con las rutas y cambios que
   le tocan. Al verificar el módulo, se le entrega al dueño un prompt listo
   para el Claude del desarrollador frontend (contrato, ejemplos, errores,
   prueba final), y el dueño confirma que el frontend lo probó por el túnel
   (`docs/NGROK.md`). Para depurar lo que manda el frontend: la consola de
   ngrok (`http://127.0.0.1:4040/api/requests/http`).

## Cómo se escribe el código

Guía de estructura: el backend de referencia `D:\Vibetel\vibetel-backend`.
Guía de sintaxis/CLI: `D:\MVPs\DigiTurno\nest-cheatsheet.pdf`.
Ante la duda, **mira cómo lo hace Vibetel** y cópialo, salvo lo marcado en
"Lo que NO se copia de Vibetel".

### Estructura

```
src/
  main.ts                 prefijo 'api', ValidationPipe global, Swagger, CORS
  app.module.ts           ConfigModule global, TypeORM, módulos de dominio
  common/                 lo transversal, sin dominio
    adapters/             envoltorios de libs externas (axios, socket.io…)
    decorators/  dtos/  filters/  guards/  interceptors/  pipes/
    dtos/pagination.dto.ts
  auth/                   (o user/) login, JWT, roles
    decorators/           auth.decorator.ts, get-user.decorator.ts, role-protected.decorator.ts
    guards/               user-role.guard.ts
    interfaces/           jwt-payload.interface.ts, valid-roles.ts
    strategies/           jwt.strategy.ts
  <dominio>/              uno por recurso, en kebab-case y en inglés
    dto/                  create-<x>.dto.ts, update-<x>.dto.ts (PartialType)
    entities/             <x>.entity.ts
    interfaces/           enums de estado/tipo: <x>-status.ts
    helpers/              funciones puras del dominio
    <dominio>.controller.ts
    <dominio>.service.ts
    <dominio>.module.ts
  jobs/                   tareas programadas (@nestjs/schedule), una carpeta por job
  seed/                   SeedModule + data/*.seed.ts
```

Generar siempre con el CLI: `nest g resource <nombre> --no-spec` (o
`nest g mo|co|s|gu|d|in|pi <path/nombre>`). Usa `-d` para ver antes qué crea.

### Patrones obligatorios

- **Controller delgado**: recibe, valida (pipes/DTO), delega. Sin lógica de
  negocio ni acceso a repositorios.
- **Service con la lógica**: inyecta `@InjectRepository(Entidad)` y otros
  services. Los errores con excepciones de Nest (`NotFoundException`,
  `BadRequestException`, `ForbiddenException`…). Mensajes al usuario en español.
- **Errores de BD** centralizados en un `handleDBErrors(error): never` por
  service (o en `common/`): `23505` → `BadRequestException(error.detail)`; el
  resto se registra con `Logger` y lanza `InternalServerErrorException`.
- **DTOs con class-validator** y mensajes en español. `Update*Dto extends
  PartialType(Create*Dto)` de `@nestjs/mapped-types` (o `@nestjs/swagger` si
  se documenta). Query numéricos con `@Type(() => Number)`.
- **IDs**: `@PrimaryGeneratedColumn('uuid')` y `@Param('id', ParseUUIDPipe)`.
- **Entidades**: `@Entity('<plural_snake>')`, `@CreateDateColumn`,
  `@UpdateDateColumn`, columnas sensibles con `select: false` (password).
- **Enums** de estado en `<dominio>/interfaces/<x>-status.ts` y en la columna
  `type: 'enum'`.
- **Auth**: `@Auth(UserRole.SUPER_ADMIN, …)` (por rol) o
  `@RequireSection('users')` (por sección del catálogo `auth/interfaces/sections.ts`;
  lo normal en rutas de negocio). Ambos componen `RoleProtected` +
  `UseGuards(AuthGuard(), UserRoleGuard)`. Usuario actual con `@GetUser()` o
  `@GetUser('id')`. Rutas públicas no llevan `@Auth`.
- **Multi-negocio**: el negocio sale SIEMPRE de `@GetUser('businessId')`, nunca
  del cuerpo ni de la URL. Toda consulta filtra por él; un id de otro negocio
  responde **404** (no 403). Ejemplo completo: `src/users/users.service.ts`.
- **Módulos**: cada uno registra sus entidades con
  `TypeOrmModule.forFeature([...])` y exporta `TypeOrmModule` y su service si
  otro módulo los usa. Importa `AuthModule` para poder usar `@Auth`.
- **Config**: nada de `process.env` suelto en services; inyecta
  `ConfigService`. Toda variable nueva va también en `.env.template`.
- **Paginación**: `PaginationDto` (`limit`, `offset`) de `common/dtos`.
- **Swagger**: `@ApiTags` por controller; `addBearerAuth()` en `main.ts`.

### Lo que NO se copia de Vibetel

- `synchronize: true` fijo → aquí solo cuando `STAGE=dev`. En otro ambiente se
  usan migraciones.
- `console.log` en services → usar `new Logger(NombreService.name)`.
- Módulos importados dos veces en `AppModule`, DTOs duplicados
  (`create-reservation.dto copy.ts`), archivos sin uso.
- Errores genéricos tipo "Please check server logs" sin registrar el error.
- Versiones: Vibetel usa Nest 10; este repo es **Nest 11**. Las libs
  `@nestjs/*` más nuevas ya piden Nest 12: instala con versión mayor explícita
  (`@nestjs/swagger@^11`, `@nestjs/config@^4`…). TypeORM está en 1.x.

### Antes de marcar algo como `implementada`

1. `npm run build` sin errores.
2. `npm run lint` sin errores.
3. Las rutas nuevas probadas contra la base real (no basta un 401 sin token).
4. Todos los campos del DTO se guardan: un campo ignorado en silencio es peor
   que un 400.

---

## Cosas que NO se hacen sin preguntar

- Implementar sin spec `aprobada`.
- Cambiar una spec `aprobada` en algo que altere el alcance o el contrato.
- Borrar datos o tablas, o correr migraciones contra una base que no sea local.
- Añadir dependencias grandes (colas, otro ORM, otro proveedor de auth).
- Commits y push: solo cuando el dueño lo pida.
