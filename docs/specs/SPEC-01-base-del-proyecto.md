# SPEC-01 — Base del proyecto: configuración, base de datos, validación, auth y common

Estado: verificada (2026-12-05, v2). Alcance: infraestructura transversal. No
crea ningún módulo de negocio (turnos, sedes, etc.): esos van en specs propias
cuando `PRODUCT.md` esté definido.

> v2 (2026-12-05): puerto por defecto **3010** (el 3000 lo ocupan otros
> proyectos) y `CORS_ORIGINS=*` acepta cualquier origen, para probar el
> frontend por ngrok (`docs/NGROK.md`). Verificado a través del túnel.

## Problema

El repo es el esqueleto de `nest new`: sin base de datos, sin variables de
entorno, sin validación ni autenticación. Cualquier funcionalidad necesita esa
base y debe seguir la estructura de `D:\Vibetel\vibetel-backend`.

## Solución

Replicar la base de Vibetel adaptada a Nest 11 y corrigiendo lo marcado en
AGENTS.md ("Lo que NO se copia de Vibetel").

### Dependencias

```
@nestjs/config @nestjs/typeorm typeorm pg
class-validator class-transformer @nestjs/mapped-types
@nestjs/jwt @nestjs/passport passport passport-jwt bcrypt
@nestjs/swagger
-D @types/passport-jwt @types/bcrypt
```

### Infraestructura

- `docker-compose.yaml`: Postgres local (`postgres:16`), volumen `./postgres`
  (ya ignorado en `.gitignore`).
- `.env.template`: `STAGE`, `PORT`, `DB_HOST`, `DB_PORT`, `DB_NAME`,
  `DB_USERNAME`, `DB_PASSWORD`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `CORS_ORIGINS`.
- `main.ts`: prefijo `api`, `ValidationPipe({ whitelist, forbidNonWhitelisted,
  transform })`, Swagger en `/api/docs` con `addBearerAuth()`, CORS desde
  `CORS_ORIGINS`, `Logger('Bootstrap')`.
- `app.module.ts`: `ConfigModule.forRoot({ isGlobal: true })`,
  `TypeOrmModule.forRootAsync` con `ConfigService`, `autoLoadEntities: true`,
  `synchronize: STAGE === 'dev'`, SSL solo en `prod`.
- Se eliminan `app.controller.ts`, `app.service.ts` y su spec.

### common/

- `dtos/pagination.dto.ts` (`limit`, `offset`).
- `helpers/handle-db-errors.ts`: `23505` → `BadRequestException(detail)`;
  resto → `Logger.error` + `InternalServerErrorException`.

### auth/

| Pieza | Archivo |
| --- | --- |
| Entidad `users` (`id` uuid, `fullName`, `email` único, `password` `select:false`, `roles text[]`, `isActive`, fechas) | `auth/entities/user.entity.ts` |
| Roles | `auth/interfaces/valid-roles.ts` |
| Payload JWT `{ id }` | `auth/interfaces/jwt-payload.interface.ts` |
| Estrategia JWT (valida usuario existente y activo) | `auth/strategies/jwt.strategy.ts` |
| `@Auth(...roles)`, `@GetUser()`, `@RoleProtected()` | `auth/decorators/` |
| `UserRoleGuard` | `auth/guards/user-role.guard.ts` |

### Contrato de API

| Verbo | Ruta | Rol | Cuerpo | Respuesta | Errores |
| --- | --- | --- | --- | --- | --- |
| POST | `/api/auth/register` | público | `{ fullName, email, password }` | usuario sin password + `{ token, expiresAt }` | 400 email repetido / validación |
| POST | `/api/auth/login` | público | `{ email, password }` | igual que register | 401 credenciales |
| GET | `/api/auth/check-status` | autenticado | — | usuario + token renovado | 401 |

> Decisión pendiente: los nombres de los roles (`ValidRoles`). Dependen de
> `PRODUCT.md`. Mientras tanto: `admin` y `user`.
>
> Decisión pendiente: ¿el registro es público o solo un `admin` crea usuarios?
> Por defecto se deja público, como Vibetel.

## Sin cambios / fuera de alcance

- Login con Google, correo, subida de archivos, websockets, jobs: specs aparte
  cuando el producto los pida.
- Migraciones: se activan cuando exista un ambiente distinto de `dev`.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `package.json` | Dependencias de arriba |
| `docker-compose.yaml`, `.env.template` | Nuevos |
| `src/main.ts`, `src/app.module.ts` | Reescritos |
| `src/app.controller*.ts`, `src/app.service.ts` | Eliminados |
| `src/common/**` | Nuevos |
| `src/auth/**` | Nuevo módulo |
| `README.md` | Cómo levantar el proyecto (en español) |

## Criterios de aceptación

1. `docker-compose up -d` + `npm run start:dev` levanta sin errores y crea la
   tabla `users`.
2. `/api/docs` muestra Swagger con las 3 rutas de auth.
3. Register con email repetido → 400 con mensaje claro.
4. Login con password incorrecto → 401. Correcto → token.
5. `check-status` sin token → 401; con token → usuario.
6. Una ruta de prueba con `@Auth(ValidRoles.admin)` responde 403 a un `user`.
7. Propiedad extra en el cuerpo → 400 (`forbidNonWhitelisted`).
8. `npm run build` y `npm run lint` sin errores.

## Progreso

- [x] Instalar dependencias
- [x] docker-compose + .env.template + README
- [x] main.ts y app.module.ts
- [x] common/
- [x] auth/ (entidad, estrategia, decoradores, guard)
- [x] auth controller + service (register, login, check-status)
- [x] Verificación de criterios 1–8 contra Postgres local

## Resultado

Verificada el 2026-12-05 contra Postgres 16 local (Docker), con un usuario de
prueba que se borró al terminar.

| # | Resultado |
| --- | --- |
| 1 | Levanta y crea `users` (uuid, `roles text[]` por defecto `{user}`, email único) |
| 2 | Swagger en `/api/docs` con register, login, check-status |
| 3 | Email repetido → 400 `Key (email)=(…) already exists.` |
| 4 | Password incorrecto → 401 "Credenciales no válidas."; correcto → `token` + `expiresAt` |
| 5 | Sin token → 401; con token → usuario y token renovado. Usuario inactivo → 401 |
| 6 | Ruta temporal `@Auth(ValidRoles.admin)`: `user` → 403, `admin` → 200. Ruta eliminada después |
| 7 | Propiedad extra → 400 `property hack should not exist` |
| 8 | `npm run build`, `npm run lint` y `npm run test:e2e` (2 pruebas) sin errores |

Desviaciones y notas:

- Las últimas versiones de `@nestjs/swagger`, `@nestjs/config`, etc. piden
  Nest 12. Se instalaron las mayores compatibles con Nest 11 (`swagger@^11`,
  `config@^4`, `jwt@^11`, `passport@^11`, `typeorm` (Nest) `@^11`).
  `typeorm` quedó en **1.x** (la estable actual; `@nestjs/typeorm@11` la
  admite). Vibetel usa 0.3.
- El email se guarda en minúsculas y sin espacios (`@BeforeInsert`); el login
  normaliza igual.
- `/postgres` no estaba en `.gitignore`: se añadió.
- El puerto 3000 estaba ocupado por otro proceso en esta máquina; la
  verificación se hizo con `PORT=3010`.
- El mensaje de email repetido viene en inglés desde Postgres (`detail`). Si
  se quiere en español, es un cambio pequeño en `handleDBErrors` (no pedido).
- `npm run test` (unitarias) no tiene pruebas todavía; las e2e necesitan
  Postgres levantado.
