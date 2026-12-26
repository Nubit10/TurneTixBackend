-- SPEC-66: la publicidad en los televisores no se cobra ni se nombra en los planes.
--
-- En toda base, después del de la SPEC-65 y antes de arrancar la API con el código
-- de la SPEC-66. Primero, una copia: borra dos columnas de precios.
--   psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--
-- Los pagos ya registrados no cambian. Se puede correr varias veces.
BEGIN;

ALTER TABLE plans DROP COLUMN IF EXISTS "adsPrice";
ALTER TABLE organizations DROP COLUMN IF EXISTS "hasAds";

-- El punto de fábrica del plan Integrado: todos pueden poner sus imágenes y videos.
UPDATE plans
   SET features = array_remove(features, 'Publicidad con imágenes y videos en los televisores, incluida')
 WHERE 'Publicidad con imágenes y videos en los televisores, incluida' = ANY (features);

COMMIT;

SELECT name AS plan, features AS incluye FROM plans ORDER BY position;
