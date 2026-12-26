# Poner Turnetix en una VPS

La guía completa, con los comandos de los dos proyectos en orden, está en el Frontend:
`docs/vps-demo-cliqcut.md`. Las voces, en detalle, en `VOZ-VPS.md`.

Lo que pone este repositorio:

| Archivo | Para qué |
| --- | --- |
| `deploy/instalar.sh` | Instala y enciende todo, Backend y Frontend, con un solo comando |
| `deploy/pm2.config.cjs` | Mantiene encendida la API en PM2 (`turnetix-api`) |
| `deploy/actualizar.sh` | Trae la versión nueva, copia la base, corre los SQL que se le digan y reinicia |
| `deploy/superadmin.sh` | Crea o cambia las credenciales del super administrador; se copia a `/root` y se edita allá |
| `deploy/respaldar.sh` | Copia de la base y de los archivos del soporte |
| `scripts/sql/esquema-inicial.sql` | Todas las tablas, para una base **nueva**. En producción la API no las crea |
| `scripts/sql/specNN-….sql` | Cambios para una base que **ya existe** |
