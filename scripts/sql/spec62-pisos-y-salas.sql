-- SPEC-62: el piso es un número; un consultorio y una ventanilla son de una
-- sala de espera; un televisor es de un piso y muestra salas de ese piso.
-- Cada televisor queda mostrando lo mismo que mostraba con `screen_offices`.
--
-- OBLIGATORIO ANTES DE ARRANCAR LA VERSIÓN NUEVA, también en dev: al arrancar
-- primero, `synchronize` borra los pisos y lo que muestra cada televisor. La
-- versión vieja no funciona después de correrlo. En orden: parar la API,
-- pg_dump, spec61-una-lista-por-televisor.sql (si la base es anterior), este
-- archivo, y arrancar la versión nueva.
--
-- Se puede correr varias veces: sin la tabla `screen_offices` no hace nada.
-- Lo que no se pudo conservar igual sale como NOTICE: hay que leerlo.
--
--   docker exec -i DigiTurnoDB psql -v ON_ERROR_STOP=1 -U postgres -d digiturno < scripts/sql/spec62-pisos-y-salas.sql

BEGIN;

DO $$
DECLARE
  r record;
  g record;
  target uuid;
  target_floor int;
  new_name text;
  n int;
BEGIN
  IF to_regclass('screen_offices') IS NULL THEN
    RAISE NOTICE 'SPEC-62: ya estaba hecho.';
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'screens' AND column_name = 'show'
  ) THEN
    RAISE EXCEPTION 'Falta correr antes scripts/sql/spec61-una-lista-por-televisor.sql.';
  END IF;

  -- 1. El piso de cada sala, como número.
  CREATE TEMP TABLE t_floor ON COMMIT DROP AS
  SELECT id, floor AS written,
    COALESCE(
      CASE
        WHEN substring(floor FROM '\d+') ~ '^0*[1-9]\d?$'
          THEN substring(floor FROM '\d+')::int
      END,
      CASE
        WHEN floor ~* '\mprimer' THEN 1
        WHEN floor ~* '\msegund' THEN 2
        WHEN floor ~* '\mtercer' THEN 3
        WHEN floor ~* '\mcuart' THEN 4
        WHEN floor ~* '\mquint' THEN 5
        WHEN floor ~* '\msext' THEN 6
      END
    ) AS found
  FROM rooms;
  FOR r IN
    SELECT b.name AS business, ro.name, t.written
    FROM t_floor t JOIN rooms ro ON ro.id = t.id
    JOIN businesses b ON b.id = ro."businessId"
    WHERE t.found IS NULL ORDER BY 1, 2
  LOOP
    RAISE NOTICE 'Piso 1 por no tener número: % / % (decía: %)',
      r.business, r.name, COALESCE(r.written, 'nada');
  END LOOP;

  ALTER TABLE rooms DROP COLUMN floor;
  ALTER TABLE rooms ADD COLUMN floor int;
  UPDATE rooms ro SET floor = COALESCE(t.found, 1) FROM t_floor t WHERE t.id = ro.id;
  ALTER TABLE rooms ALTER COLUMN floor SET NOT NULL;
  DROP INDEX rooms_business_name_unique;
  CREATE UNIQUE INDEX rooms_floor_name_unique
    ON rooms ("businessId", floor, "nameKey");

  -- 2. El televisor, en el piso de su sala.
  ALTER TABLE screens ADD COLUMN floor int;
  UPDATE screens s SET floor = ro.floor FROM rooms ro WHERE ro.id = s."roomId";
  ALTER TABLE screens ALTER COLUMN floor SET NOT NULL;

  -- 3. Qué televisores muestran cada consultorio y cada ventanilla (`shown`).
  -- Uno de publicidad no muestra turnos: lo que tenga marcado no cuenta.
  CREATE TEMP TABLE t_shown ON COMMIT DROP AS
  SELECT so."screenId", so."officeId"
  FROM screen_offices so JOIN screens s ON s.id = so."screenId"
  WHERE COALESCE(s.layout -> 'queue' ->> 'visible', 'true') <> 'false';

  CREATE TEMP TABLE t_office ON COMMIT DROP AS
  SELECT o.id, o."businessId", o."roomId",
    (COALESCE(v."isAdmissions", false) AND o."roomId" IS NOT NULL) AS is_desk,
    COALESCE(
      (SELECT array_agg(so."screenId" ORDER BY so."screenId")
       FROM t_shown so WHERE so."officeId" = o.id),
      '{}'::uuid[]
    ) AS shown
  FROM offices o LEFT JOIN services v ON v.id = o."serviceId";

  -- Lo que queda mostrando cada sala: lo de sus ventanillas o, si no tiene, lo
  -- que comparte la mayoría de sus consultorios. Sin nada adentro, null.
  CREATE TEMP TABLE t_room ON COMMIT DROP AS
  SELECT ro.id, ro."businessId", ro.floor, ro.position, ro."createdAt",
    COALESCE(
      (SELECT array_agg(DISTINCT s ORDER BY s)
       FROM t_office t, unnest(t.shown) s
       WHERE t."roomId" = ro.id AND t.is_desk),
      (SELECT '{}'::uuid[] FROM t_office t
       WHERE t."roomId" = ro.id AND t.is_desk LIMIT 1),
      (SELECT t.shown FROM t_office t WHERE t."roomId" = ro.id
       GROUP BY t.shown ORDER BY COUNT(*) DESC, t.shown LIMIT 1)
    ) AS shown
  FROM rooms ro;

  -- 4. Los consultorios que salen en los mismos televisores, a una misma sala.
  FOR g IN
    SELECT t."businessId", t."roomId", t.shown, array_agg(t.id) AS ids
    FROM t_office t LEFT JOIN t_room ro ON ro.id = t."roomId"
    WHERE NOT t.is_desk AND cardinality(t.shown) > 0
      AND ro.shown IS DISTINCT FROM t.shown
    GROUP BY 1, 2, 3 ORDER BY 1, cardinality(t.shown) DESC, 3
  LOOP
    SELECT floor INTO target_floor FROM screens
    WHERE id = ANY (g.shown) ORDER BY floor, position LIMIT 1;

    SELECT id INTO target FROM t_room
    WHERE "businessId" = g."businessId" AND floor = target_floor
      AND (shown = g.shown OR shown IS NULL)
    ORDER BY (shown IS NULL), position, "createdAt" LIMIT 1;

    IF target IS NULL THEN
      new_name := 'Sala de espera';
      n := 1;
      WHILE EXISTS (
        SELECT 1 FROM rooms WHERE "businessId" = g."businessId"
          AND floor = target_floor AND "nameKey" = lower(new_name)
      ) LOOP
        n := n + 1;
        new_name := 'Sala de espera ' || n;
      END LOOP;
      INSERT INTO rooms ("businessId", name, "nameKey", floor, position)
      VALUES (
        g."businessId", new_name, lower(new_name), target_floor,
        (SELECT COALESCE(MAX(position), -1) + 1 FROM rooms
         WHERE "businessId" = g."businessId")
      ) RETURNING id INTO target;
      INSERT INTO t_room (id, "businessId", floor, shown)
      VALUES (target, g."businessId", target_floor, g.shown);
      RAISE NOTICE 'Sala nueva para % consultorios que salían en otros televisores: % (piso %)',
        cardinality(g.ids), new_name, target_floor;
    ELSE
      UPDATE t_room SET shown = g.shown WHERE id = target AND shown IS NULL;
    END IF;

    UPDATE t_office SET "roomId" = target WHERE id = ANY (g.ids);
  END LOOP;

  -- Los que no salían en ninguno: a la única sala, si el negocio tiene una.
  UPDATE t_office t SET "roomId" = ro.id
  FROM rooms ro
  WHERE t."roomId" IS NULL AND ro."businessId" = t."businessId"
    AND (SELECT COUNT(*) FROM rooms x WHERE x."businessId" = t."businessId") = 1;

  UPDATE offices o SET "roomId" = t."roomId" FROM t_office t
  WHERE t.id = o.id AND o."roomId" IS DISTINCT FROM t."roomId";

  -- 5. Qué salas de su piso muestra cada televisor. Sin nada marcado, la suya.
  CREATE TABLE screen_rooms (
    "screenId" uuid NOT NULL,
    "roomId" uuid NOT NULL,
    CONSTRAINT screen_rooms_pk PRIMARY KEY ("screenId", "roomId"),
    CONSTRAINT screen_rooms_screen_fk FOREIGN KEY ("screenId")
      REFERENCES screens (id) ON DELETE CASCADE,
    CONSTRAINT screen_rooms_room_fk FOREIGN KEY ("roomId")
      REFERENCES rooms (id) ON DELETE CASCADE
  );
  INSERT INTO screen_rooms ("screenId", "roomId")
  SELECT DISTINCT s.id, ro.id
  FROM screens s
  JOIN screen_offices so ON so."screenId" = s.id
  JOIN offices o ON o.id = so."officeId"
  JOIN rooms ro ON ro.id = o."roomId" AND ro.floor = s.floor;
  INSERT INTO screen_rooms ("screenId", "roomId")
  SELECT s.id, s."roomId" FROM screens s
  WHERE NOT EXISTS (SELECT 1 FROM screen_rooms sr WHERE sr."screenId" = s.id);

  -- 6. Lo que cambió para algún televisor.
  FOR r IN
    WITH antes AS (SELECT "screenId", "officeId" FROM t_shown),
    ahora AS (
      SELECT sr."screenId", o.id AS "officeId"
      FROM screen_rooms sr JOIN offices o ON o."roomId" = sr."roomId"
      JOIN screens s ON s.id = sr."screenId"
      WHERE COALESCE(s.layout -> 'queue' ->> 'visible', 'true') <> 'false'
    ),
    cambios AS (
      (SELECT 'deja de mostrar' AS que, * FROM (SELECT * FROM antes EXCEPT SELECT * FROM ahora) a)
      UNION ALL
      (SELECT 'ahora también muestra', * FROM (SELECT * FROM ahora EXCEPT SELECT * FROM antes) b)
    )
    SELECT b.name AS business, s.name AS screen, c.que, o.name AS office
    FROM cambios c JOIN screens s ON s.id = c."screenId"
    JOIN offices o ON o.id = c."officeId"
    JOIN businesses b ON b.id = s."businessId" ORDER BY 1, 2, 3, 4
  LOOP
    RAISE NOTICE '% / %: % %', r.business, r.screen, r.que, r.office;
  END LOOP;

  -- 7. Dos televisores del mismo piso no se llaman igual.
  FOR r IN
    SELECT s.id, s.name, ro.name AS room,
      row_number() OVER (
        PARTITION BY s."businessId", s.floor, s."nameKey"
        ORDER BY ro.position, s.position, s."createdAt"
      ) AS turn
    FROM screens s JOIN rooms ro ON ro.id = s."roomId"
  LOOP
    CONTINUE WHEN r.turn = 1;
    new_name := left(r.name || ' (' || r.room || ')', 60);
    n := 1;
    WHILE EXISTS (
      SELECT 1 FROM screens x JOIN screens s ON s.id = r.id
      WHERE x."businessId" = s."businessId" AND x.floor = s.floor
        AND x."nameKey" = lower(new_name) AND x.id <> s.id
    ) LOOP
      n := n + 1;
      new_name := left(r.name, 50) || ' ' || n;
    END LOOP;
    UPDATE screens SET name = new_name, "nameKey" = lower(new_name) WHERE id = r.id;
    RAISE NOTICE 'Televisor con nombre repetido en su piso: % ahora es %', r.name, new_name;
  END LOOP;

  -- El orden de los televisores ahora es por piso.
  UPDATE screens s SET position = x.turn
  FROM (
    SELECT s2.id, row_number() OVER (
      PARTITION BY s2."businessId", s2.floor
      ORDER BY ro.position, s2.position, s2."createdAt"
    ) - 1 AS turn
    FROM screens s2 JOIN rooms ro ON ro.id = s2."roomId"
  ) x WHERE x.id = s.id;

  DROP INDEX screens_room_name_unique;
  ALTER TABLE screens DROP COLUMN "roomId";
  CREATE UNIQUE INDEX screens_floor_name_unique
    ON screens ("businessId", floor, "nameKey");
  DROP TABLE screen_offices;
END $$;

COMMIT;
