# Probar el backend desde otro PC (ngrok)

El desarrollador frontend prueba contra este backend, que corre en el PC del
dueño, a través de un túnel de ngrok.

## En el PC del backend (dueño)

ngrok ya está instalado (winget) y con el authtoken configurado.

1. Docker Desktop encendido y la base arriba:

   ```
   docker-compose up -d
   ```

2. La API (puerto **3010**; el 3000 lo usan otros proyectos):

   ```
   npm run start:dev
   ```

3. En otra terminal, el túnel:

   ```
   npm run tunel
   ```

   ngrok muestra una línea `Forwarding https://xxxx.ngrok-free.app -> http://localhost:3010`.
   Esa URL es la que se le pasa al frontend.

> En el plan gratis **la URL cambia cada vez que se reinicia ngrok**. Para una
> fija: en dashboard.ngrok.com → Domains, reclamar el dominio gratuito y
> arrancar con `ngrok http --url=<tu-dominio>.ngrok-free.app 3010`.

La consola de ngrok en `http://127.0.0.1:4040` muestra cada petición que
llega, útil para depurar lo que manda el frontend.

## En el PC del frontend

- URL base de la API: `https://xxxx.ngrok-free.app/api`
- Swagger: `https://xxxx.ngrok-free.app/api/docs`
- **Toda petición debe llevar la cabecera `ngrok-skip-browser-warning: true`.**
  Sin ella, ngrok gratis responde con su página de aviso (HTML) en vez del
  JSON de la API.
- Autenticación: `POST /api/auth/login` con
  `{ "username": "admin", "password": "..." }` (solo usuario y contraseña; el
  negocio sale de la cuenta, y mandar `businessCode` da 400). `admin` es del
  negocio `hospital-chinu`; `admin.prueba`, del negocio `prueba`. La contraseña
  se la pasa el dueño (en su `.env`, `SEED_BUSINESS_ADMIN_PASSWORD`). Luego cabecera
  `Authorization: Bearer <token>`. El token dura 2 h; `GET /api/auth/check-status`
  lo renueva hasta un máximo de 12 h desde el login.
- Menú y permisos: `GET /api/auth/sections` trae el catálogo; la cuenta trae
  sus `sections` (`null` = las de su rol; un ADMIN ve todo).

## CORS

En el `.env` del backend, `CORS_ORIGINS=*` acepta cualquier origen: es lo
cómodo mientras se prueba con ngrok. Para restringirlo, poner el origen del
frontend (por ejemplo `CORS_ORIGINS=http://localhost:5173`) y reiniciar la API.
