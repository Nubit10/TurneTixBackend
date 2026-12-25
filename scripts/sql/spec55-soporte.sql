-- SPEC-55: soporte técnico con tickets, avisos al celular del dueño y municipio
-- de cada negocio. Solo agrega: no cambia ni borra datos.
--
-- Orden (fuera de dev; en dev, `synchronize` las crea al arrancar):
--   1. Correr este archivo:  psql -v ON_ERROR_STOP=1 -U <usuario> -d <base> -f ...
--   2. En el `.env`, SUPPORT_FILES_DIR con una carpeta fuera del código donde la
--      API pueda escribir (ahí van las fotos de los tickets abiertos).
--   3. Arrancar la API con el código de la SPEC-55.
--
-- Se puede correr varias veces.
BEGIN;

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS department text;

DO $$ BEGIN
  CREATE TYPE support_tickets_topic_enum AS ENUM
    ('SCREEN', 'VOICE', 'APPOINTMENTS', 'CALLS', 'ACCESS', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE support_tickets_status_enum AS ENUM ('OPEN', 'CLOSED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS support_tickets (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  number SERIAL NOT NULL UNIQUE,
  "businessId" uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  "userId" uuid REFERENCES users(id) ON DELETE SET NULL,
  "professionalId" uuid REFERENCES professionals(id) ON DELETE SET NULL,
  "requesterName" varchar(160) NOT NULL,
  "requesterRole" varchar(12) NOT NULL,
  topic support_tickets_topic_enum NOT NULL,
  status support_tickets_status_enum NOT NULL DEFAULT 'OPEN',
  "isPriority" boolean NOT NULL DEFAULT false,
  "unreadBySupport" integer NOT NULL DEFAULT 0,
  "unreadByRequester" integer NOT NULL DEFAULT 0,
  "lastText" varchar(160) NOT NULL DEFAULT '',
  "lastFromSupport" boolean NOT NULL DEFAULT false,
  "lastMessageAt" timestamptz NOT NULL,
  "closedAt" timestamptz,
  "closedBy" uuid,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_support_tickets_status_last"
  ON support_tickets (status, "lastMessageAt");
CREATE INDEX IF NOT EXISTS "IDX_support_tickets_business_last"
  ON support_tickets ("businessId", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "IDX_support_tickets_user_last"
  ON support_tickets ("userId", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "IDX_support_tickets_professional_last"
  ON support_tickets ("professionalId", "lastMessageAt");

CREATE TABLE IF NOT EXISTS support_messages (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "ticketId" uuid NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  "fromSupport" boolean NOT NULL,
  "authorName" varchar(160) NOT NULL,
  text text NOT NULL DEFAULT '',
  "fileName" varchar(120),
  "fileKind" varchar(10),
  "fileType" varchar(100),
  "fileBytes" integer,
  "storedAs" varchar(40),
  "fileDeletedAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_support_messages_ticket_created"
  ON support_messages ("ticketId", "createdAt");

CREATE TABLE IF NOT EXISTS push_keys (
  id integer PRIMARY KEY,
  "publicKey" text NOT NULL,
  "privateKeyEncrypted" text NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh varchar(120) NOT NULL,
  auth varchar(60) NOT NULL,
  device varchar(80) NOT NULL,
  site varchar(200),
  "lastSentAt" timestamptz,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "IDX_push_subscriptions_user"
  ON push_subscriptions ("userId");

COMMIT;
