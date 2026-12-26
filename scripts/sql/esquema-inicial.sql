-- La base completa, vacía, para un servidor nuevo (al día con la SPEC-66).
--
-- SOLO en una base recién creada, con el usuario de la API y antes de arrancarla:
--   psql -v ON_ERROR_STOP=1 -h 127.0.0.1 -U turnetix -d turnetix -f scripts/sql/esquema-inicial.sql
--
-- En producción (`STAGE=prod`) la API no crea tablas. Una base que ya existe no usa
-- este archivo, sino los `specNN-….sql` que le falten. Al cambiar una entidad, se
-- vuelve a sacar: arrancar la API en dev contra una base vacía y
--   pg_dump --schema-only --no-owner --no-privileges <base>
SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;
COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';
CREATE TYPE public.appointment_import_formats_dateorder_enum AS ENUM (
    'DMY',
    'MDY',
    'YMD'
);
CREATE TYPE public.appointment_import_formats_nameorder_enum AS ENUM (
    'FIRST_NAME_FIRST',
    'LAST_NAME_FIRST'
);
CREATE TYPE public.appointments_origin_enum AS ENUM (
    'MANUAL',
    'IMPORT',
    'INTEGRATION'
);
CREATE TYPE public.appointments_status_enum AS ENUM (
    'SCHEDULED',
    'ARRIVED',
    'ATTENDED',
    'CANCELLED'
);
CREATE TYPE public.business_media_kind_enum AS ENUM (
    'image',
    'video'
);
CREATE TYPE public.integration_deliveries_status_enum AS ENUM (
    'PENDING',
    'DELIVERED',
    'FAILED'
);
CREATE TYPE public.organizations_kind_enum AS ENUM (
    'PRIVATE',
    'PUBLIC'
);
CREATE TYPE public.organizations_period_enum AS ENUM (
    'MONTHLY',
    'QUARTERLY',
    'SEMIANNUAL',
    'ANNUAL'
);
CREATE TYPE public.payments_concept_enum AS ENUM (
    'SUBSCRIPTION',
    'OTHER'
);
CREATE TYPE public.professional_pins_format_enum AS ENUM (
    'v1',
    'v2'
);
CREATE TYPE public.professionals_shift_enum AS ENUM (
    'MORNING',
    'AFTERNOON',
    'FULL_DAY'
);
CREATE TYPE public.services_queuemode_enum AS ENUM (
    'SHARED',
    'BY_PROFESSIONAL'
);
CREATE TYPE public.support_tickets_status_enum AS ENUM (
    'OPEN',
    'CLOSED'
);
CREATE TYPE public.support_tickets_topic_enum AS ENUM (
    'SCREEN',
    'VOICE',
    'APPOINTMENTS',
    'CALLS',
    'ACCESS',
    'OTHER'
);
CREATE TYPE public.tickets_status_enum AS ENUM (
    'WAITING',
    'CALLED',
    'IN_SERVICE',
    'ATTENDED',
    'ABSENT',
    'CANCELLED'
);
CREATE TYPE public.users_role_enum AS ENUM (
    'SUPER_ADMIN',
    'OWNER',
    'ADMIN',
    'ADMISSIONS',
    'PORTER'
);
CREATE FUNCTION public.digiturno_appointment_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM integrations WHERE "businessId" = NEW."businessId" AND "isActive") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM NEW.status
     AND OLD."startsAt" IS NOT DISTINCT FROM NEW."startsAt"
     AND OLD."professionalId" IS NOT DISTINCT FROM NEW."professionalId"
     AND OLD."serviceId" IS NOT DISTINCT FROM NEW."serviceId"
     AND OLD."externalId" IS NOT DISTINCT FROM NEW."externalId" THEN
    RETURN NEW;
  END IF;
  INSERT INTO integration_changes ("businessId", source, op, before, after)
  VALUES (
    NEW."businessId", 'appointments', TG_OP,
    CASE WHEN TG_OP = 'UPDATE'
      THEN to_jsonb(OLD) - 'patientName' - 'patientDocument' - 'documentType'
        - 'patientFirstName' - 'patientKey' END,
    to_jsonb(NEW) - 'patientName' - 'patientDocument' - 'documentType'
      - 'patientFirstName' - 'patientKey'
  );
  RETURN NEW;
END $$;
CREATE FUNCTION public.digiturno_ticket_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM integrations WHERE "businessId" = NEW."businessId" AND "isActive") THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.status IS NOT DISTINCT FROM NEW.status
     AND OLD."timesCalled" IS NOT DISTINCT FROM NEW."timesCalled" THEN
    RETURN NEW;
  END IF;
  INSERT INTO integration_changes ("businessId", source, op, before, after)
  VALUES (
    NEW."businessId", 'tickets', TG_OP,
    CASE WHEN TG_OP = 'UPDATE'
      THEN to_jsonb(OLD) - 'patientName' - 'patientFirstName' END,
    to_jsonb(NEW) - 'patientName' - 'patientFirstName'
  );
  RETURN NEW;
END $$;
SET default_tablespace = '';
SET default_table_access_method = heap;
CREATE TABLE public.appointment_import_formats (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    columns jsonb NOT NULL,
    "dateOrder" public.appointment_import_formats_dateorder_enum NOT NULL,
    "nameOrder" public.appointment_import_formats_nameorder_enum NOT NULL,
    "createdBy" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.appointment_imports (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "fileName" text NOT NULL,
    "formatName" text,
    "uploadedBy" uuid,
    date text,
    "rowsRead" integer DEFAULT 0 NOT NULL,
    created integer DEFAULT 0 NOT NULL,
    updated integer DEFAULT 0 NOT NULL,
    skipped integer DEFAULT 0 NOT NULL,
    errors jsonb,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.appointments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "patientDocument" text,
    "documentType" text,
    "patientName" text NOT NULL,
    "patientFirstName" text,
    "patientKey" text,
    "professionalId" uuid NOT NULL,
    "serviceId" uuid NOT NULL,
    "startsAt" timestamp with time zone NOT NULL,
    date text NOT NULL,
    status public.appointments_status_enum DEFAULT 'SCHEDULED'::public.appointments_status_enum NOT NULL,
    origin public.appointments_origin_enum DEFAULT 'MANUAL'::public.appointments_origin_enum NOT NULL,
    "externalId" text,
    procedure text,
    cups text,
    "createdBy" uuid,
    "originalStartsAt" timestamp with time zone,
    "rescheduleCount" integer DEFAULT 0 NOT NULL,
    "rescheduledAt" timestamp with time zone,
    "rescheduledBy" uuid,
    "rescheduleReason" text,
    "cancelledAt" timestamp with time zone,
    "cancelledBy" uuid,
    "cancelReason" text,
    "reportProfessionalId" uuid,
    "previousProfessionalId" uuid,
    "reassignedAt" timestamp with time zone,
    "reassignedBy" uuid,
    "reassignReason" text,
    "importId" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.billing_settings (
    id integer NOT NULL,
    "quarterlyDiscount" integer DEFAULT 3 NOT NULL,
    "semiannualDiscount" integer DEFAULT 6 NOT NULL,
    "annualDiscount" integer DEFAULT 10 NOT NULL,
    "privateGraceDays" integer DEFAULT 15 NOT NULL,
    "publicGraceDays" integer DEFAULT 60 NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.business_logos (
    "businessId" uuid NOT NULL,
    "publicId" text NOT NULL,
    url text NOT NULL,
    format character varying(10) NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    bytes integer NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.business_media (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    kind public.business_media_kind_enum NOT NULL,
    "publicId" text NOT NULL,
    url text NOT NULL,
    "posterUrl" text,
    format character varying(10) NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    bytes integer NOT NULL,
    duration real,
    name character varying(120) NOT NULL,
    "createdBy" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.business_settings (
    "businessId" uuid NOT NULL,
    "soundEnabled" boolean NOT NULL,
    volume double precision NOT NULL,
    "footerMessage" text NOT NULL,
    "appointmentMinutes" integer NOT NULL,
    "morningStart" text NOT NULL,
    "morningEnd" text NOT NULL,
    "afternoonStart" text NOT NULL,
    "afternoonEnd" text NOT NULL,
    "morningCutoff" text NOT NULL,
    "afternoonCutoff" text NOT NULL,
    "closeGraceMinutes" integer NOT NULL,
    "closeRulesUpdatedBy" uuid,
    "closeRulesUpdatedAt" timestamp with time zone,
    "sectionNames" jsonb DEFAULT '{}'::jsonb NOT NULL,
    "boardColumns" jsonb,
    abbreviations jsonb DEFAULT '[]'::jsonb NOT NULL,
    background text DEFAULT ''::text NOT NULL,
    voice jsonb,
    version integer DEFAULT 1 NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.businesses (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name text NOT NULL,
    code text NOT NULL,
    "timeZone" text DEFAULT 'America/Bogota'::text NOT NULL,
    city text,
    department text,
    "organizationId" uuid,
    "extraScreens" integer DEFAULT 0 NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.desk_functions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.integration_changes (
    id bigint NOT NULL,
    "businessId" uuid NOT NULL,
    source text NOT NULL,
    op text NOT NULL,
    before jsonb,
    after jsonb NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE SEQUENCE public.integration_changes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.integration_changes_id_seq OWNED BY public.integration_changes.id;
CREATE TABLE public.integration_connectors (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "integrationId" uuid NOT NULL,
    "isActive" boolean DEFAULT false NOT NULL,
    adapter text DEFAULT 'generic'::text NOT NULL,
    saludplus jsonb,
    "professionalLinks" jsonb DEFAULT '{}'::jsonb NOT NULL,
    auth jsonb,
    "secretsEncrypted" text NOT NULL,
    request jsonb,
    mapping jsonb,
    schedule jsonb NOT NULL,
    "lastRunAt" timestamp with time zone,
    "lastSuccessAt" timestamp with time zone,
    "lastStatus" text,
    "lastError" text,
    "lastSummary" jsonb,
    "consecutiveFailures" integer DEFAULT 0 NOT NULL,
    "createdBy" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.integration_deliveries (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "integrationId" uuid NOT NULL,
    "eventId" text NOT NULL,
    "eventType" text NOT NULL,
    status public.integration_deliveries_status_enum DEFAULT 'PENDING'::public.integration_deliveries_status_enum NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    "nextAttemptAt" timestamp with time zone,
    "lastStatusCode" integer,
    "lastError" text,
    "lastMs" integer,
    "deliveredAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.integration_events (
    id text NOT NULL,
    "businessId" uuid NOT NULL,
    type text NOT NULL,
    data jsonb NOT NULL,
    "occurredAt" timestamp with time zone NOT NULL
);
CREATE TABLE public.integration_requests (
    "integrationId" uuid NOT NULL,
    key text NOT NULL,
    fingerprint text NOT NULL,
    "statusCode" integer NOT NULL,
    response jsonb NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.integrations (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    "keyPrefix" text NOT NULL,
    "keyHash" text NOT NULL,
    "inboundSecretEncrypted" text NOT NULL,
    "webhookUrl" text,
    "webhookSecretEncrypted" text,
    events text[] DEFAULT '{*}'::text[] NOT NULL,
    "webhookFailures" integer DEFAULT 0 NOT NULL,
    "webhookDisabled" boolean DEFAULT false NOT NULL,
    "lastUsedAt" timestamp with time zone,
    "createdBy" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.office_aliases (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "externalKey" text NOT NULL,
    "officeId" uuid NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.office_functions (
    "officeId" uuid NOT NULL,
    "functionId" uuid NOT NULL
);
CREATE TABLE public.offices (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "serviceId" uuid,
    "isActive" boolean DEFAULT true NOT NULL,
    "roomId" uuid,
    "assignedUserId" uuid,
    number integer,
    "screenName" text,
    "externalKey" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.organizations (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name text NOT NULL,
    "mainSiteId" uuid,
    "taxId" text,
    kind public.organizations_kind_enum DEFAULT 'PRIVATE'::public.organizations_kind_enum NOT NULL,
    "contactName" text,
    "contactPhone" text,
    "contactEmail" text,
    "planId" uuid,
    period public.organizations_period_enum DEFAULT 'MONTHLY'::public.organizations_period_enum NOT NULL,
    "agreedMonthlyPrice" integer,
    "contractNumber" text,
    "startsOn" date,
    "expiresOn" date,
    "trialEndsOn" date,
    notes text,
    "suspendedAt" timestamp with time zone,
    "suspendedSiteIds" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    "lastExpiryNotice" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.payments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "organizationId" uuid NOT NULL,
    concept public.payments_concept_enum DEFAULT 'SUBSCRIPTION'::public.payments_concept_enum NOT NULL,
    amount integer NOT NULL,
    months integer DEFAULT 0 NOT NULL,
    "paidOn" date NOT NULL,
    "coversFrom" date,
    "coversTo" date,
    method text,
    reference text,
    note text,
    "recordedById" uuid,
    "voidedAt" timestamp with time zone,
    "voidReason" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.plans (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    integration boolean DEFAULT false NOT NULL,
    "monthlyPrice" integer NOT NULL,
    "extraScreenPrice" integer NOT NULL,
    "includedScreens" integer NOT NULL,
    "extraSitePrice" integer NOT NULL,
    "siteIncludedScreens" integer DEFAULT 2 NOT NULL,
    "minimumMonthlyPrice" integer DEFAULT 0 NOT NULL,
    features text[] DEFAULT '{}'::text[] NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.professional_pins (
    "professionalId" uuid NOT NULL,
    "businessId" uuid NOT NULL,
    fingerprint text NOT NULL,
    encrypted text NOT NULL,
    format public.professional_pins_format_enum DEFAULT 'v1'::public.professional_pins_format_enum NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.professional_programs (
    "professionalId" uuid NOT NULL,
    "programId" uuid NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.professional_sessions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "professionalId" uuid NOT NULL,
    "tokenHash" text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "revokedAt" timestamp with time zone,
    "lastActivityAt" timestamp with time zone NOT NULL
);
CREATE TABLE public.professional_specialties (
    "professionalId" uuid NOT NULL,
    "specialtyId" uuid NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.professionals (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "serviceId" uuid NOT NULL,
    shift public.professionals_shift_enum DEFAULT 'FULL_DAY'::public.professionals_shift_enum NOT NULL,
    "fixedShift" boolean DEFAULT false NOT NULL,
    "officeId" uuid,
    "fixedOffice" boolean DEFAULT false NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "userId" uuid,
    "externalKey" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.programs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "serviceId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.push_keys (
    id integer NOT NULL,
    "publicKey" text NOT NULL,
    "privateKeyEncrypted" text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "userId" uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh character varying(120) NOT NULL,
    auth character varying(60) NOT NULL,
    device character varying(80) NOT NULL,
    site character varying(200),
    "lastSentAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.revoked_sessions (
    "sessionId" uuid NOT NULL,
    "userId" uuid,
    "expiresAt" timestamp with time zone NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.rooms (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    floor integer NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "createdBy" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.screen_devices (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "screenId" uuid NOT NULL,
    "businessId" uuid NOT NULL,
    name text NOT NULL,
    "tokenHash" text NOT NULL,
    voice boolean DEFAULT true NOT NULL,
    "linkedAt" timestamp with time zone NOT NULL,
    "lastConnectionAt" timestamp with time zone,
    "appVersion" text,
    agent text,
    ip text,
    "linkedBy" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.screen_pairings (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "codeHash" text,
    "secretHash" text NOT NULL,
    "deviceId" text,
    agent text,
    ip text,
    "expiresAt" timestamp with time zone NOT NULL,
    "screenId" uuid,
    "screenDeviceId" uuid,
    "tokenEncrypted" text,
    "linkedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.screen_rooms (
    "screenId" uuid NOT NULL,
    "roomId" uuid NOT NULL
);
CREATE TABLE public.screens (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    floor integer NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "pinHash" text,
    "pinEncrypted" text,
    presentation jsonb,
    layout jsonb,
    media jsonb,
    "createdBy" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.security_events (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid,
    "occurredAt" timestamp with time zone DEFAULT now() NOT NULL,
    type text NOT NULL,
    success boolean NOT NULL,
    "userId" uuid,
    "userName" text,
    identifier text,
    ip text,
    detail jsonb
);
CREATE TABLE public.services (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "queueMode" public.services_queuemode_enum DEFAULT 'BY_PROFESSIONAL'::public.services_queuemode_enum NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "isAdmissions" boolean DEFAULT false NOT NULL,
    "externalKey" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.specialties (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "serviceId" uuid NOT NULL,
    name text NOT NULL,
    "nameKey" text NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.support_hours (
    id integer NOT NULL,
    week jsonb NOT NULL,
    "closedOnHolidays" boolean NOT NULL,
    "specialDays" jsonb NOT NULL,
    "ringOffHours" boolean NOT NULL,
    "acceptsOffHours" boolean DEFAULT false NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.support_messages (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "ticketId" uuid NOT NULL,
    "fromSupport" boolean NOT NULL,
    "isAutomatic" boolean DEFAULT false NOT NULL,
    "authorName" character varying(160) NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    "fileName" character varying(120),
    "fileKind" character varying(10),
    "fileType" character varying(100),
    "fileBytes" integer,
    "storedAs" character varying(40),
    "fileDeletedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.support_tickets (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    number integer NOT NULL,
    "businessId" uuid NOT NULL,
    "userId" uuid,
    "professionalId" uuid,
    "requesterName" character varying(160) NOT NULL,
    "requesterRole" character varying(12) NOT NULL,
    topic public.support_tickets_topic_enum NOT NULL,
    status public.support_tickets_status_enum DEFAULT 'OPEN'::public.support_tickets_status_enum NOT NULL,
    "isPriority" boolean DEFAULT false NOT NULL,
    "unreadBySupport" integer DEFAULT 0 NOT NULL,
    "unreadByRequester" integer DEFAULT 0 NOT NULL,
    "lastText" character varying(160) DEFAULT ''::character varying NOT NULL,
    "lastFromSupport" boolean DEFAULT false NOT NULL,
    "lastMessageAt" timestamp with time zone NOT NULL,
    "closedAt" timestamp with time zone,
    "closedBy" uuid,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE SEQUENCE public.support_tickets_number_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.support_tickets_number_seq OWNED BY public.support_tickets.number;
CREATE TABLE public.temporary_office_assignments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "professionalId" uuid NOT NULL,
    "officeId" uuid NOT NULL,
    "startDate" text NOT NULL,
    "endDate" text NOT NULL,
    reason text,
    "createdBy" uuid NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "cancelledAt" timestamp with time zone,
    "cancelledBy" uuid
);
CREATE TABLE public.tickets (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid NOT NULL,
    "serviceId" uuid NOT NULL,
    status public.tickets_status_enum DEFAULT 'WAITING'::public.tickets_status_enum NOT NULL,
    date character varying(10) NOT NULL,
    "arrivedAt" timestamp with time zone NOT NULL,
    "queueKey" timestamp with time zone,
    "appointmentId" uuid,
    "professionalId" uuid,
    "appointmentAt" timestamp with time zone,
    "patientName" text,
    "roomId" uuid,
    "deskId" uuid,
    "patientFirstName" text,
    "registeredBy" uuid,
    "referredFromId" uuid,
    "officeId" uuid,
    "calledBy" uuid,
    "calledAt" timestamp with time zone,
    "firstCalledAt" timestamp with time zone,
    "servedAt" timestamp with time zone,
    "timesCalled" integer DEFAULT 0 NOT NULL,
    "closedBy" text,
    "closedAt" timestamp with time zone,
    "autoClosed" boolean DEFAULT false NOT NULL,
    "recallOrigin" character varying(20),
    "previousClosedAt" timestamp with time zone,
    "previousClosedBy" text,
    "recalledAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.user_admission_rooms (
    "userId" uuid NOT NULL,
    "roomId" uuid NOT NULL
);
CREATE TABLE public.user_referral_offices (
    "userId" uuid NOT NULL,
    "officeId" uuid NOT NULL
);
CREATE TABLE public.user_sites (
    "userId" uuid NOT NULL,
    "businessId" uuid NOT NULL
);
CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    "businessId" uuid,
    "organizationId" uuid,
    "fullName" text NOT NULL,
    username text NOT NULL,
    password text NOT NULL,
    role public.users_role_enum DEFAULT 'ADMISSIONS'::public.users_role_enum NOT NULL,
    area text,
    "roomId" uuid,
    "isActive" boolean DEFAULT true NOT NULL,
    sections text[],
    "credentialsVersion" integer DEFAULT 0 NOT NULL,
    "lastLoginAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.integration_changes ALTER COLUMN id SET DEFAULT nextval('public.integration_changes_id_seq'::regclass);
ALTER TABLE ONLY public.support_tickets ALTER COLUMN number SET DEFAULT nextval('public.support_tickets_number_seq'::regclass);
ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT "PK_0368a2d7c215f2d0458a54933f2" PRIMARY KEY (id);
ALTER TABLE ONLY public.integration_changes
    ADD CONSTRAINT "PK_094d11c746c9729cb5071356769" PRIMARY KEY (id);
ALTER TABLE ONLY public.integration_requests
    ADD CONSTRAINT "PK_0c58593736d4af67a5efe2b3a0d" PRIMARY KEY ("integrationId", key);
ALTER TABLE ONLY public.business_settings
    ADD CONSTRAINT "PK_0d63f34228aa37c0af0cb20bbc6" PRIMARY KEY ("businessId");
ALTER TABLE ONLY public.screens
    ADD CONSTRAINT "PK_15b65ed44367c5411efccdd7de1" PRIMARY KEY (id);
ALTER TABLE ONLY public.payments
    ADD CONSTRAINT "PK_197ab7af18c93fbb0c9b28b4a59" PRIMARY KEY (id);
ALTER TABLE ONLY public.offices
    ADD CONSTRAINT "PK_1ea41502c6dddcec44ad9fcbbb3" PRIMARY KEY (id);
ALTER TABLE ONLY public.support_messages
    ADD CONSTRAINT "PK_2aa37479e71ef29cbf4dba2b1a2" PRIMARY KEY (id);
ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT "PK_343bc942ae261cf7a1377f48fd0" PRIMARY KEY (id);
ALTER TABLE ONLY public.revoked_sessions
    ADD CONSTRAINT "PK_35afc356de67ba28c454eca7422" PRIMARY KEY ("sessionId");
ALTER TABLE ONLY public.plans
    ADD CONSTRAINT "PK_3720521a81c7c24fe9b7202ba61" PRIMARY KEY (id);
ALTER TABLE ONLY public.push_keys
    ADD CONSTRAINT "PK_37acc7cb35db3e8f9e80d81c110" PRIMARY KEY (id);
ALTER TABLE ONLY public.professional_pins
    ADD CONSTRAINT "PK_425387c729452a9e9c3b8ab13bd" PRIMARY KEY ("professionalId");
ALTER TABLE ONLY public.user_admission_rooms
    ADD CONSTRAINT "PK_43b7ee9a6c029556bce87ba4c88" PRIMARY KEY ("userId", "roomId");
ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT "PK_4a437a9a27e948726b8bb3e36ad" PRIMARY KEY (id);
ALTER TABLE ONLY public.billing_settings
    ADD CONSTRAINT "PK_50de306c9059fe5297a3483516a" PRIMARY KEY (id);
ALTER TABLE ONLY public.business_logos
    ADD CONSTRAINT "PK_59af5accd82aca18d5392c6441c" PRIMARY KEY ("businessId");
ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT "PK_6b031fcd0863e3f6b44230163f9" PRIMARY KEY (id);
ALTER TABLE ONLY public.integration_connectors
    ADD CONSTRAINT "PK_6bbdad874ed56e35aa6b222003f" PRIMARY KEY (id);
ALTER TABLE ONLY public.professional_programs
    ADD CONSTRAINT "PK_6d1aebf561d8c009bde4423eaa1" PRIMARY KEY ("professionalId", "programId");
ALTER TABLE ONLY public.security_events
    ADD CONSTRAINT "PK_6fc100d6700780737348df0d3ae" PRIMARY KEY (id);
ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT "PK_757fc8f00c34f66832668dc2e53" PRIMARY KEY (id);
ALTER TABLE ONLY public.appointment_imports
    ADD CONSTRAINT "PK_7a28520a997dbc6128b3befd9c8" PRIMARY KEY (id);
ALTER TABLE ONLY public.screen_devices
    ADD CONSTRAINT "PK_8d7e4b4d7a97821397ab0de693b" PRIMARY KEY (id);
ALTER TABLE ONLY public.support_tickets
    ADD CONSTRAINT "PK_942e8d8f5df86100471d2324643" PRIMARY KEY (id);
ALTER TABLE ONLY public.integrations
    ADD CONSTRAINT "PK_9adcdc6d6f3922535361ce641e8" PRIMARY KEY (id);
ALTER TABLE ONLY public.integration_events
    ADD CONSTRAINT "PK_a2d1c976c11f47866a9e4273192" PRIMARY KEY (id);
ALTER TABLE ONLY public.business_media
    ADD CONSTRAINT "PK_a3d6cb5565fa1a14076813282b5" PRIMARY KEY (id);
ALTER TABLE ONLY public.users
    ADD CONSTRAINT "PK_a3ffb1c0c8416b9fc6f907b7433" PRIMARY KEY (id);
ALTER TABLE ONLY public.professional_specialties
    ADD CONSTRAINT "PK_ac099e53cb7f5df84acac7bf543" PRIMARY KEY ("professionalId", "specialtyId");
ALTER TABLE ONLY public.temporary_office_assignments
    ADD CONSTRAINT "PK_b2166cb8c408477e1299c5ef7d3" PRIMARY KEY (id);
ALTER TABLE ONLY public.office_aliases
    ADD CONSTRAINT "PK_b3e27989b2e5f78842a5ae9f9b1" PRIMARY KEY (id);
ALTER TABLE ONLY public.screen_pairings
    ADD CONSTRAINT "PK_b8882078866fac96cee8bdb714a" PRIMARY KEY (id);
ALTER TABLE ONLY public.specialties
    ADD CONSTRAINT "PK_ba01cec5aa8ac48778a1d097e98" PRIMARY KEY (id);
ALTER TABLE ONLY public.services
    ADD CONSTRAINT "PK_ba2d347a3168a296416c6c5ccb2" PRIMARY KEY (id);
ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT "PK_bc1bf63498dd2368ce3dc8686e8" PRIMARY KEY (id);
ALTER TABLE ONLY public.desk_functions
    ADD CONSTRAINT "PK_c912cf714f799c426b454cac457" PRIMARY KEY (id);
ALTER TABLE ONLY public.support_hours
    ADD CONSTRAINT "PK_ccd10026a91abfefd61caaf7c5a" PRIMARY KEY (id);
ALTER TABLE ONLY public.programs
    ADD CONSTRAINT "PK_d43c664bcaafc0e8a06dfd34e05" PRIMARY KEY (id);
ALTER TABLE ONLY public.professionals
    ADD CONSTRAINT "PK_d7dc8473b49fcd938def2799387" PRIMARY KEY (id);
ALTER TABLE ONLY public.integration_deliveries
    ADD CONSTRAINT "PK_d8ccb7a6e471cdb4ec5a3972ed6" PRIMARY KEY (id);
ALTER TABLE ONLY public.user_sites
    ADD CONSTRAINT "PK_e392204a9768f1a16b91ad990f5" PRIMARY KEY ("userId", "businessId");
ALTER TABLE ONLY public.professional_sessions
    ADD CONSTRAINT "PK_efd6657088f6ab92a2659b35069" PRIMARY KEY (id);
ALTER TABLE ONLY public.appointment_import_formats
    ADD CONSTRAINT "PK_f316a1bd13a02630306477169c6" PRIMARY KEY (id);
ALTER TABLE ONLY public.user_referral_offices
    ADD CONSTRAINT "PK_f72a3538520064103394343c98c" PRIMARY KEY ("userId", "officeId");
ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT "UQ_0008bdfd174e533a3f98bf9af16" UNIQUE (endpoint);
ALTER TABLE ONLY public.support_tickets
    ADD CONSTRAINT "UQ_4dbd7a948ea8901cf5742dafc03" UNIQUE (number);
ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT "UQ_6c9b65a09431edc42068186ba0d" UNIQUE (code);
ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT "UQ_c80dc89bda210489339f429121d" UNIQUE ("taxId");
ALTER TABLE ONLY public.users
    ADD CONSTRAINT "UQ_fe0bb3f6520ee0469504521e710" UNIQUE (username);
ALTER TABLE ONLY public.office_functions
    ADD CONSTRAINT office_functions_pk PRIMARY KEY ("officeId", "functionId");
ALTER TABLE ONLY public.screen_rooms
    ADD CONSTRAINT screen_rooms_pk PRIMARY KEY ("screenId", "roomId");
CREATE INDEX "IDX_021b3ec52a8e6a3ea77e6e1ef0" ON public.professional_pins USING btree ("businessId");
CREATE INDEX "IDX_07b882cb685260bda38d328734" ON public.security_events USING btree ("businessId", "userId", "occurredAt");
CREATE INDEX "IDX_08dba0a61d9808976b56025129" ON public.screen_pairings USING btree ("expiresAt");
CREATE INDEX "IDX_094d11c746c9729cb507135676" ON public.integration_changes USING btree (id);
CREATE INDEX "IDX_1363bd1a63440056a287db55a6" ON public.businesses USING btree ("organizationId");
CREATE INDEX "IDX_267df3b1fdb328ae1cc29e59fe" ON public.business_media USING btree ("businessId", kind);
CREATE INDEX "IDX_2bcb6ae3f15982f91cee7d67fe" ON public.support_tickets USING btree ("businessId", "lastMessageAt");
CREATE INDEX "IDX_3066f494a3b1e97c6d4d784889" ON public.temporary_office_assignments USING btree ("businessId", "professionalId");
CREATE INDEX "IDX_37e9938efdf7b11c49e38e84bf" ON public.integration_deliveries USING btree (status, "nextAttemptAt");
CREATE INDEX "IDX_38a22b8210327925bf7351369f" ON public.appointments USING btree ("businessId", "patientDocument");
CREATE INDEX "IDX_3a1501437f54c73c5e212d3642" ON public.appointments USING btree ("businessId", date);
CREATE INDEX "IDX_3ca7ad6a05228bcf68c39d6610" ON public.professional_programs USING btree ("programId");
CREATE INDEX "IDX_41b6b4bcbf655e921a94291934" ON public.specialties USING btree ("serviceId");
CREATE INDEX "IDX_44e0c2bc82b6bd5e985a741ce6" ON public.professionals USING btree ("serviceId");
CREATE INDEX "IDX_4cc061875e9eecc311a94b3e43" ON public.push_subscriptions USING btree ("userId");
CREATE INDEX "IDX_4d86e77b3e006d1a6e815e5e31" ON public.office_aliases USING btree ("officeId");
CREATE INDEX "IDX_4eb6fdf400e63b9b3145061529" ON public.tickets USING btree ("businessId", date, "professionalId", status);
CREATE UNIQUE INDEX "IDX_5034a63d6800bec92fca667344" ON public.screen_devices USING btree ("tokenHash");
CREATE INDEX "IDX_5175e6210f57cb6d4a7220c72f" ON public.temporary_office_assignments USING btree ("businessId", "startDate", "endDate");
CREATE INDEX "IDX_560f726cf27c2a25d1c82e2588" ON public.integration_requests USING btree ("createdAt");
CREATE INDEX "IDX_570f627275383b5fe5b15cd1a0" ON public.professional_sessions USING btree ("professionalId");
CREATE INDEX "IDX_5b9a4f49387561597d334e6988" ON public.integration_events USING btree ("occurredAt");
CREATE INDEX "IDX_5bcfe1966081cf3e813983f34a" ON public.screens USING btree ("businessId");
CREATE INDEX "IDX_60007d3888b5a5e0df3d8ef4f5" ON public.screen_pairings USING btree ("deviceId");
CREATE INDEX "IDX_69083d617e67473abb7915add9" ON public.professional_specialties USING btree ("specialtyId");
CREATE INDEX "IDX_6ea9200e64f7172a68dfdc0e25" ON public.support_messages USING btree ("ticketId", "createdAt");
CREATE INDEX "IDX_795204ccf2d1adeaa5354010d8" ON public.security_events USING btree ("businessId", type, "occurredAt");
CREATE INDEX "IDX_7a7fe9590380882d8c4929d2f5" ON public.tickets USING btree ("appointmentId");
CREATE INDEX "IDX_7e32d2be67be4352aac7d9dcbf" ON public.offices USING btree ("serviceId");
CREATE INDEX "IDX_80badf5d897ba830e84eecbf8e" ON public.tickets USING btree ("businessId", date, "roomId", status);
CREATE INDEX "IDX_866dff5905e56b7755ddf2a275" ON public.user_admission_rooms USING btree ("roomId");
CREATE INDEX "IDX_86c983ebfbdf089699f16b682d" ON public.support_tickets USING btree ("userId", "lastMessageAt");
CREATE INDEX "IDX_93075521c6e5fc19bb08315d74" ON public.tickets USING btree ("businessId", date, status);
CREATE INDEX "IDX_94abf05c93b24d12a19d0f01de" ON public.programs USING btree ("serviceId");
CREATE INDEX "IDX_96a9634d18c388a42d288858cc" ON public.support_tickets USING btree (status, "lastMessageAt");
CREATE INDEX "IDX_b210a0b7bf738ca94518f53ed4" ON public.appointment_imports USING btree ("businessId", "createdAt");
CREATE UNIQUE INDEX "IDX_b26afeb4fbde588b93d0f76afb" ON public.professional_sessions USING btree ("tokenHash");
CREATE INDEX "IDX_ba15b6b9200e836ffb579324f2" ON public.professionals USING btree ("officeId");
CREATE INDEX "IDX_bafc3f27995b19ed115eadcece" ON public.integration_events USING btree ("businessId", id);
CREATE INDEX "IDX_bf07e39d66b26a92c5951a8939" ON public.revoked_sessions USING btree ("expiresAt");
CREATE INDEX "IDX_c00b50ac4738ecd354cedf562f" ON public.integration_deliveries USING btree ("integrationId", "createdAt");
CREATE INDEX "IDX_c298a0bc2a796ac2c90e51adac" ON public.user_referral_offices USING btree ("officeId");
CREATE INDEX "IDX_c7887ac0522a02fd71d7cc3c34" ON public.payments USING btree ("organizationId", "paidOn");
CREATE INDEX "IDX_e0aa7515b41d8f41eb9923ad47" ON public.screen_devices USING btree ("screenId");
CREATE INDEX "IDX_f19c956deb8ddd9aa72e57dea5" ON public.security_events USING btree ("businessId", "occurredAt");
CREATE INDEX "IDX_f4605ec2429d8d165194becd92" ON public.appointments USING btree ("businessId", date, "professionalId");
CREATE INDEX "IDX_f77953c373efb8ab146d98e90c" ON public.appointments USING btree ("serviceId");
CREATE INDEX "IDX_fdd4b50e27e7ce296c7417040b" ON public.support_tickets USING btree ("professionalId", "lastMessageAt");
CREATE UNIQUE INDEX appointment_import_formats_name_unique ON public.appointment_import_formats USING btree ("businessId", "nameKey");
CREATE UNIQUE INDEX appointment_of_day ON public.appointments USING btree ("businessId", date, "patientDocument", "professionalId", "startsAt");
CREATE UNIQUE INDEX appointment_without_document ON public.appointments USING btree ("businessId", date, "professionalId", "startsAt", "patientKey") WHERE ("patientDocument" IS NULL);
CREATE UNIQUE INDEX appointments_business_external_id_unique ON public.appointments USING btree ("businessId", "externalId") WHERE ("externalId" IS NOT NULL);
CREATE UNIQUE INDEX appointments_manual_slot ON public.appointments USING btree ("businessId", date, "professionalId", "startsAt") WHERE ((origin = 'MANUAL'::public.appointments_origin_enum) AND (status <> 'CANCELLED'::public.appointments_status_enum));
CREATE UNIQUE INDEX desk_functions_business_name_unique ON public.desk_functions USING btree ("businessId", "nameKey");
CREATE UNIQUE INDEX integration_connectors_business_unique ON public.integration_connectors USING btree ("businessId");
CREATE UNIQUE INDEX integration_deliveries_unique ON public.integration_deliveries USING btree ("integrationId", "eventId");
CREATE UNIQUE INDEX integrations_business_name_unique ON public.integrations USING btree ("businessId", "nameKey");
CREATE UNIQUE INDEX integrations_key_hash_unique ON public.integrations USING btree ("keyHash");
CREATE UNIQUE INDEX office_aliases_business_key_unique ON public.office_aliases USING btree ("businessId", "externalKey");
CREATE INDEX office_functions_function_idx ON public.office_functions USING btree ("functionId");
CREATE UNIQUE INDEX offices_assigned_user_unique ON public.offices USING btree ("assignedUserId");
CREATE UNIQUE INDEX offices_business_external_key_unique ON public.offices USING btree ("businessId", "externalKey");
CREATE UNIQUE INDEX offices_business_name_unique ON public.offices USING btree ("businessId", "nameKey");
CREATE UNIQUE INDEX professional_pins_fingerprint_unique ON public.professional_pins USING btree (fingerprint);
CREATE UNIQUE INDEX professionals_business_external_key_unique ON public.professionals USING btree ("businessId", "externalKey");
CREATE UNIQUE INDEX professionals_business_name_unique ON public.professionals USING btree ("businessId", "nameKey");
CREATE UNIQUE INDEX professionals_user_unique ON public.professionals USING btree ("userId");
CREATE UNIQUE INDEX programs_service_name_unique ON public.programs USING btree ("businessId", "serviceId", "nameKey");
CREATE UNIQUE INDEX rooms_floor_name_unique ON public.rooms USING btree ("businessId", floor, "nameKey");
CREATE UNIQUE INDEX screen_pairings_code_unique ON public.screen_pairings USING btree ("codeHash") WHERE ("codeHash" IS NOT NULL);
CREATE UNIQUE INDEX screens_business_pin_unique ON public.screens USING btree ("businessId", "pinHash") WHERE ("pinHash" IS NOT NULL);
CREATE UNIQUE INDEX screens_floor_name_unique ON public.screens USING btree ("businessId", floor, "nameKey");
CREATE UNIQUE INDEX services_business_admissions_unique ON public.services USING btree ("businessId") WHERE "isAdmissions";
CREATE UNIQUE INDEX services_business_external_key_unique ON public.services USING btree ("businessId", "externalKey");
CREATE UNIQUE INDEX services_business_name_unique ON public.services USING btree ("businessId", "nameKey");
CREATE UNIQUE INDEX specialties_service_name_unique ON public.specialties USING btree ("businessId", "serviceId", "nameKey");
CREATE INDEX tickets_desk_idx ON public.tickets USING btree ("deskId");
CREATE UNIQUE INDEX tickets_referred_from_unique ON public.tickets USING btree ("referredFromId") WHERE (("referredFromId" IS NOT NULL) AND (status <> 'CANCELLED'::public.tickets_status_enum));
CREATE INDEX user_sites_business_idx ON public.user_sites USING btree ("businessId");
CREATE TRIGGER digiturno_appointment_change AFTER INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.digiturno_appointment_change();
CREATE TRIGGER digiturno_ticket_change AFTER INSERT OR UPDATE ON public.tickets FOR EACH ROW EXECUTE FUNCTION public.digiturno_ticket_change();
ALTER TABLE ONLY public.business_settings
    ADD CONSTRAINT "FK_0d63f34228aa37c0af0cb20bbc6" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT "FK_1363bd1a63440056a287db55a60" FOREIGN KEY ("organizationId") REFERENCES public.organizations(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.appointment_imports
    ADD CONSTRAINT "FK_19299bc38fbfcd3f76a6ed6159d" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.appointment_import_formats
    ADD CONSTRAINT "FK_1ecb065aba92e469106519e30ad" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.support_messages
    ADD CONSTRAINT "FK_219aab1e47674b144d2094cfa1f" FOREIGN KEY ("ticketId") REFERENCES public.support_tickets(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.office_aliases
    ADD CONSTRAINT "FK_2792798210dcd1c34b58693c12a" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT "FK_2b54a73934e106666c6c33b010e" FOREIGN KEY ("professionalId") REFERENCES public.professionals(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.users
    ADD CONSTRAINT "FK_33bc07e7cd5c7e8bb7ac570f1ed" FOREIGN KEY ("roomId") REFERENCES public.rooms(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.professional_pins
    ADD CONSTRAINT "FK_425387c729452a9e9c3b8ab13bd" FOREIGN KEY ("professionalId") REFERENCES public.professionals(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT "FK_4cc061875e9eecc311a94b3e431" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.office_aliases
    ADD CONSTRAINT "FK_4d86e77b3e006d1a6e815e5e313" FOREIGN KEY ("officeId") REFERENCES public.offices(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT "FK_4ee357cce7fc67e1ffe07bb65f9" FOREIGN KEY ("roomId") REFERENCES public.rooms(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT "FK_55390265c8255121d3f601e95a7" FOREIGN KEY ("importId") REFERENCES public.appointment_imports(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.professional_sessions
    ADD CONSTRAINT "FK_570f627275383b5fe5b15cd1a09" FOREIGN KEY ("professionalId") REFERENCES public.professionals(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.business_logos
    ADD CONSTRAINT "FK_59af5accd82aca18d5392c6441c" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.screens
    ADD CONSTRAINT "FK_5bcfe1966081cf3e813983f34ab" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.user_admission_rooms
    ADD CONSTRAINT "FK_69055e1ed2b428558b625587284" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.payments
    ADD CONSTRAINT "FK_6fd182b885ee75c7e0ba258062e" FOREIGN KEY ("recordedById") REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.user_referral_offices
    ADD CONSTRAINT "FK_709bbc349d3f19c673aa3d92978" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.temporary_office_assignments
    ADD CONSTRAINT "FK_70d315a3e67ff35b0616923d176" FOREIGN KEY ("professionalId") REFERENCES public.professionals(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.professional_programs
    ADD CONSTRAINT "FK_729cfc78054e634dacd50c974c4" FOREIGN KEY ("professionalId") REFERENCES public.professionals(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.users
    ADD CONSTRAINT "FK_78725ac7117e7526e028014606b" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT "FK_7a7fe9590380882d8c4929d2f58" FOREIGN KEY ("appointmentId") REFERENCES public.appointments(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.rooms
    ADD CONSTRAINT "FK_7dcf5693fde6bcb912c82b968bc" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.offices
    ADD CONSTRAINT "FK_7e32d2be67be4352aac7d9dcbfe" FOREIGN KEY ("serviceId") REFERENCES public.services(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.user_sites
    ADD CONSTRAINT "FK_832c931a178f7619cd565b4a665" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.user_admission_rooms
    ADD CONSTRAINT "FK_866dff5905e56b7755ddf2a275a" FOREIGN KEY ("roomId") REFERENCES public.rooms(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.support_tickets
    ADD CONSTRAINT "FK_8679e2ff150ff0e253189ca0253" FOREIGN KEY ("userId") REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.support_tickets
    ADD CONSTRAINT "FK_8ec2221ed39559e57e21c5e6151" FOREIGN KEY ("professionalId") REFERENCES public.professionals(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.offices
    ADD CONSTRAINT "FK_962d69a4e5eb60c34c6f5d3728d" FOREIGN KEY ("roomId") REFERENCES public.rooms(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT "FK_98b5c76732833827055b1f147d3" FOREIGN KEY ("planId") REFERENCES public.plans(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.integration_connectors
    ADD CONSTRAINT "FK_9cfa33c3930aa5ae95daf9550fe" FOREIGN KEY ("integrationId") REFERENCES public.integrations(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.business_media
    ADD CONSTRAINT "FK_a761cef06f5edcf4e3d8167ca12" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.professional_specialties
    ADD CONSTRAINT "FK_b6f20dc5e3ff3ad46ff4c79c715" FOREIGN KEY ("professionalId") REFERENCES public.professionals(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.professionals
    ADD CONSTRAINT "FK_ba15b6b9200e836ffb579324f2a" FOREIGN KEY ("officeId") REFERENCES public.offices(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT "FK_c2651135cc4920144bef33b7d68" FOREIGN KEY ("serviceId") REFERENCES public.services(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.user_referral_offices
    ADD CONSTRAINT "FK_c298a0bc2a796ac2c90e51adacf" FOREIGN KEY ("officeId") REFERENCES public.offices(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT "FK_c471d4354bbf48675a4b9914206" FOREIGN KEY ("officeId") REFERENCES public.offices(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.temporary_office_assignments
    ADD CONSTRAINT "FK_c5a71e9b80fee91f7967cbb0507" FOREIGN KEY ("officeId") REFERENCES public.offices(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.temporary_office_assignments
    ADD CONSTRAINT "FK_ccd612872a7cd93e7a35167b878" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.user_sites
    ADD CONSTRAINT "FK_ddef99eb4b2e252445a8a0f0178" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.screen_devices
    ADD CONSTRAINT "FK_e0aa7515b41d8f41eb9923ad47b" FOREIGN KEY ("screenId") REFERENCES public.screens(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT "FK_e45c17bd792a013841271887dd1" FOREIGN KEY ("referredFromId") REFERENCES public.tickets(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.payments
    ADD CONSTRAINT "FK_eca6657201343626d980b33925a" FOREIGN KEY ("organizationId") REFERENCES public.organizations(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.users
    ADD CONSTRAINT "FK_f3d6aea8fcca58182b2e80ce979" FOREIGN KEY ("organizationId") REFERENCES public.organizations(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.support_tickets
    ADD CONSTRAINT "FK_f8c8e3059248a020bdbde349bf9" FOREIGN KEY ("businessId") REFERENCES public.businesses(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_professional_fk FOREIGN KEY ("professionalId") REFERENCES public.professionals(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_service_fk FOREIGN KEY ("serviceId") REFERENCES public.services(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.office_functions
    ADD CONSTRAINT office_functions_function_fk FOREIGN KEY ("functionId") REFERENCES public.desk_functions(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.office_functions
    ADD CONSTRAINT office_functions_office_fk FOREIGN KEY ("officeId") REFERENCES public.offices(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.offices
    ADD CONSTRAINT offices_assigned_user_fk FOREIGN KEY ("assignedUserId") REFERENCES public.users(id) ON DELETE SET NULL;
ALTER TABLE ONLY public.professional_programs
    ADD CONSTRAINT professional_programs_program_fk FOREIGN KEY ("programId") REFERENCES public.programs(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.professional_specialties
    ADD CONSTRAINT professional_specialties_specialty_fk FOREIGN KEY ("specialtyId") REFERENCES public.specialties(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.professionals
    ADD CONSTRAINT professionals_service_fk FOREIGN KEY ("serviceId") REFERENCES public.services(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.programs
    ADD CONSTRAINT programs_service_fk FOREIGN KEY ("serviceId") REFERENCES public.services(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.screen_rooms
    ADD CONSTRAINT screen_rooms_room_fk FOREIGN KEY ("roomId") REFERENCES public.rooms(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.screen_rooms
    ADD CONSTRAINT screen_rooms_screen_fk FOREIGN KEY ("screenId") REFERENCES public.screens(id) ON DELETE CASCADE;
ALTER TABLE ONLY public.specialties
    ADD CONSTRAINT specialties_service_fk FOREIGN KEY ("serviceId") REFERENCES public.services(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public.tickets
    ADD CONSTRAINT tickets_desk_fk FOREIGN KEY ("deskId") REFERENCES public.offices(id) ON DELETE SET NULL;
