-- SPEC-38: el televisor muestra consultorios y tiene varios aparatos.
-- Sin migración de datos (D2): los televisores quedan en "su sala" y los
-- aparatos se vuelven a vincular. Las columnas viejas de `screens`
-- (tokenHash, linkedAt, lastConnectionAt, appVersion, showAll) las quita
-- TypeORM al arrancar en dev; fuera de dev, quitarlas aquí también.
DROP TABLE IF EXISTS screen_coverage_programs;
DROP TABLE IF EXISTS screen_coverage_specialties;
DROP TABLE IF EXISTS screen_coverage_services;
