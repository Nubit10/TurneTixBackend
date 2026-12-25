-- SPEC-56: clientes, planes, pagos y sedes. Solo agrega: no cambia ni borra datos.
--
-- Orden (fuera de dev; en dev, `synchronize` las crea al arrancar):
--   1. Correr este archivo:  psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--   2. Arrancar la API con el código de la SPEC-56. Al arrancar crea los dos
--      planes de partida y une cada negocio que ya existe a su propio cliente.
--
-- Se puede correr varias veces.
BEGIN;

DO $$ BEGIN
  CREATE TYPE organizations_kind_enum AS ENUM ('PRIVATE', 'PUBLIC');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE organizations_period_enum AS ENUM
    ('MONTHLY', 'QUARTERLY', 'SEMIANNUAL', 'ANNUAL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  CREATE TYPE payments_concept_enum AS ENUM ('SUBSCRIPTION', 'SETUP', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS plans (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  integration boolean NOT NULL DEFAULT false,
  "monthlyPrice" integer NOT NULL,
  "extraScreenPrice" integer NOT NULL,
  "maxScreens" integer NOT NULL,
  "extraSitePrice" integer NOT NULL,
  "setupPrice" integer NOT NULL DEFAULT 0,
  "siteSetupPrice" integer NOT NULL DEFAULT 0,
  "adsPrice" integer NOT NULL DEFAULT 0,
  "minimumMonthlyPrice" integer NOT NULL DEFAULT 0,
  features text[] NOT NULL DEFAULT '{}',
  position integer NOT NULL DEFAULT 0,
  "isActive" boolean NOT NULL DEFAULT true,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS billing_settings (
  id integer PRIMARY KEY,
  "quarterlyDiscount" integer NOT NULL DEFAULT 3,
  "semiannualDiscount" integer NOT NULL DEFAULT 6,
  "annualDiscount" integer NOT NULL DEFAULT 10,
  "privateGraceDays" integer NOT NULL DEFAULT 15,
  "publicGraceDays" integer NOT NULL DEFAULT 60,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  name text NOT NULL,
  "mainSiteId" uuid,
  "taxId" text UNIQUE,
  kind organizations_kind_enum NOT NULL DEFAULT 'PRIVATE',
  "contactName" text,
  "contactPhone" text,
  "contactEmail" text,
  "planId" uuid REFERENCES plans(id) ON DELETE RESTRICT,
  period organizations_period_enum NOT NULL DEFAULT 'MONTHLY',
  "agreedMonthlyPrice" integer,
  "hasAds" boolean NOT NULL DEFAULT false,
  "contractNumber" text,
  "startsOn" date,
  "expiresOn" date,
  notes text,
  "suspendedAt" timestamptz,
  "suspendedSiteIds" uuid[] NOT NULL DEFAULT '{}',
  "lastExpiryNotice" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "organizationId" uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  concept payments_concept_enum NOT NULL DEFAULT 'SUBSCRIPTION',
  amount integer NOT NULL,
  months integer NOT NULL DEFAULT 0,
  "paidOn" date NOT NULL,
  "coversFrom" date,
  "coversTo" date,
  method text,
  reference text,
  note text,
  "recordedById" uuid REFERENCES users(id) ON DELETE SET NULL,
  "voidedAt" timestamptz,
  "voidReason" text,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_organization_paid_idx
  ON payments ("organizationId", "paidOn");

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS "organizationId" uuid
    REFERENCES organizations(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "contractedScreens" integer NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS businesses_organization_idx
  ON businesses ("organizationId");

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS "organizationId" uuid
    REFERENCES organizations(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "lastLoginAt" timestamptz;

COMMIT;
