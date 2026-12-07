# SPEC-11 — Fechas de registro con zona horaria

Estado: verificada (2026-12-07, v1, aprobada por el dueño). Alcance: transversal. Las columnas
`createdAt`/`updatedAt` de las tablas de SPEC-02 a SPEC-07 pasan a
`timestamptz`, conservando el instante de cada fila. No toca reglas de
negocio. Número 11 porque SPEC-09 y SPEC-10 ya están reservadas para el
módulo 5.

## Problema

Al verificar SPEC-08 se vio que el `createdAt` que devuelve la API sale
**5 horas corrido** (en un negocio de Bogotá, una cuenta creada a las 22:15
aparece como creada a las 03:15 del día siguiente).

La causa: `@CreateDateColumn()` y `@UpdateDateColumn()` sin tipo crean
columnas `timestamp` **sin zona**. La base las llena con `now()` en su zona
(UTC, la del contenedor) y guarda solo "la hora del reloj". Al leerlas, el
driver de Node no sabe de qué zona es esa hora y la toma como hora local del
servidor (Bogotá), así que el instante se corre. Si el servidor corriera en
otra zona, el error sería otro: la columna no dice qué instante es.

Hoy nada decide con esas fechas (solo se muestran), pero la auditoría, los
listados "creado el" del frontend y cualquier regla futura que las compare
heredan el error.

## Solución

### Columnas afectadas (18 en 11 tablas)

| Tabla | Columnas |
| --- | --- |
| `businesses`, `users`, `services`, `offices`, `programs`, `specialties`, `professionals` | `createdAt`, `updatedAt` |
| `professional_programs`, `professional_specialties`, `revoked_sessions` | `createdAt` |
| `business_settings` | `updatedAt` |

Ya estaban bien (y no se tocan): `appointments` (SPEC-08),
`security_events.occurredAt`, `revoked_sessions.expiresAt`,
`business_settings.closeRulesUpdatedAt`: todas `timestamptz`.

### Cómo se migra sin perder las fechas

1. **Primero la base, después el código.** Con `synchronize` encendido
   (`STAGE=dev`), si se cambia primero la entidad, TypeORM borra la columna y
   la vuelve a crear: todas las fechas de registro quedarían con la hora del
   cambio. Por eso el orden es al revés.
2. Un script SQL, en **una sola transacción**, convierte cada columna:
   `ALTER TABLE … ALTER COLUMN "createdAt" TYPE timestamptz USING "createdAt" AT TIME ZONE 'UTC'`.
   `AT TIME ZONE 'UTC'` es correcto porque los valores se guardaron con
   `now()` en una base en UTC (comprobado: `SHOW timezone` = `Etc/UTC`, y
   ninguna de estas columnas la escribe el código a mano).
3. Después, en cada entidad: `@CreateDateColumn({ type: 'timestamptz' })` y
   `@UpdateDateColumn({ type: 'timestamptz' })`. `synchronize` ya encuentra
   el tipo correcto y no toca nada.
4. El script queda en el repo (`docs/sql/SPEC-11-fechas-con-zona.sql`) para
   repetirlo en cualquier otra base, que no usa `synchronize`.

### Regla para adelante

Toda columna de fecha y hora es `timestamptz`, también las de
`@CreateDateColumn`/`@UpdateDateColumn`. Se agrega a "Patrones obligatorios"
de `AGENTS.md`.

### Contrato de API

Mismas rutas y campos. Lo único que cambia es el **valor** de `createdAt` y
`updatedAt` en las respuestas: ahora es el instante real (5 horas menos que
antes en Bogotá).

## Sin cambios / fuera de alcance

- Ninguna regla de negocio, ruta ni DTO.
- `hospital-chinu` y `prueba` conservan sus filas; solo cambia el tipo de sus
  columnas.
- Montar migraciones de TypeORM para otros ambientes: queda para cuando haya
  un ambiente que no sea local.

## Para el frontend

- Nada que cambiar en las llamadas. Las fechas "creado el" / "actualizado el"
  que muestre van a salir 5 horas antes que hoy (las de ahora estaban mal).
  Hay que formatearlas en la zona del negocio (`timeZone` del login), no en
  la del navegador.

## Archivos

| Archivo | Cambio |
| --- | --- |
| `docs/sql/SPEC-11-fechas-con-zona.sql` | Nuevo: las 18 conversiones en una transacción |
| `src/**/entities/*.entity.ts` (11) | `type: 'timestamptz'` en `CreateDateColumn`/`UpdateDateColumn` |
| `AGENTS.md` | Patrón obligatorio: fechas con zona |

## Criterios de aceptación

1. Tras el script, las 18 columnas son `timestamp with time zone` y ninguna
   del esquema queda sin zona.
2. Cada fila conserva su instante: el valor anterior leído como UTC es igual
   al nuevo (se compara una muestra antes y después, p. ej. el admin de
   `hospital-chinu`).
3. Con las entidades cambiadas y el servidor recargado, `synchronize` no borra
   ni recrea columnas (las fechas de la muestra siguen iguales).
4. Una cuenta o servicio recién creado devuelve un `createdAt` a menos de un
   minuto de la hora real.
5. `build`, `lint`, unitarias, e2e y las verificaciones en vivo de SPEC-05,
   06 y 08.

## Progreso

- [x] Aprobada por el dueño
- [x] Script SQL y muestra de antes
- [x] Correr el script en la base local
- [x] Entidades con `timestamptz`
- [x] Verificación (muestra, tipos, filas nuevas, regresión)

## Resultado

Verificada el 2026-12-07 en la base local, con un respaldo previo
(`pg_dump`).

| Criterio | Resultado |
| --- | --- |
| 1. 18 columnas a `timestamptz`; ninguna del esquema sin zona | ✅ (0 restantes) |
| 2. Cada fila conserva su instante | ✅ muestra de cuentas, negocios y servicios idéntica leída en UTC |
| 3. `synchronize` no recrea columnas tras recargar | ✅ la muestra sigue igual después de recargar |
| 4. Filas nuevas con la hora real | ✅ negocio y servicio nuevos a menos de 1 s de la hora real |
| 5. build, lint, unitarias, e2e; SPEC-05/06/07/08 en vivo | ✅ 63, 75, 41 y 64 comprobaciones |

El script corrió en una transacción y es idempotente (solo convierte lo que
siga sin zona).
