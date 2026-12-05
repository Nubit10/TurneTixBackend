# DigiTurno API

Backend de DigiTurno. NestJS 11 · TypeORM · PostgreSQL · JWT.

> Antes de trabajar en el proyecto lee [AGENTS.md](AGENTS.md): estado,
> metodología (spec-driven) y convenciones. Las specs están en `docs/specs/`.

## Levantar en local

1. Instalar dependencias

   ```
   npm install
   ```

2. Copiar `.env.template` a `.env` y llenar `DB_PASSWORD` y `JWT_SECRET`.

3. Levantar la base de datos (Docker Desktop encendido)

   ```
   docker-compose up -d
   ```

4. Levantar la API en modo desarrollo

   ```
   npm run start:dev
   ```

   Con `STAGE=dev` TypeORM crea las tablas solo (`synchronize`).

- API: `http://localhost:3010/api`
- Swagger: `http://localhost:3010/api/docs`
- Para que el frontend pruebe desde otro PC: `npm run tunel` (ver
  [docs/NGROK.md](docs/NGROK.md)).

## Comandos

| Comando | Para qué |
| --- | --- |
| `npm run start:dev` | Desarrollo con recarga |
| `npm run build` | Compilar a `dist/` |
| `npm run lint` | ESLint + Prettier |
| `npm run test` | Pruebas unitarias |
| `nest g resource <nombre> --no-spec` | Nuevo módulo de dominio |

## Versiones

Este repo usa **Nest 11**. Las últimas versiones de `@nestjs/swagger` y otras
libs oficiales ya piden Nest 12: instala siempre la mayor compatible
(`@nestjs/swagger@^11`, `@nestjs/config@^4`, `@nestjs/jwt@^11`…).
