-- SPEC-42: quién usa todavía lo que se quita en la fase 2. SOLO LEE.
-- Correrlo en cada base (también fuera de local) antes de empezar la fase 2.

-- 1. Médicos que entran con el PIN viejo (6 dígitos + código del negocio).
SELECT b.code AS negocio, b."isActive" AS activo, count(*) AS medicos_pin_viejo
FROM professional_pins p
JOIN professionals d ON d.id = p."professionalId" AND d."isActive"
JOIN businesses b ON b.id = p."businessId"
WHERE p.format = 'v1' AND p."isActive"
GROUP BY 1, 2 ORDER BY 1;

-- 2. Aparatos vinculados con el PIN de 3 dígitos. Siguen conectados después
--    del 2026-12-28 (tienen su token); lo que se quita es volver a entrar así.
SELECT b.code AS negocio, b."isActive" AS activo, count(*) AS aparatos_pin_viejo,
       max(d."lastConnectionAt") AS ultima_conexion
FROM screen_devices d
JOIN businesses b ON b.id = d."businessId"
WHERE d."linkedBy" IS NULL
GROUP BY 1, 2 ORDER BY 1;

-- 3. Conexiones activas que reciben el código del turno (turnos o eventos).
SELECT b.code AS negocio, i.name AS conexion, i.scopes, i."lastUsedAt",
       (i."webhookUrl" IS NOT NULL AND NOT i."webhookDisabled") AS con_webhook
FROM integrations i
JOIN businesses b ON b.id = i."businessId"
WHERE i."isActive" AND b."isActive"
  AND (i.scopes::text ~ '(tickets:read|walk-in:write|arrivals:write|events:read)'
       OR (i."webhookUrl" IS NOT NULL AND NOT i."webhookDisabled"))
ORDER BY 1, 2;
