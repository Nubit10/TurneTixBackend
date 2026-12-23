# Pasar la API local (3010) y su base a la versión nueva

**Estado: hecho el 2026-12-22** (el dueño lo aprobó ese día). Sirve de guía para otro
equipo o para el servidor.

- Copia de antes: `D:\MVPs\DigiTurno\respaldos\digiturno-antes-de-fase2-2026-12-22.sql`,
  restaurada aparte para comprobar que sirve. La API anterior compilada está en
  `respaldos\dist-antes-de-fase2-2026-12-22` (necesita la base de esa copia).
- Mismos registros en las 34 tablas antes y después; los 443 turnos conservan
  persona, horas, consultorio y estado.
- Comprobado solo con lecturas por el frontend. Falta en la base real: asignar una
  persona a una ventanilla y llamar a alguien (en copias ya se probó).

> En otro equipo: **no compiles ni arranques este código contra una base sin
> copiar.** En desarrollo (`STAGE=dev`), `synchronize` borra las columnas al arrancar.

## Qué se pierde

Se borran `tickets.code`, `tickets.number`, `tickets.queueRef`, `services.prefix` y
`services.prefixAuto`. Lo demás del turno (persona, horas, consultorio, estado) se
queda. Sin la copia de seguridad no hay vuelta atrás.

## Pasos (Git Bash, en la carpeta del backend)

1. **Parar la API del 3010.** El túnel de ngrok puede seguir abierto.

2. **Copia de seguridad nueva.** La de `respaldos/` del 2026-12-21 ya es vieja.

   ```bash
   docker exec DigiTurnoDB pg_dump -U postgres digiturno > ../respaldos/digiturno-antes-de-fase2-$(date +%F).sql
   tail -5 ../respaldos/digiturno-antes-de-fase2-$(date +%F).sql   # debe decir "database dump complete"
   ```

3. **Actualizar la base.** Los dos archivos se pueden correr más de una vez.

   ```bash
   docker exec -i DigiTurnoDB psql -v ON_ERROR_STOP=1 -U postgres -d digiturno < scripts/sql/spec42-fase2.sql
   docker exec -i DigiTurnoDB psql -v ON_ERROR_STOP=1 -U postgres -d digiturno < scripts/sql/spec44-persona-por-ventanilla.sql
   ```

4. **Compilar y arrancar.**

   ```bash
   npm run build && node dist/main
   ```

5. **Comprobar.**
   - `POST /api/auth/login` responde y `GET /api/rooms` trae `assignedTo` en las
     ventanillas.
   - `GET /api/services` ya no trae `prefix`.
   - Hay los mismos negocios, usuarios, turnos y citas que antes.
   - En el frontend: asignar persona a una ventanilla en Admisiones, entrar con esa
     cuenta y llamar a alguien.
   - `GET /api/tickets/today` responde y `GET /api/brand` trae `name` (SPEC-45).
   - En local: las pruebas pendientes del frontend T-48.6, T-48.7 y T-50.8.

## Si algo sale mal

Para la API, restaura la copia y arranca otra vez la versión anterior del código.
Restaurar **reemplaza** la base: primero se crea otra y se revisa.

```bash
docker exec DigiTurnoDB createdb -U postgres digiturno_restaurada
docker exec -i DigiTurnoDB psql -v ON_ERROR_STOP=1 -U postgres -d digiturno_restaurada < ../respaldos/<archivo>.sql
```

Después, `DB_NAME=digiturno_restaurada` en `.env`.

## Fuera de local

En un servidor que no es de desarrollo, antes del paso 3 corre
`scripts/sql/spec42-usos-viejos.sql` para contar quién usa todavía los campos viejos.
