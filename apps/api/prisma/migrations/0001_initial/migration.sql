
SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

CREATE TYPE public."AbsenceKind" AS ENUM (
    'VACATION',
    'SICK',
    'TRUANCY',
    'OTHER',
    'DAY_OFF'
);

CREATE TYPE public."AcceptanceActKind" AS ENUM (
    'INTAKE',
    'ADDENDUM',
    'HANDBACK'
);

CREATE TYPE public."AcceptanceActPolicy" AS ENUM (
    'OFF',
    'ABOVE_AMOUNT',
    'ALWAYS'
);

CREATE TYPE public."AdjustmentType" AS ENUM (
    'BONUS',
    'ADVANCE',
    'PENALTY',
    'OUTSOURCE'
);

CREATE TYPE public."BookingSource" AS ENUM (
    'ADMIN',
    'SITE',
    'TELEGRAM',
    'ONLINE'
);

CREATE TYPE public."BookingStatus" AS ENUM (
    'REQUEST',
    'CONFIRMED',
    'ARRIVED',
    'NO_SHOW',
    'CANCELLED'
);

CREATE TYPE public."ClientType" AS ENUM (
    'INDIVIDUAL',
    'COMPANY'
);

CREATE TYPE public."GatePassStatus" AS ENUM (
    'ISSUED',
    'ARRIVED',
    'CANCELLED'
);

CREATE TYPE public."IncludedWashStage" AS ENUM (
    'INTAKE',
    'HANDBACK'
);

CREATE TYPE public."InspectionSection" AS ENUM (
    'BODY',
    'INTERIOR'
);

CREATE TYPE public."InvoiceStatus" AS ENUM (
    'DRAFT',
    'SENT',
    'PAID',
    'CANCELLED'
);

CREATE TYPE public."LoyaltyEntryKind" AS ENUM (
    'EARN',
    'REVERSE',
    'REDEEM',
    'CREDIT',
    'DEBIT'
);

CREATE TYPE public."LoyaltyMode" AS ENUM (
    'BONUS',
    'DISCOUNT'
);

CREATE TYPE public."MasterStudioCutKind" AS ENUM (
    'PCT',
    'FIXED',
    'MASTER_FIXED'
);

CREATE TYPE public."OnlineBookingMode" AS ENUM (
    'OFF',
    'INSTANT',
    'REQUEST'
);

CREATE TYPE public."OrderExpenseKind" AS ENUM (
    'PAY',
    'FILM',
    'OTHER'
);

CREATE TYPE public."OrderStatus" AS ENUM (
    'NEW',
    'IN_PROGRESS',
    'READY',
    'DELIVERED'
);

CREATE TYPE public."PaymentMethod" AS ENUM (
    'CASH',
    'CARD',
    'TRANSFER',
    'SBP_QR'
);

CREATE TYPE public."PayoutCadence" AS ENUM (
    'WEEKLY',
    'BIWEEKLY',
    'MONTHLY'
);

CREATE TYPE public."PayoutStatus" AS ENUM (
    'OPEN',
    'PAID'
);

CREATE TYPE public."PayrollComponent" AS ENUM (
    'COMMISSION_PCT',
    'SERVICE_RATE',
    'SALARY',
    'BONUS',
    'ADVANCE',
    'PENALTY',
    'OUTSOURCE'
);

CREATE TYPE public."PostKind" AS ENUM (
    'WASH',
    'DETAILING'
);

CREATE TYPE public."Role" AS ENUM (
    'OWNER',
    'ADMIN',
    'MASTER'
);

CREATE TYPE public."SalaryUnit" AS ENUM (
    'PER_PERIOD',
    'PER_SHIFT'
);

CREATE TYPE public."SettlementType" AS ENUM (
    'IMMEDIATE',
    'COMPANY_ACCOUNT'
);

CREATE TYPE public."ShelfState" AS ENUM (
    'ENOUGH',
    'LOW',
    'OUT'
);

CREATE TYPE public."SplitRule" AS ENUM (
    'EQUAL',
    'MAIN_HELPER',
    'MANUAL'
);

CREATE TYPE public."StockMode" AS ENUM (
    'SHELF',
    'ACCOUNTING'
);

CREATE TYPE public."StockMoveType" AS ENUM (
    'IN',
    'WRITE_OFF',
    'ADJUST',
    'INTAKE_CORRECTION'
);

CREATE TYPE public."TaxRegime" AS ENUM (
    'PSN_WITH_USN',
    'USN_INCOME',
    'USN_INCOME_EXPENSE',
    'OSN'
);

CREATE TYPE public."VehicleClass" AS ENUM (
    'PASSENGER',
    'CROSSOVER',
    'SUV',
    'PICKUP',
    'VAN'
);

CREATE TYPE public."Weekday" AS ENUM (
    'MON',
    'TUE',
    'WED',
    'THU',
    'FRI',
    'SAT',
    'SUN'
);

CREATE FUNCTION public.acceptance_act_child_freeze() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  parent_id        TEXT;
  parent_finalized TIMESTAMP(3);
  parent_found     BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN parent_id := OLD.act_id; ELSE parent_id := NEW.act_id; END IF;

  SELECT finalized_at, TRUE INTO parent_finalized, parent_found
  FROM acceptance_acts WHERE id = parent_id;

  -- Parent already gone: the cascade from deleting a DRAFT act, which is legal. A finalized act
  -- cannot be deleted at all, so no finalized child reaches this branch.
  IF parent_found IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF parent_finalized IS NOT NULL THEN
    RAISE EXCEPTION 'acceptance act %: finalized, its % rows are immutable', parent_id, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

CREATE FUNCTION public.acceptance_act_freeze() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.finalized_at IS NOT NULL THEN
      RAISE EXCEPTION 'acceptance act %: finalized acts cannot be deleted', OLD.id
        USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.finalized_at IS NOT NULL AND (
       NEW.org_id            IS DISTINCT FROM OLD.org_id
    OR NEW.order_id          IS DISTINCT FROM OLD.order_id
    OR NEW.branch_id         IS DISTINCT FROM OLD.branch_id
    OR NEW.vehicle_id        IS DISTINCT FROM OLD.vehicle_id
    OR NEW.kind              IS DISTINCT FROM OLD.kind
    OR NEW.version           IS DISTINCT FROM OLD.version
    OR NEW.sections          IS DISTINCT FROM OLD.sections
    OR NEW.content_hash      IS DISTINCT FROM OLD.content_hash
    OR NEW.items_fingerprint IS DISTINCT FROM OLD.items_fingerprint
    OR NEW.finalized_at      IS DISTINCT FROM OLD.finalized_at
    OR NEW.share_token       IS DISTINCT FROM OLD.share_token
    OR NEW.created_by        IS DISTINCT FROM OLD.created_by
    OR NEW.created_at        IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'acceptance act %: content is immutable once finalized', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- A signature happens once. Re-signing, or quietly moving the timestamp, would destroy the only
  -- thing the document proves.
  IF OLD.signed_at IS NOT NULL AND NEW.signed_at IS DISTINCT FROM OLD.signed_at THEN
    RAISE EXCEPTION 'acceptance act %: already signed at %', OLD.id, OLD.signed_at
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.refused_at IS NOT NULL AND NEW.refused_at IS DISTINCT FROM OLD.refused_at THEN
    RAISE EXCEPTION 'acceptance act %: refusal already recorded at %', OLD.id, OLD.refused_at
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- A refusal is not withdrawable. If the client later signs, that is a new act, not an edit.
  IF OLD.client_refused AND NOT NEW.client_refused THEN
    RAISE EXCEPTION 'acceptance act %: a recorded refusal cannot be withdrawn', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- Signed and refused are mutually exclusive readings of the same document.
  IF NEW.signed_at IS NOT NULL AND NEW.client_refused THEN
    RAISE EXCEPTION 'acceptance act %: cannot be both signed and refused', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  -- `signature_media_id` may be set once, and may be NULLed later (its FK is ON DELETE SET NULL and
  -- retention prunes the photo). What it may never do is point at a DIFFERENT photo: that would swap
  -- the evidence under a signature that already stands.
  IF OLD.signature_media_id IS NOT NULL
     AND NEW.signature_media_id IS NOT NULL
     AND NEW.signature_media_id <> OLD.signature_media_id THEN
    RAISE EXCEPTION 'acceptance act %: the signature evidence cannot be replaced', OLD.id
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION public.default_branch_keeps_agreement() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
DECLARE
  n      BIGINT;
  sample TEXT;
BEGIN
  IF NEW.is_default IS NOT DISTINCT FROM OLD.is_default THEN
    RETURN NULL;
  END IF;
  EXECUTE format(
    'SELECT count(*), min(r.id) FROM bookings r JOIN posts q ON q.id = r.post_id '
    'WHERE q.org_id = $1 AND q.branch_id IS NULL AND (%s)', TG_ARGV[2]
  ) INTO n, sample USING NEW.org_id;
  IF n > 0 THEN
    RAISE EXCEPTION '%: правка branches.is_default у строки % разорвала бы правило «%» — строк bookings: % (например, id=%)',
        TG_ARGV[0], NEW.id, TG_ARGV[1], n, sample
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END;
$_$;

CREATE FUNCTION public.included_wash_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'included_washes: completed work is immutable' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION public.loyalty_entry_check() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE source loyalty_entries%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'loyalty_entries: journal is append-only' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.grant_id IS NOT NULL THEN
    SELECT * INTO STRICT source FROM loyalty_entries WHERE id = NEW.grant_id;
    IF source.grant_id IS NOT NULL
      OR (NEW.kind IN ('EARN','REVERSE') AND source.order_id IS DISTINCT FROM NEW.order_id)
      OR (NEW.kind = 'REDEEM' AND source.order_id = NEW.order_id) THEN
      RAISE EXCEPTION 'loyalty_entries: invalid source grant' USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.order_item_master_same_org() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  order_org TEXT;
  user_org  TEXT;
BEGIN
  IF NEW.master_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT org_id INTO order_org FROM orders WHERE id = NEW.order_id;
  SELECT org_id INTO user_org FROM users WHERE id = NEW.master_id;
  IF order_org IS NOT NULL AND user_org IS NOT NULL AND user_org <> order_org THEN
    RAISE EXCEPTION 'order_items.master_id: ссылка % ведёт в другую организацию (%), заказ % принадлежит %',
        NEW.master_id, user_org, NEW.order_id, order_org
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.org_id_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION '%.org_id: строка % не может сменить организацию (% → %)',
        TG_TABLE_NAME, OLD.id, OLD.org_id, NEW.org_id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.parent_keeps_agreement() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
DECLARE
  changed TEXT;
  n       BIGINT;
  sample  TEXT;
BEGIN
  SELECT string_agg(c, ', ') INTO changed
  FROM unnest(string_to_array(TG_ARGV[5], ',')) AS c
  WHERE (to_jsonb(NEW) -> c) IS DISTINCT FROM (to_jsonb(OLD) -> c);
  IF changed IS NULL THEN
    RETURN NULL;
  END IF;
  EXECUTE format('SELECT count(*), min(r.id) FROM %I r WHERE r.%I = $1 AND (%s)', TG_ARGV[2], TG_ARGV[3], TG_ARGV[4])
    INTO n, sample USING NEW.id;
  IF n > 0 THEN
    RAISE EXCEPTION '%: правка %.% у строки % разорвала бы правило «%» — строк %: % (например, id=%)',
        TG_ARGV[0], TG_TABLE_NAME, changed, NEW.id, TG_ARGV[1], TG_ARGV[2], n, sample
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END;
$_$;

CREATE FUNCTION public.parent_stays_in_org() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  col     TEXT := TG_ARGV[0];
  old_ref TEXT := to_jsonb(OLD) ->> TG_ARGV[0];
  new_ref TEXT := to_jsonb(NEW) ->> TG_ARGV[0];
  old_org TEXT;
  new_org TEXT;
BEGIN
  IF new_ref IS DISTINCT FROM old_ref THEN
    EXECUTE TG_ARGV[1] INTO old_org USING old_ref;
    EXECUTE TG_ARGV[1] INTO new_org USING new_ref;
    IF old_org IS DISTINCT FROM new_org THEN
      RAISE EXCEPTION '%.%: строка % не может переехать к родителю другой организации (% → %)',
          TG_TABLE_NAME, col, OLD.id, old_org, new_org
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.row_agrees_within_org() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
DECLARE
  ref_id TEXT := to_jsonb(NEW) ->> TG_ARGV[2];
  bad    BOOLEAN;
BEGIN
  -- Родитель под FOR SHARE: его правка, начатая раньше, закончится до нашей проверки, а начатая
  -- позже — дождётся нашего коммита и увидит эту строку.
  IF ref_id IS NOT NULL THEN
    EXECUTE format('SELECT 1 FROM %I WHERE id = $1 FOR SHARE', TG_ARGV[1]) USING ref_id;
  END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I r WHERE r.id = $1 AND (%s))', TG_TABLE_NAME, TG_ARGV[3])
    INTO bad USING NEW.id;
  IF bad THEN
    RAISE EXCEPTION '%: % (%.id=%)', TG_NAME, TG_ARGV[0], TG_TABLE_NAME, NEW.id
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NULL;
END;
$_$;

CREATE FUNCTION public.row_org_matches_parents() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  row_json   JSONB := to_jsonb(NEW);
  i          INT := 0;
  col        TEXT;
  ref_id     TEXT;
  parent_org TEXT;
BEGIN
  WHILE i < TG_NARGS LOOP
    col    := TG_ARGV[i];
    ref_id := row_json ->> col;
    IF ref_id IS NOT NULL THEN
      EXECUTE TG_ARGV[i + 1] INTO parent_org USING ref_id;
      -- Нет родителя — пусть скажет обычный FK.
      IF parent_org IS NOT NULL AND parent_org <> NEW.org_id THEN
        RAISE EXCEPTION '%.%: ссылка % ведёт в другую организацию (%), строка принадлежит %',
            TG_TABLE_NAME, col, ref_id, parent_org, NEW.org_id
          USING ERRCODE = 'restrict_violation';
      END IF;
    END IF;
    i := i + 2;
  END LOOP;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.row_parents_agree() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  row_json  JSONB := to_jsonb(NEW);
  i         INT := 0;
  col       TEXT;
  ref_id    TEXT;
  ref_org   TEXT;
  first_col TEXT;
  first_ref TEXT;
  first_org TEXT;
BEGIN
  WHILE i < TG_NARGS LOOP
    col    := TG_ARGV[i];
    ref_id := row_json ->> col;
    IF ref_id IS NOT NULL THEN
      EXECUTE TG_ARGV[i + 1] INTO ref_org USING ref_id;
      -- Нет родителя — пусть скажет обычный FK.
      IF ref_org IS NOT NULL THEN
        IF first_org IS NULL THEN
          first_col := col;
          first_ref := ref_id;
          first_org := ref_org;
        ELSIF ref_org <> first_org THEN
          RAISE EXCEPTION '%: родители из разных организаций — %=% (%), %=% (%)',
              TG_TABLE_NAME, first_col, first_ref, first_org, col, ref_id, ref_org
            USING ERRCODE = 'restrict_violation';
        END IF;
      END IF;
    END IF;
    i := i + 2;
  END LOOP;
  RETURN NEW;
END;
$$;

SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE TABLE public.absences (
    id text NOT NULL,
    org_id text NOT NULL,
    user_id text NOT NULL,
    kind public."AbsenceKind" NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    note text,
    created_by text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.acceptance_act_lines (
    id text NOT NULL,
    act_id text NOT NULL,
    service_name text NOT NULL,
    price numeric(12,2) NOT NULL,
    qty integer NOT NULL,
    "position" integer NOT NULL
);

CREATE TABLE public.acceptance_act_views (
    id text NOT NULL,
    act_id text NOT NULL,
    viewed_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    ip_hash text NOT NULL,
    user_agent text,
    last_viewed_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    view_count integer DEFAULT 1 NOT NULL
);

CREATE TABLE public.acceptance_acts (
    id text NOT NULL,
    org_id text NOT NULL,
    order_id text NOT NULL,
    branch_id text,
    vehicle_id text NOT NULL,
    kind public."AcceptanceActKind" NOT NULL,
    version integer NOT NULL,
    sections public."InspectionSection"[],
    content_hash text,
    items_fingerprint text,
    finalized_at timestamp(3) without time zone,
    signed_at timestamp(3) without time zone,
    signature_media_id text,
    client_refused boolean DEFAULT false NOT NULL,
    refused_at timestamp(3) without time zone,
    sent_at timestamp(3) without time zone,
    share_token text NOT NULL,
    share_revoked_at timestamp(3) without time zone,
    created_by text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.activity_log (
    id text NOT NULL,
    org_id text NOT NULL,
    user_id text NOT NULL,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id text,
    method text NOT NULL,
    path text NOT NULL,
    metadata jsonb,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.admin_intakes (
    id text NOT NULL,
    org_id text NOT NULL,
    booking_id text,
    order_id text,
    admin_id text,
    CONSTRAINT admin_intakes_check CHECK ((num_nonnulls(booking_id, order_id) = 1))
);

CREATE TABLE public.admin_shifts (
    org_id text NOT NULL,
    day date NOT NULL,
    admin_id text NOT NULL
);

CREATE TABLE public.auth_sessions (
    id text NOT NULL,
    user_id text NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    last_used_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.booking_service_prices (
    id text NOT NULL,
    booking_id text NOT NULL,
    service_id text NOT NULL,
    price numeric(12,2) NOT NULL
);

CREATE TABLE public.bookings (
    id text NOT NULL,
    org_id text NOT NULL,
    client_id text,
    vehicle_id text,
    post_id text,
    master_id text,
    starts_at timestamp(3) without time zone,
    ends_at timestamp(3) without time zone,
    status public."BookingStatus" DEFAULT 'REQUEST'::public."BookingStatus" NOT NULL,
    source public."BookingSource" DEFAULT 'ADMIN'::public."BookingSource" NOT NULL,
    request_note text,
    service_ids text[],
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    branch_id text,
    request_chat_id text,
    kind public."PostKind" DEFAULT 'DETAILING'::public."PostKind" NOT NULL,
    comment text,
    ends_at_manual boolean DEFAULT false NOT NULL,
    order_id text,
    cancelled_from public."BookingStatus"
);

CREATE TABLE public.branches (
    id text NOT NULL,
    org_id text NOT NULL,
    name text NOT NULL,
    address text,
    is_default boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.clients (
    id text NOT NULL,
    org_id text NOT NULL,
    type public."ClientType" DEFAULT 'INDIVIDUAL'::public."ClientType" NOT NULL,
    name text NOT NULL,
    phone text,
    tg_chat_id text,
    company_inn text,
    contact_person text,
    source text,
    notes text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    company_kpp text,
    company_legal_address text,
    company_legal_name text,
    loyalty_mode public."LoyaltyMode" DEFAULT 'BONUS'::public."LoyaltyMode" NOT NULL,
    loyalty_discount_pct integer DEFAULT 0 NOT NULL,
    full_bonus_redemption boolean DEFAULT false NOT NULL,
    CONSTRAINT clients_loyalty_discount_pct_check CHECK (((loyalty_discount_pct >= 0) AND (loyalty_discount_pct <= 100)))
);

CREATE TABLE public.gate_passes (
    id text NOT NULL,
    org_id text NOT NULL,
    booking_id text NOT NULL,
    vehicle_id text NOT NULL,
    plate text NOT NULL,
    plate_normalized text NOT NULL,
    smartgate_vehicle_id text NOT NULL,
    schedule_end_at timestamp(3) without time zone NOT NULL,
    status public."GatePassStatus" DEFAULT 'ISSUED'::public."GatePassStatus" NOT NULL,
    arrived_at timestamp(3) without time zone,
    created_by_id text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.idempotency_keys (
    id text NOT NULL,
    org_id text NOT NULL,
    key text NOT NULL,
    user_id text NOT NULL,
    scope text NOT NULL,
    target text NOT NULL,
    request_hash text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.included_wash_pay (
    order_id text NOT NULL,
    stage public."IncludedWashStage" NOT NULL,
    master_studio_cut_kind public."MasterStudioCutKind" NOT NULL,
    master_studio_cut_value numeric(12,2) NOT NULL,
    personal_percent numeric(5,2),
    CONSTRAINT included_wash_pay_personal_percent_check CHECK (((personal_percent >= (0)::numeric) AND (personal_percent <= (100)::numeric)))
);

CREATE TABLE public.included_wash_tariffs (
    org_id text NOT NULL,
    stage public."IncludedWashStage" NOT NULL,
    service_id text NOT NULL
);

CREATE TABLE public.included_washes (
    order_id text NOT NULL,
    stage public."IncludedWashStage" NOT NULL,
    org_id text NOT NULL,
    wash_service_id text NOT NULL,
    qualifying_service_id text NOT NULL,
    master_id text NOT NULL,
    actor_id text NOT NULL,
    performed_at timestamp(3) without time zone NOT NULL,
    vehicle_class public."VehicleClass" NOT NULL,
    price numeric(12,2) NOT NULL,
    CONSTRAINT included_washes_price_check CHECK ((price >= (0)::numeric))
);

CREATE TABLE public.invoice_lines (
    id text NOT NULL,
    invoice_id text NOT NULL,
    order_id text NOT NULL,
    amount numeric(12,2) NOT NULL,
    active boolean DEFAULT true NOT NULL
);

CREATE TABLE public.invoices (
    id text NOT NULL,
    org_id text NOT NULL,
    client_id text NOT NULL,
    period_start timestamp(3) without time zone NOT NULL,
    period_end timestamp(3) without time zone NOT NULL,
    total numeric(12,2) NOT NULL,
    status public."InvoiceStatus" DEFAULT 'DRAFT'::public."InvoiceStatus" NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    issued_at timestamp(3) without time zone,
    number text,
    document_snapshot jsonb
);

CREATE TABLE public.loyalty_entries (
    id bigint NOT NULL,
    operation_id text NOT NULL,
    org_id text NOT NULL,
    client_id text NOT NULL,
    order_id text,
    actor_id text,
    grant_id bigint,
    kind public."LoyaltyEntryKind" NOT NULL,
    amount numeric(12,2) NOT NULL,
    reason text,
    expires_on date,
    created_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT loyalty_entries_check CHECK ((((kind = ANY (ARRAY['EARN'::public."LoyaltyEntryKind", 'CREDIT'::public."LoyaltyEntryKind"])) AND (amount > (0)::numeric)) OR ((kind = ANY (ARRAY['REVERSE'::public."LoyaltyEntryKind", 'REDEEM'::public."LoyaltyEntryKind", 'DEBIT'::public."LoyaltyEntryKind"])) AND (amount < (0)::numeric)))),
    CONSTRAINT loyalty_entries_check1 CHECK (((order_id IS NOT NULL) = (kind = ANY (ARRAY['EARN'::public."LoyaltyEntryKind", 'REVERSE'::public."LoyaltyEntryKind", 'REDEEM'::public."LoyaltyEntryKind"])))),
    CONSTRAINT loyalty_entries_check2 CHECK (((actor_id IS NOT NULL) = (kind = ANY (ARRAY['CREDIT'::public."LoyaltyEntryKind", 'DEBIT'::public."LoyaltyEntryKind", 'REDEEM'::public."LoyaltyEntryKind"])))),
    CONSTRAINT loyalty_entries_check3 CHECK (((kind <> ALL (ARRAY['CREDIT'::public."LoyaltyEntryKind", 'DEBIT'::public."LoyaltyEntryKind"])) OR ((reason IS NOT NULL) AND (length(btrim(reason)) > 0)))),
    CONSTRAINT loyalty_entries_check4 CHECK (((grant_id IS NULL) = (expires_on IS NOT NULL))),
    CONSTRAINT loyalty_entries_check5 CHECK (((grant_id IS NOT NULL) OR (kind = ANY (ARRAY['EARN'::public."LoyaltyEntryKind", 'CREDIT'::public."LoyaltyEntryKind"])))),
    CONSTRAINT loyalty_entries_check6 CHECK (((grant_id IS NULL) OR ((kind <> 'CREDIT'::public."LoyaltyEntryKind") AND (grant_id < id))))
);

CREATE SEQUENCE public.loyalty_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.loyalty_entries_id_seq OWNED BY public.loyalty_entries.id;

CREATE TABLE public.master_rates (
    org_id text NOT NULL,
    user_id text NOT NULL,
    effective_from date NOT NULL,
    percent numeric(5,2),
    CONSTRAINT master_rates_percent_check CHECK (((percent >= (0)::numeric) AND (percent <= (100)::numeric)))
);

CREATE TABLE public.master_skills (
    id text NOT NULL,
    org_id text NOT NULL,
    user_id text NOT NULL,
    service_id text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.materials (
    id text NOT NULL,
    org_id text NOT NULL,
    name text NOT NULL,
    unit text NOT NULL,
    stock_qty numeric(12,3) DEFAULT 0 NOT NULL,
    avg_cost numeric(12,2) DEFAULT 0 NOT NULL,
    min_qty numeric(12,3) DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    default_supplier_id text,
    pack_size numeric(12,3),
    pack_unit text,
    barcode text,
    ordered_at timestamp(3) without time zone,
    ordered_by_id text,
    photo_id text,
    shelf text,
    shelf_note text,
    shelf_state public."ShelfState" DEFAULT 'ENOUGH'::public."ShelfState" NOT NULL,
    CONSTRAINT materials_ordered_pair CHECK (((ordered_at IS NULL) = (ordered_by_id IS NULL)))
);

CREATE TABLE public.order_expenses (
    id text NOT NULL,
    org_id text NOT NULL,
    order_id text NOT NULL,
    kind public."OrderExpenseKind" NOT NULL,
    user_id text,
    amount numeric(12,2) NOT NULL,
    note text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_by_id text NOT NULL,
    CONSTRAINT order_expenses_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT order_expenses_pay_has_user CHECK (((kind = 'PAY'::public."OrderExpenseKind") = (user_id IS NOT NULL)))
);

CREATE TABLE public.order_item_masters (
    id text NOT NULL,
    org_id text NOT NULL,
    order_item_id text NOT NULL,
    user_id text NOT NULL,
    share_pct numeric(5,2) NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    personal_percent numeric(5,2),
    CONSTRAINT order_item_masters_personal_percent_check CHECK (((personal_percent >= (0)::numeric) AND (personal_percent <= (100)::numeric))),
    CONSTRAINT order_item_masters_share_pct_range CHECK (((share_pct >= (0)::numeric) AND (share_pct <= (100)::numeric)))
);

CREATE TABLE public.order_items (
    id text NOT NULL,
    order_id text NOT NULL,
    service_id text NOT NULL,
    price numeric(12,2) NOT NULL,
    qty integer DEFAULT 1 NOT NULL,
    master_id text,
    material_warranty_until timestamp(3) without time zone,
    work_warranty_until timestamp(3) without time zone,
    master_studio_cut_kind public."MasterStudioCutKind",
    master_studio_cut_value numeric(12,2),
    bundle_group_id text,
    bundle_name text,
    bundle_id text,
    open_price boolean DEFAULT false NOT NULL,
    booking_id text
);

CREATE TABLE public.order_materials (
    id text NOT NULL,
    order_id text NOT NULL,
    material_id text NOT NULL,
    qty numeric(12,3) NOT NULL,
    unit_cost numeric(12,2) NOT NULL
);

CREATE TABLE public.orders (
    id text NOT NULL,
    org_id text NOT NULL,
    client_id text NOT NULL,
    vehicle_id text NOT NULL,
    master_id text,
    status public."OrderStatus" DEFAULT 'NEW'::public."OrderStatus" NOT NULL,
    settlement public."SettlementType" DEFAULT 'IMMEDIATE'::public."SettlementType" NOT NULL,
    discount_amount numeric(12,2) DEFAULT 0 NOT NULL,
    comment text,
    photos text[] DEFAULT ARRAY[]::text[],
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    delivered_at timestamp(3) without time zone,
    branch_id text,
    vehicle_class public."VehicleClass" NOT NULL,
    loyalty_mode public."LoyaltyMode",
    discount_pct integer,
    bonus_redeemed numeric(12,2) DEFAULT 0 NOT NULL,
    discount_pct_needs_approval boolean DEFAULT false NOT NULL,
    discount_at_delivery numeric(12,2),
    CONSTRAINT orders_bonus_redeemed_check CHECK ((bonus_redeemed >= (0)::numeric)),
    CONSTRAINT orders_discount_approval_requires_percent CHECK (((NOT discount_pct_needs_approval) OR (discount_pct IS NOT NULL))),
    CONSTRAINT orders_discount_pct_check CHECK (((discount_pct >= 0) AND (discount_pct <= 100)))
);

CREATE TABLE public.org_settings (
    id text NOT NULL,
    org_id text NOT NULL,
    payout_cadence public."PayoutCadence" DEFAULT 'MONTHLY'::public."PayoutCadence" NOT NULL,
    payout_anchor_day public."Weekday" DEFAULT 'MON'::public."Weekday" NOT NULL,
    default_split_rule public."SplitRule" DEFAULT 'MANUAL'::public."SplitRule" NOT NULL,
    multi_branch_enabled boolean DEFAULT false NOT NULL,
    photo_retention_months integer DEFAULT 60 NOT NULL,
    acceptance_act_min_amount numeric(12,2),
    acceptance_act_policy public."AcceptanceActPolicy" DEFAULT 'OFF'::public."AcceptanceActPolicy" NOT NULL,
    factor_suv numeric(6,3) DEFAULT 1.000 NOT NULL,
    factor_passenger numeric(6,3) DEFAULT 1.000 NOT NULL,
    factor_crossover numeric(6,3) DEFAULT 1.000 NOT NULL,
    factor_pickup numeric(6,3) DEFAULT 1.000 NOT NULL,
    factor_van numeric(6,3) DEFAULT 1.000 NOT NULL,
    stock_mode public."StockMode" DEFAULT 'ACCOUNTING'::public."StockMode" NOT NULL,
    close_min integer DEFAULT 1260 NOT NULL,
    open_min integer DEFAULT 600 NOT NULL,
    work_days public."Weekday"[] DEFAULT ARRAY['MON'::public."Weekday", 'TUE'::public."Weekday", 'WED'::public."Weekday", 'THU'::public."Weekday", 'FRI'::public."Weekday", 'SAT'::public."Weekday", 'SUN'::public."Weekday"],
    CONSTRAINT org_settings_act_threshold_present CHECK (((acceptance_act_policy <> 'ABOVE_AMOUNT'::public."AcceptanceActPolicy") OR (acceptance_act_min_amount IS NOT NULL)))
);

CREATE TABLE public.org_tax_profiles (
    id text NOT NULL,
    org_id text NOT NULL,
    regime public."TaxRegime" NOT NULL,
    usn_rate_pct numeric(5,2),
    effective_from date NOT NULL
);

CREATE TABLE public.orgs (
    id text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    timezone text DEFAULT 'Europe/Moscow'::text NOT NULL,
    low_stock_digest_on text,
    bank_account text,
    bank_bik text,
    bank_corr_account text,
    bank_name text,
    director_name text,
    inn text,
    kpp text,
    legal_address text,
    legal_name text,
    ogrn text,
    loyalty_started_at timestamp(3) without time zone
);

CREATE TABLE public.payments (
    id text NOT NULL,
    order_id text,
    invoice_id text,
    amount numeric(12,2) NOT NULL,
    method public."PaymentMethod" NOT NULL,
    paid_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    org_id text NOT NULL,
    voided_at timestamp(3) without time zone,
    void_reason text,
    voided_by_name text,
    CONSTRAINT payments_void_metadata_check CHECK ((((voided_at IS NULL) AND (void_reason IS NULL) AND (voided_by_name IS NULL)) OR ((voided_at IS NOT NULL) AND (void_reason IS NOT NULL) AND (voided_by_name IS NOT NULL) AND (order_id IS NOT NULL) AND (invoice_id IS NULL) AND (amount > (0)::numeric) AND (void_reason <> ''::text))))
);

CREATE TABLE public.payouts (
    id text NOT NULL,
    org_id text NOT NULL,
    user_id text NOT NULL,
    period_start timestamp(3) without time zone NOT NULL,
    period_end timestamp(3) without time zone NOT NULL,
    shifts_count integer,
    accrued numeric(12,2) NOT NULL,
    paid numeric(12,2) DEFAULT 0 NOT NULL,
    status public."PayoutStatus" DEFAULT 'OPEN'::public."PayoutStatus" NOT NULL,
    paid_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.payroll_adjustments (
    id text NOT NULL,
    org_id text NOT NULL,
    user_id text NOT NULL,
    type public."AdjustmentType" NOT NULL,
    amount numeric(12,2) NOT NULL,
    order_id text,
    note text,
    payout_id text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT payroll_adjustments_amount_positive CHECK ((amount > (0)::numeric))
);

CREATE TABLE public.payroll_profiles (
    id text NOT NULL,
    org_id text NOT NULL,
    user_id text NOT NULL,
    salary numeric(12,2),
    salary_unit public."SalaryUnit" DEFAULT 'PER_PERIOD'::public."SalaryUnit" NOT NULL,
    components public."PayrollComponent"[],
    effective_from date NOT NULL,
    studio_profit_pct numeric(5,2),
    CONSTRAINT payroll_profiles_salary_nonneg CHECK (((salary IS NULL) OR (salary >= (0)::numeric))),
    CONSTRAINT payroll_profiles_studio_profit_pct_range CHECK (((studio_profit_pct IS NULL) OR ((studio_profit_pct > (0)::numeric) AND (studio_profit_pct <= (100)::numeric))))
);

CREATE TABLE public.payroll_reviews (
    org_id text NOT NULL,
    key text NOT NULL,
    version text NOT NULL,
    decision text NOT NULL,
    excluded_item_id text,
    actor_id text NOT NULL,
    decided_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT payroll_reviews_check CHECK (((decision = 'keep'::text) = (excluded_item_id IS NOT NULL))),
    CONSTRAINT payroll_reviews_decision_check CHECK ((decision = ANY (ARRAY['keep'::text, 'both'::text, 'working'::text])))
);

CREATE TABLE public.photos (
    id text NOT NULL,
    org_id text NOT NULL,
    object_key text NOT NULL,
    mime text NOT NULL,
    bytes integer NOT NULL,
    taken_by text NOT NULL,
    taken_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    order_id text,
    retain_until timestamp(3) without time zone,
    act_id text,
    defect_id text
);

CREATE TABLE public.posts (
    id text NOT NULL,
    org_id text NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    branch_id text,
    kind public."PostKind" DEFAULT 'DETAILING'::public."PostKind" NOT NULL
);

CREATE TABLE public.service_bundle_item_prices (
    id text NOT NULL,
    bundle_item_id text NOT NULL,
    amount numeric(12,2) NOT NULL,
    vehicle_class public."VehicleClass" NOT NULL
);

CREATE TABLE public.service_bundle_items (
    id text NOT NULL,
    bundle_id text NOT NULL,
    service_id text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.service_bundles (
    id text NOT NULL,
    org_id text NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);

CREATE TABLE public.service_materials (
    id text NOT NULL,
    service_id text NOT NULL,
    material_id text NOT NULL,
    qty_norm numeric(12,3) NOT NULL
);

CREATE TABLE public.service_prices (
    id text NOT NULL,
    service_id text NOT NULL,
    price numeric(12,2) NOT NULL,
    vehicle_class public."VehicleClass" NOT NULL
);

CREATE TABLE public.services (
    id text NOT NULL,
    org_id text NOT NULL,
    name text NOT NULL,
    category text,
    duration_min integer NOT NULL,
    active boolean DEFAULT true NOT NULL,
    material_warranty_months integer,
    work_warranty_months integer,
    inspection_sections public."InspectionSection"[],
    requires_delivery_act boolean DEFAULT false NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    master_studio_cut_kind public."MasterStudioCutKind" NOT NULL,
    master_studio_cut_value numeric(12,2) NOT NULL,
    showcase_description text,
    showcase_image_key text,
    showcase_popular boolean DEFAULT false NOT NULL,
    showcase_price_from numeric(12,2),
    showcase_price_note text,
    post_kind public."PostKind" DEFAULT 'DETAILING'::public."PostKind" NOT NULL,
    open_price boolean DEFAULT false NOT NULL,
    price_from numeric(12,2),
    sort_order integer,
    online_booking public."OnlineBookingMode" DEFAULT 'OFF'::public."OnlineBookingMode" NOT NULL,
    includes_wrap_washes boolean DEFAULT false NOT NULL
);

CREATE TABLE public.stock_count_lines (
    count_id text NOT NULL,
    material_id text NOT NULL,
    qty numeric(12,3) NOT NULL
);

CREATE TABLE public.stock_counts (
    id text NOT NULL,
    org_id text NOT NULL,
    user_id text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.stock_moves (
    id text NOT NULL,
    material_id text NOT NULL,
    type public."StockMoveType" NOT NULL,
    qty numeric(12,3) NOT NULL,
    unit_price numeric(12,2) NOT NULL,
    order_id text,
    note text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    corrects_move_id text,
    legal_entity_id text,
    supplier_id text,
    amount numeric(12,2),
    count_id text
);

CREATE TABLE public.supplier_legal_entities (
    id text NOT NULL,
    org_id text NOT NULL,
    supplier_id text NOT NULL,
    legal_name text NOT NULL,
    inn text,
    kpp text,
    address text,
    payment_terms text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.supplier_payments (
    id text NOT NULL,
    org_id text NOT NULL,
    supplier_id text NOT NULL,
    amount numeric(12,2) NOT NULL,
    method public."PaymentMethod" NOT NULL,
    paid_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    note text,
    idempotency_key text NOT NULL
);

CREATE TABLE public.suppliers (
    id text NOT NULL,
    org_id text NOT NULL,
    name text NOT NULL,
    contact_person text,
    phone text,
    email text,
    notes text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.telegram_link_tokens (
    id text NOT NULL,
    org_id text NOT NULL,
    user_id text NOT NULL,
    token text NOT NULL,
    expires_at timestamp(3) without time zone NOT NULL,
    used_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.telegram_notifications (
    id text NOT NULL,
    org_id text NOT NULL,
    kind text NOT NULL,
    booking_id text NOT NULL,
    starts_at timestamp(3) without time zone NOT NULL,
    client_id text NOT NULL,
    sent_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.users (
    id text NOT NULL,
    org_id text NOT NULL,
    phone text NOT NULL,
    password_hash text NOT NULL,
    name text NOT NULL,
    role public."Role" NOT NULL,
    tg_id text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    branch_id text,
    birth_date date,
    hired_at date,
    photo_id text,
    "position" text,
    legacy_admin_pool boolean DEFAULT false NOT NULL,
    admin_shifts_from date
);

CREATE TABLE public.vehicle_defects (
    id text NOT NULL,
    act_id text NOT NULL,
    section public."InspectionSection" NOT NULL,
    zone text NOT NULL,
    kind text NOT NULL,
    note text
);

CREATE TABLE public.vehicles (
    id text NOT NULL,
    org_id text NOT NULL,
    client_id text NOT NULL,
    make text NOT NULL,
    model text,
    plate text,
    vin text,
    year integer,
    color text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    plate_normalized text,
    vehicle_class public."VehicleClass" DEFAULT 'PASSENGER'::public."VehicleClass" NOT NULL,
    notes text
);

ALTER TABLE ONLY public.loyalty_entries ALTER COLUMN id SET DEFAULT nextval('public.loyalty_entries_id_seq'::regclass);

ALTER TABLE ONLY public.absences
    ADD CONSTRAINT absences_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.acceptance_act_lines
    ADD CONSTRAINT acceptance_act_lines_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.acceptance_act_views
    ADD CONSTRAINT acceptance_act_views_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.acceptance_acts
    ADD CONSTRAINT acceptance_acts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.activity_log
    ADD CONSTRAINT activity_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_intakes
    ADD CONSTRAINT admin_intakes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_shifts
    ADD CONSTRAINT admin_shifts_pkey PRIMARY KEY (org_id, day);

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.booking_service_prices
    ADD CONSTRAINT booking_service_prices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT branches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.gate_passes
    ADD CONSTRAINT gate_passes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.included_wash_pay
    ADD CONSTRAINT included_wash_pay_pkey PRIMARY KEY (order_id, stage);

ALTER TABLE ONLY public.included_wash_tariffs
    ADD CONSTRAINT included_wash_tariffs_pkey PRIMARY KEY (org_id, stage);

ALTER TABLE ONLY public.included_washes
    ADD CONSTRAINT included_washes_pkey PRIMARY KEY (order_id, stage);

ALTER TABLE ONLY public.invoice_lines
    ADD CONSTRAINT invoice_lines_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.loyalty_entries
    ADD CONSTRAINT loyalty_entries_id_client_id_key UNIQUE (id, client_id);

ALTER TABLE ONLY public.loyalty_entries
    ADD CONSTRAINT loyalty_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.master_rates
    ADD CONSTRAINT master_rates_pkey PRIMARY KEY (user_id, effective_from);

ALTER TABLE ONLY public.master_skills
    ADD CONSTRAINT master_skills_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.order_expenses
    ADD CONSTRAINT order_expenses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.order_item_masters
    ADD CONSTRAINT order_item_masters_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.order_materials
    ADD CONSTRAINT order_materials_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.org_settings
    ADD CONSTRAINT org_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.org_tax_profiles
    ADD CONSTRAINT org_tax_profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.orgs
    ADD CONSTRAINT orgs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payouts
    ADD CONSTRAINT payouts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payroll_adjustments
    ADD CONSTRAINT payroll_adjustments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payroll_profiles
    ADD CONSTRAINT payroll_profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payroll_reviews
    ADD CONSTRAINT payroll_reviews_pkey PRIMARY KEY (org_id, key);

ALTER TABLE ONLY public.photos
    ADD CONSTRAINT photos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_bundle_item_prices
    ADD CONSTRAINT service_bundle_item_prices_bundle_item_id_vehicle_class_key UNIQUE (bundle_item_id, vehicle_class);

ALTER TABLE ONLY public.service_bundle_item_prices
    ADD CONSTRAINT service_bundle_item_prices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_bundle_items
    ADD CONSTRAINT service_bundle_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_bundles
    ADD CONSTRAINT service_bundles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_materials
    ADD CONSTRAINT service_materials_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_prices
    ADD CONSTRAINT service_prices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.service_prices
    ADD CONSTRAINT service_prices_service_id_vehicle_class_key UNIQUE (service_id, vehicle_class);

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_count_lines
    ADD CONSTRAINT stock_count_lines_pkey PRIMARY KEY (count_id, material_id);

ALTER TABLE ONLY public.stock_counts
    ADD CONSTRAINT stock_counts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stock_moves
    ADD CONSTRAINT stock_moves_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_legal_entities
    ADD CONSTRAINT supplier_legal_entities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_payments
    ADD CONSTRAINT supplier_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.telegram_link_tokens
    ADD CONSTRAINT telegram_link_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.telegram_notifications
    ADD CONSTRAINT telegram_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vehicle_defects
    ADD CONSTRAINT vehicle_defects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_pkey PRIMARY KEY (id);

CREATE INDEX absences_org_id_starts_on_ends_on_idx ON public.absences USING btree (org_id, starts_on, ends_on);

CREATE INDEX absences_org_id_user_id_starts_on_idx ON public.absences USING btree (org_id, user_id, starts_on);

CREATE UNIQUE INDEX acceptance_act_lines_act_id_position_key ON public.acceptance_act_lines USING btree (act_id, "position");

CREATE UNIQUE INDEX acceptance_act_views_act_id_ip_hash_key ON public.acceptance_act_views USING btree (act_id, ip_hash);

CREATE INDEX acceptance_act_views_act_id_last_viewed_at_idx ON public.acceptance_act_views USING btree (act_id, last_viewed_at);

CREATE UNIQUE INDEX acceptance_acts_one_draft_per_order ON public.acceptance_acts USING btree (order_id) WHERE (finalized_at IS NULL);

CREATE UNIQUE INDEX acceptance_acts_order_id_version_key ON public.acceptance_acts USING btree (order_id, version);

CREATE INDEX acceptance_acts_org_id_order_id_idx ON public.acceptance_acts USING btree (org_id, order_id);

CREATE UNIQUE INDEX acceptance_acts_share_token_key ON public.acceptance_acts USING btree (share_token);

CREATE UNIQUE INDEX acceptance_acts_signature_media_id_key ON public.acceptance_acts USING btree (signature_media_id);

CREATE INDEX activity_log_org_id_created_at_idx ON public.activity_log USING btree (org_id, created_at);

CREATE INDEX activity_log_org_id_entity_type_entity_id_idx ON public.activity_log USING btree (org_id, entity_type, entity_id);

CREATE UNIQUE INDEX admin_intakes_booking_id_key ON public.admin_intakes USING btree (booking_id);

CREATE UNIQUE INDEX admin_intakes_order_id_key ON public.admin_intakes USING btree (order_id);

CREATE INDEX auth_sessions_user_id_idx ON public.auth_sessions USING btree (user_id);

CREATE UNIQUE INDEX booking_service_prices_booking_id_service_id_key ON public.booking_service_prices USING btree (booking_id, service_id);

CREATE INDEX bookings_order_id_idx ON public.bookings USING btree (order_id);

CREATE INDEX bookings_org_id_branch_id_starts_at_idx ON public.bookings USING btree (org_id, branch_id, starts_at);

CREATE INDEX bookings_org_id_kind_starts_at_idx ON public.bookings USING btree (org_id, kind, starts_at);

CREATE INDEX bookings_org_id_request_chat_id_status_idx ON public.bookings USING btree (org_id, request_chat_id, status);

CREATE INDEX bookings_org_id_starts_at_idx ON public.bookings USING btree (org_id, starts_at);

CREATE INDEX bookings_status_starts_at_idx ON public.bookings USING btree (status, starts_at);

CREATE UNIQUE INDEX branches_one_default_per_org ON public.branches USING btree (org_id) WHERE is_default;

CREATE INDEX branches_org_id_active_idx ON public.branches USING btree (org_id, active);

CREATE UNIQUE INDEX clients_org_id_phone_key ON public.clients USING btree (org_id, phone);

CREATE UNIQUE INDEX gate_passes_booking_active_uq ON public.gate_passes USING btree (booking_id) WHERE (status = ANY (ARRAY['ISSUED'::public."GatePassStatus", 'ARRIVED'::public."GatePassStatus"]));

CREATE INDEX gate_passes_booking_id_idx ON public.gate_passes USING btree (booking_id);

CREATE INDEX gate_passes_org_id_status_idx ON public.gate_passes USING btree (org_id, status);

CREATE INDEX idempotency_keys_org_id_created_at_idx ON public.idempotency_keys USING btree (org_id, created_at);

CREATE UNIQUE INDEX idempotency_keys_org_id_key_key ON public.idempotency_keys USING btree (org_id, key);

CREATE INDEX included_wash_tariffs_service_id_idx ON public.included_wash_tariffs USING btree (service_id);

CREATE UNIQUE INDEX invoice_lines_invoice_id_order_id_key ON public.invoice_lines USING btree (invoice_id, order_id);

CREATE UNIQUE INDEX invoice_lines_one_active_per_order ON public.invoice_lines USING btree (order_id) WHERE active;

CREATE UNIQUE INDEX invoices_org_id_number_key ON public.invoices USING btree (org_id, number);

CREATE UNIQUE INDEX loyalty_entries_first_earn ON public.loyalty_entries USING btree (order_id) WHERE ((kind = 'EARN'::public."LoyaltyEntryKind") AND (grant_id IS NULL));

CREATE INDEX loyalty_entries_grant_id_idx ON public.loyalty_entries USING btree (grant_id);

CREATE INDEX loyalty_entries_order_id_idx ON public.loyalty_entries USING btree (order_id);

CREATE INDEX loyalty_entries_org_id_client_id_id_idx ON public.loyalty_entries USING btree (org_id, client_id, id);

CREATE INDEX master_skills_org_id_service_id_idx ON public.master_skills USING btree (org_id, service_id);

CREATE UNIQUE INDEX master_skills_user_id_service_id_key ON public.master_skills USING btree (user_id, service_id);

CREATE UNIQUE INDEX materials_org_id_barcode_key ON public.materials USING btree (org_id, barcode);

CREATE UNIQUE INDEX materials_photo_id_key ON public.materials USING btree (photo_id);

CREATE UNIQUE INDEX order_expenses_one_pay_per_user ON public.order_expenses USING btree (order_id, user_id) WHERE (kind = 'PAY'::public."OrderExpenseKind");

CREATE INDEX order_expenses_order_id_idx ON public.order_expenses USING btree (order_id);

CREATE INDEX order_expenses_org_id_user_id_idx ON public.order_expenses USING btree (org_id, user_id);

CREATE UNIQUE INDEX order_item_masters_order_item_id_user_id_key ON public.order_item_masters USING btree (order_item_id, user_id);

CREATE INDEX order_item_masters_org_id_user_id_idx ON public.order_item_masters USING btree (org_id, user_id);

CREATE INDEX order_items_booking_id_idx ON public.order_items USING btree (booking_id);

CREATE INDEX order_items_master_id_idx ON public.order_items USING btree (master_id);

CREATE UNIQUE INDEX orders_id_client_id_key ON public.orders USING btree (id, client_id);

CREATE INDEX orders_org_id_branch_id_idx ON public.orders USING btree (org_id, branch_id);

CREATE INDEX orders_org_id_status_delivered_at_idx ON public.orders USING btree (org_id, status, delivered_at);

CREATE INDEX orders_org_id_status_idx ON public.orders USING btree (org_id, status);

CREATE UNIQUE INDEX org_settings_org_id_key ON public.org_settings USING btree (org_id);

CREATE INDEX org_tax_profiles_org_id_effective_from_idx ON public.org_tax_profiles USING btree (org_id, effective_from);

CREATE UNIQUE INDEX org_tax_profiles_org_id_effective_from_key ON public.org_tax_profiles USING btree (org_id, effective_from);

CREATE UNIQUE INDEX orgs_slug_key ON public.orgs USING btree (slug);

CREATE INDEX payments_org_id_paid_at_idx ON public.payments USING btree (org_id, paid_at);

CREATE INDEX payouts_org_id_user_id_period_end_idx ON public.payouts USING btree (org_id, user_id, period_end);

CREATE UNIQUE INDEX payouts_org_id_user_id_period_start_period_end_key ON public.payouts USING btree (org_id, user_id, period_start, period_end);

CREATE INDEX payroll_adjustments_org_id_user_id_created_at_idx ON public.payroll_adjustments USING btree (org_id, user_id, created_at);

CREATE INDEX payroll_profiles_user_id_effective_from_idx ON public.payroll_profiles USING btree (user_id, effective_from);

CREATE UNIQUE INDEX payroll_profiles_user_id_effective_from_key ON public.payroll_profiles USING btree (user_id, effective_from);

CREATE INDEX payroll_reviews_excluded_item_id_idx ON public.payroll_reviews USING btree (excluded_item_id);

CREATE INDEX photos_act_id_idx ON public.photos USING btree (act_id);

CREATE INDEX photos_defect_id_idx ON public.photos USING btree (defect_id);

CREATE UNIQUE INDEX photos_object_key_key ON public.photos USING btree (object_key);

CREATE INDEX photos_order_id_idx ON public.photos USING btree (order_id);

CREATE INDEX photos_org_id_retain_until_idx ON public.photos USING btree (org_id, retain_until);

CREATE INDEX photos_retain_until_id_idx ON public.photos USING btree (retain_until, id);

CREATE INDEX posts_org_id_branch_id_idx ON public.posts USING btree (org_id, branch_id);

CREATE UNIQUE INDEX service_bundle_items_bundle_id_service_id_key ON public.service_bundle_items USING btree (bundle_id, service_id);

CREATE INDEX service_bundles_org_id_idx ON public.service_bundles USING btree (org_id);

CREATE UNIQUE INDEX service_materials_service_id_material_id_key ON public.service_materials USING btree (service_id, material_id);

CREATE INDEX stock_count_lines_material_id_idx ON public.stock_count_lines USING btree (material_id);

CREATE INDEX stock_counts_org_id_created_at_idx ON public.stock_counts USING btree (org_id, created_at);

CREATE INDEX stock_moves_count_id_idx ON public.stock_moves USING btree (count_id);

CREATE INDEX stock_moves_material_id_created_at_idx ON public.stock_moves USING btree (material_id, created_at);

CREATE INDEX stock_moves_supplier_id_type_idx ON public.stock_moves USING btree (supplier_id, type);

CREATE UNIQUE INDEX supplier_payments_org_id_idempotency_key_key ON public.supplier_payments USING btree (org_id, idempotency_key);

CREATE INDEX supplier_payments_supplier_id_paid_at_idx ON public.supplier_payments USING btree (supplier_id, paid_at);

CREATE INDEX suppliers_org_id_name_idx ON public.suppliers USING btree (org_id, name);

CREATE UNIQUE INDEX telegram_link_tokens_token_key ON public.telegram_link_tokens USING btree (token);

CREATE UNIQUE INDEX telegram_notifications_kind_booking_id_starts_at_client_id_key ON public.telegram_notifications USING btree (kind, booking_id, starts_at, client_id);

CREATE UNIQUE INDEX users_phone_key ON public.users USING btree (phone);

CREATE UNIQUE INDEX users_photo_id_key ON public.users USING btree (photo_id);

CREATE INDEX vehicle_defects_act_id_idx ON public.vehicle_defects USING btree (act_id);

CREATE INDEX vehicles_org_id_plate_normalized_idx ON public.vehicles USING btree (org_id, plate_normalized);

CREATE TRIGGER absences_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, user_id ON public.absences FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER acceptance_act_lines_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.acceptance_act_lines FOR EACH ROW EXECUTE FUNCTION public.acceptance_act_child_freeze();

CREATE TRIGGER acceptance_acts_freeze BEFORE DELETE OR UPDATE ON public.acceptance_acts FOR EACH ROW EXECUTE FUNCTION public.acceptance_act_freeze();

CREATE TRIGGER acceptance_acts_org_id_immutable BEFORE UPDATE OF org_id ON public.acceptance_acts FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER acceptance_acts_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, branch_id, order_id, signature_media_id, vehicle_id ON public.acceptance_acts FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('branch_id', 'SELECT org_id FROM branches WHERE id = $1', 'order_id', 'SELECT org_id FROM orders WHERE id = $1', 'signature_media_id', 'SELECT org_id FROM photos WHERE id = $1', 'vehicle_id', 'SELECT org_id FROM vehicles WHERE id = $1');

CREATE TRIGGER activity_log_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, user_id ON public.activity_log FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER admin_intakes_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, admin_id, booking_id, order_id ON public.admin_intakes FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('admin_id', 'SELECT org_id FROM users WHERE id = $1', 'booking_id', 'SELECT org_id FROM bookings WHERE id = $1', 'order_id', 'SELECT org_id FROM orders WHERE id = $1');

CREATE TRIGGER admin_shifts_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, admin_id ON public.admin_shifts FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('admin_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER booking_service_prices_parents_agree BEFORE INSERT OR UPDATE OF booking_id, service_id ON public.booking_service_prices FOR EACH ROW EXECUTE FUNCTION public.row_parents_agree('booking_id', 'SELECT org_id FROM bookings WHERE id = $1', 'service_id', 'SELECT org_id FROM services WHERE id = $1');

CREATE TRIGGER bookings_branch_of_post AFTER INSERT OR UPDATE OF branch_id, post_id ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.row_agrees_within_org('филиал записи не совпадает с филиалом её поста', 'posts', 'post_id', 'EXISTS (SELECT 1 FROM posts p WHERE p.id = r.post_id AND (r.branch_id IS NULL OR coalesce(p.branch_id, (SELECT d.id FROM branches d WHERE d.org_id = p.org_id AND d.is_default)) IS DISTINCT FROM r.branch_id))');

CREATE TRIGGER bookings_branch_of_post_on_branches AFTER UPDATE OF is_default ON public.branches FOR EACH ROW EXECUTE FUNCTION public.default_branch_keeps_agreement('bookings_branch_of_post', 'филиал записи не совпадает с филиалом её поста', 'EXISTS (SELECT 1 FROM posts p WHERE p.id = r.post_id AND (r.branch_id IS NULL OR coalesce(p.branch_id, (SELECT d.id FROM branches d WHERE d.org_id = p.org_id AND d.is_default)) IS DISTINCT FROM r.branch_id))');

CREATE TRIGGER bookings_branch_of_post_on_posts AFTER UPDATE OF branch_id ON public.posts FOR EACH ROW EXECUTE FUNCTION public.parent_keeps_agreement('bookings_branch_of_post', 'филиал записи не совпадает с филиалом её поста', 'bookings', 'post_id', 'EXISTS (SELECT 1 FROM posts p WHERE p.id = r.post_id AND (r.branch_id IS NULL OR coalesce(p.branch_id, (SELECT d.id FROM branches d WHERE d.org_id = p.org_id AND d.is_default)) IS DISTINCT FROM r.branch_id))', 'branch_id');

CREATE TRIGGER bookings_org_id_immutable BEFORE UPDATE OF org_id ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER bookings_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, branch_id, client_id, master_id, order_id, post_id, vehicle_id ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('branch_id', 'SELECT org_id FROM branches WHERE id = $1', 'client_id', 'SELECT org_id FROM clients WHERE id = $1', 'master_id', 'SELECT org_id FROM users WHERE id = $1', 'order_id', 'SELECT org_id FROM orders WHERE id = $1', 'post_id', 'SELECT org_id FROM posts WHERE id = $1', 'vehicle_id', 'SELECT org_id FROM vehicles WHERE id = $1');

CREATE TRIGGER bookings_vehicle_of_client AFTER INSERT OR UPDATE OF client_id, vehicle_id ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.row_agrees_within_org('машина записи принадлежит другому клиенту', 'vehicles', 'vehicle_id', 'r.client_id IS NOT NULL AND EXISTS (SELECT 1 FROM vehicles p WHERE p.id = r.vehicle_id AND p.client_id <> r.client_id)');

CREATE TRIGGER bookings_vehicle_of_client_on_vehicles AFTER UPDATE OF client_id ON public.vehicles FOR EACH ROW EXECUTE FUNCTION public.parent_keeps_agreement('bookings_vehicle_of_client', 'машина записи принадлежит другому клиенту', 'bookings', 'vehicle_id', 'r.client_id IS NOT NULL AND EXISTS (SELECT 1 FROM vehicles p WHERE p.id = r.vehicle_id AND p.client_id <> r.client_id)', 'client_id');

CREATE TRIGGER bookings_vehicle_of_order AFTER INSERT OR UPDATE OF order_id, vehicle_id ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.row_agrees_within_org('машина записи не совпадает с машиной её заказа', 'orders', 'order_id', 'r.order_id IS NOT NULL AND EXISTS (SELECT 1 FROM orders p WHERE p.id = r.order_id AND p.vehicle_id IS DISTINCT FROM r.vehicle_id)');

CREATE TRIGGER bookings_vehicle_of_order_on_orders AFTER UPDATE OF vehicle_id ON public.orders FOR EACH ROW EXECUTE FUNCTION public.parent_keeps_agreement('bookings_vehicle_of_order', 'машина записи не совпадает с машиной её заказа', 'bookings', 'order_id', 'r.order_id IS NOT NULL AND EXISTS (SELECT 1 FROM orders p WHERE p.id = r.order_id AND p.vehicle_id IS DISTINCT FROM r.vehicle_id)', 'vehicle_id');

CREATE TRIGGER branches_org_id_immutable BEFORE UPDATE OF org_id ON public.branches FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER clients_org_id_immutable BEFORE UPDATE OF org_id ON public.clients FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER gate_passes_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, booking_id ON public.gate_passes FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('booking_id', 'SELECT org_id FROM bookings WHERE id = $1');

CREATE TRIGGER included_wash_pay_freeze BEFORE DELETE OR UPDATE ON public.included_wash_pay FOR EACH ROW EXECUTE FUNCTION public.included_wash_immutable();

CREATE TRIGGER included_wash_tariffs_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, service_id ON public.included_wash_tariffs FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('service_id', 'SELECT org_id FROM services WHERE id = $1');

CREATE TRIGGER included_washes_freeze BEFORE DELETE OR UPDATE ON public.included_washes FOR EACH ROW EXECUTE FUNCTION public.included_wash_immutable();

CREATE TRIGGER included_washes_org_id_immutable BEFORE UPDATE OF org_id ON public.included_washes FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER included_washes_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, order_id, wash_service_id, qualifying_service_id, master_id, actor_id ON public.included_washes FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('order_id', 'SELECT org_id FROM orders WHERE id = $1', 'wash_service_id', 'SELECT org_id FROM services WHERE id = $1', 'qualifying_service_id', 'SELECT org_id FROM services WHERE id = $1', 'master_id', 'SELECT org_id FROM users WHERE id = $1', 'actor_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER invoice_lines_parents_agree BEFORE INSERT OR UPDATE OF invoice_id, order_id ON public.invoice_lines FOR EACH ROW EXECUTE FUNCTION public.row_parents_agree('invoice_id', 'SELECT org_id FROM invoices WHERE id = $1', 'order_id', 'SELECT org_id FROM orders WHERE id = $1');

CREATE TRIGGER invoices_org_id_immutable BEFORE UPDATE OF org_id ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER invoices_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, client_id ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('client_id', 'SELECT org_id FROM clients WHERE id = $1');

CREATE TRIGGER loyalty_entries_org_id_immutable BEFORE UPDATE OF org_id ON public.loyalty_entries FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER loyalty_entries_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, client_id, order_id, actor_id, grant_id ON public.loyalty_entries FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('client_id', 'SELECT org_id FROM clients WHERE id = $1', 'order_id', 'SELECT org_id FROM orders WHERE id = $1', 'actor_id', 'SELECT org_id FROM users WHERE id = $1', 'grant_id', 'SELECT org_id FROM loyalty_entries WHERE id = $1::bigint');

CREATE TRIGGER loyalty_entries_validate BEFORE INSERT OR DELETE OR UPDATE ON public.loyalty_entries FOR EACH ROW EXECUTE FUNCTION public.loyalty_entry_check();

CREATE TRIGGER master_rates_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, user_id ON public.master_rates FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER master_skills_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, service_id, user_id ON public.master_skills FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('service_id', 'SELECT org_id FROM services WHERE id = $1', 'user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER materials_org_id_immutable BEFORE UPDATE OF org_id ON public.materials FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER materials_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, default_supplier_id, ordered_by_id, photo_id ON public.materials FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('default_supplier_id', 'SELECT org_id FROM suppliers WHERE id = $1', 'ordered_by_id', 'SELECT org_id FROM users WHERE id = $1', 'photo_id', 'SELECT org_id FROM photos WHERE id = $1');

CREATE TRIGGER order_expenses_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, order_id, user_id, created_by_id ON public.order_expenses FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('order_id', 'SELECT org_id FROM orders WHERE id = $1', 'user_id', 'SELECT org_id FROM users WHERE id = $1', 'created_by_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER order_item_masters_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, order_item_id, user_id ON public.order_item_masters FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('order_item_id', 'SELECT o.org_id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = $1', 'user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER order_items_master_id_same_org BEFORE INSERT OR UPDATE OF order_id, master_id ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.order_item_master_same_org();

CREATE TRIGGER order_items_parents_agree BEFORE INSERT OR UPDATE OF order_id, service_id, bundle_id, booking_id ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.row_parents_agree('order_id', 'SELECT org_id FROM orders WHERE id = $1', 'service_id', 'SELECT org_id FROM services WHERE id = $1', 'bundle_id', 'SELECT org_id FROM service_bundles WHERE id = $1', 'booking_id', 'SELECT org_id FROM bookings WHERE id = $1');

CREATE TRIGGER order_items_stays_in_org BEFORE UPDATE OF order_id ON public.order_items FOR EACH ROW EXECUTE FUNCTION public.parent_stays_in_org('order_id', 'SELECT org_id FROM orders WHERE id = $1');

CREATE TRIGGER order_materials_parents_agree BEFORE INSERT OR UPDATE OF order_id, material_id ON public.order_materials FOR EACH ROW EXECUTE FUNCTION public.row_parents_agree('order_id', 'SELECT org_id FROM orders WHERE id = $1', 'material_id', 'SELECT org_id FROM materials WHERE id = $1');

CREATE TRIGGER orders_org_id_immutable BEFORE UPDATE OF org_id ON public.orders FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER orders_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, branch_id, client_id, master_id, vehicle_id ON public.orders FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('branch_id', 'SELECT org_id FROM branches WHERE id = $1', 'client_id', 'SELECT org_id FROM clients WHERE id = $1', 'master_id', 'SELECT org_id FROM users WHERE id = $1', 'vehicle_id', 'SELECT org_id FROM vehicles WHERE id = $1');

CREATE TRIGGER orders_vehicle_of_client AFTER INSERT OR UPDATE OF client_id, vehicle_id ON public.orders FOR EACH ROW EXECUTE FUNCTION public.row_agrees_within_org('машина заказа принадлежит другому клиенту', 'vehicles', 'vehicle_id', 'EXISTS (SELECT 1 FROM vehicles p WHERE p.id = r.vehicle_id AND p.client_id <> r.client_id)');

CREATE TRIGGER orders_vehicle_of_client_on_vehicles AFTER UPDATE OF client_id ON public.vehicles FOR EACH ROW EXECUTE FUNCTION public.parent_keeps_agreement('orders_vehicle_of_client', 'машина заказа принадлежит другому клиенту', 'orders', 'vehicle_id', 'EXISTS (SELECT 1 FROM vehicles p WHERE p.id = r.vehicle_id AND p.client_id <> r.client_id)', 'client_id');

CREATE TRIGGER payments_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, invoice_id, order_id ON public.payments FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('invoice_id', 'SELECT org_id FROM invoices WHERE id = $1', 'order_id', 'SELECT org_id FROM orders WHERE id = $1');

CREATE TRIGGER payouts_org_id_immutable BEFORE UPDATE OF org_id ON public.payouts FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER payouts_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, user_id ON public.payouts FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER payroll_adjustments_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, order_id, payout_id, user_id ON public.payroll_adjustments FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('order_id', 'SELECT org_id FROM orders WHERE id = $1', 'payout_id', 'SELECT org_id FROM payouts WHERE id = $1', 'user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER payroll_profiles_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, user_id ON public.payroll_profiles FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER payroll_reviews_org_id_immutable BEFORE UPDATE OF org_id ON public.payroll_reviews FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER payroll_reviews_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, actor_id, excluded_item_id ON public.payroll_reviews FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('actor_id', 'SELECT org_id FROM users WHERE id = $1', 'excluded_item_id', 'SELECT o.org_id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.id = $1');

CREATE TRIGGER photos_org_id_immutable BEFORE UPDATE OF org_id ON public.photos FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER photos_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, act_id, defect_id, order_id ON public.photos FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('act_id', 'SELECT org_id FROM acceptance_acts WHERE id = $1', 'defect_id', 'SELECT a.org_id FROM vehicle_defects d JOIN acceptance_acts a ON a.id = d.act_id WHERE d.id = $1', 'order_id', 'SELECT org_id FROM orders WHERE id = $1');

CREATE TRIGGER posts_org_id_immutable BEFORE UPDATE OF org_id ON public.posts FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER posts_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, branch_id ON public.posts FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('branch_id', 'SELECT org_id FROM branches WHERE id = $1');

CREATE TRIGGER service_bundle_items_parents_agree BEFORE INSERT OR UPDATE OF bundle_id, service_id ON public.service_bundle_items FOR EACH ROW EXECUTE FUNCTION public.row_parents_agree('bundle_id', 'SELECT org_id FROM service_bundles WHERE id = $1', 'service_id', 'SELECT org_id FROM services WHERE id = $1');

CREATE TRIGGER service_bundle_items_stays_in_org BEFORE UPDATE OF bundle_id ON public.service_bundle_items FOR EACH ROW EXECUTE FUNCTION public.parent_stays_in_org('bundle_id', 'SELECT org_id FROM service_bundles WHERE id = $1');

CREATE TRIGGER service_bundles_org_id_immutable BEFORE UPDATE OF org_id ON public.service_bundles FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER service_materials_parents_agree BEFORE INSERT OR UPDATE OF service_id, material_id ON public.service_materials FOR EACH ROW EXECUTE FUNCTION public.row_parents_agree('service_id', 'SELECT org_id FROM services WHERE id = $1', 'material_id', 'SELECT org_id FROM materials WHERE id = $1');

CREATE TRIGGER services_org_id_immutable BEFORE UPDATE OF org_id ON public.services FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER stock_count_lines_parents_agree BEFORE INSERT OR UPDATE OF count_id, material_id ON public.stock_count_lines FOR EACH ROW EXECUTE FUNCTION public.row_parents_agree('count_id', 'SELECT org_id FROM stock_counts WHERE id = $1', 'material_id', 'SELECT org_id FROM materials WHERE id = $1');

CREATE TRIGGER stock_counts_org_id_immutable BEFORE UPDATE OF org_id ON public.stock_counts FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER stock_counts_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, user_id ON public.stock_counts FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('user_id', 'SELECT org_id FROM users WHERE id = $1');

CREATE TRIGGER stock_moves_corrects_in_move AFTER INSERT OR UPDATE OF material_id, corrects_move_id ON public.stock_moves FOR EACH ROW EXECUTE FUNCTION public.row_agrees_within_org('корректируемое движение — не приход этого же материала', 'stock_moves', 'corrects_move_id', 'EXISTS (SELECT 1 FROM stock_moves p WHERE p.id = r.corrects_move_id AND (p.material_id <> r.material_id OR p.type <> ''IN''))');

CREATE TRIGGER stock_moves_corrects_in_move_on_stock_moves AFTER UPDATE OF material_id, type ON public.stock_moves FOR EACH ROW EXECUTE FUNCTION public.parent_keeps_agreement('stock_moves_corrects_in_move', 'корректируемое движение — не приход этого же материала', 'stock_moves', 'corrects_move_id', 'EXISTS (SELECT 1 FROM stock_moves p WHERE p.id = r.corrects_move_id AND (p.material_id <> r.material_id OR p.type <> ''IN''))', 'material_id,type');

CREATE TRIGGER stock_moves_legal_entity_of_supplier AFTER INSERT OR UPDATE OF supplier_id, legal_entity_id ON public.stock_moves FOR EACH ROW EXECUTE FUNCTION public.row_agrees_within_org('юрлицо движения принадлежит другому поставщику или поставщик не указан', 'supplier_legal_entities', 'legal_entity_id', 'EXISTS (SELECT 1 FROM supplier_legal_entities p WHERE p.id = r.legal_entity_id AND p.supplier_id IS DISTINCT FROM r.supplier_id)');

CREATE TRIGGER stock_moves_legal_entity_of_supplier_on_supplier_legal_entities AFTER UPDATE OF supplier_id ON public.supplier_legal_entities FOR EACH ROW EXECUTE FUNCTION public.parent_keeps_agreement('stock_moves_legal_entity_of_supplier', 'юрлицо движения принадлежит другому поставщику или поставщик не указан', 'stock_moves', 'legal_entity_id', 'EXISTS (SELECT 1 FROM supplier_legal_entities p WHERE p.id = r.legal_entity_id AND p.supplier_id IS DISTINCT FROM r.supplier_id)', 'supplier_id');

CREATE TRIGGER stock_moves_parents_agree BEFORE INSERT OR UPDATE OF material_id, order_id, supplier_id, legal_entity_id, corrects_move_id, count_id ON public.stock_moves FOR EACH ROW EXECUTE FUNCTION public.row_parents_agree('material_id', 'SELECT org_id FROM materials WHERE id = $1', 'order_id', 'SELECT org_id FROM orders WHERE id = $1', 'supplier_id', 'SELECT org_id FROM suppliers WHERE id = $1', 'legal_entity_id', 'SELECT org_id FROM supplier_legal_entities WHERE id = $1', 'corrects_move_id', 'SELECT m.org_id FROM stock_moves s JOIN materials m ON m.id = s.material_id WHERE s.id = $1', 'count_id', 'SELECT org_id FROM stock_counts WHERE id = $1');

CREATE TRIGGER stock_moves_stays_in_org BEFORE UPDATE OF material_id ON public.stock_moves FOR EACH ROW EXECUTE FUNCTION public.parent_stays_in_org('material_id', 'SELECT org_id FROM materials WHERE id = $1');

CREATE TRIGGER supplier_legal_entities_org_id_immutable BEFORE UPDATE OF org_id ON public.supplier_legal_entities FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER supplier_legal_entities_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, supplier_id ON public.supplier_legal_entities FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('supplier_id', 'SELECT org_id FROM suppliers WHERE id = $1');

CREATE TRIGGER supplier_payments_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, supplier_id ON public.supplier_payments FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('supplier_id', 'SELECT org_id FROM suppliers WHERE id = $1');

CREATE TRIGGER suppliers_org_id_immutable BEFORE UPDATE OF org_id ON public.suppliers FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER users_org_id_immutable BEFORE UPDATE OF org_id ON public.users FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER users_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, branch_id, photo_id ON public.users FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('branch_id', 'SELECT org_id FROM branches WHERE id = $1', 'photo_id', 'SELECT org_id FROM photos WHERE id = $1');

CREATE TRIGGER vehicle_defects_freeze BEFORE INSERT OR DELETE OR UPDATE ON public.vehicle_defects FOR EACH ROW EXECUTE FUNCTION public.acceptance_act_child_freeze();

CREATE TRIGGER vehicle_defects_stays_in_org BEFORE UPDATE OF act_id ON public.vehicle_defects FOR EACH ROW EXECUTE FUNCTION public.parent_stays_in_org('act_id', 'SELECT org_id FROM acceptance_acts WHERE id = $1');

CREATE TRIGGER vehicles_org_id_immutable BEFORE UPDATE OF org_id ON public.vehicles FOR EACH ROW EXECUTE FUNCTION public.org_id_immutable();

CREATE TRIGGER vehicles_org_matches_parents BEFORE INSERT OR UPDATE OF org_id, client_id ON public.vehicles FOR EACH ROW EXECUTE FUNCTION public.row_org_matches_parents('client_id', 'SELECT org_id FROM clients WHERE id = $1');

ALTER TABLE ONLY public.absences
    ADD CONSTRAINT absences_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.absences
    ADD CONSTRAINT absences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.acceptance_act_lines
    ADD CONSTRAINT acceptance_act_lines_act_id_fkey FOREIGN KEY (act_id) REFERENCES public.acceptance_acts(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.acceptance_act_views
    ADD CONSTRAINT acceptance_act_views_act_id_fkey FOREIGN KEY (act_id) REFERENCES public.acceptance_acts(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.acceptance_acts
    ADD CONSTRAINT acceptance_acts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.acceptance_acts
    ADD CONSTRAINT acceptance_acts_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.acceptance_acts
    ADD CONSTRAINT acceptance_acts_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.acceptance_acts
    ADD CONSTRAINT acceptance_acts_signature_media_id_fkey FOREIGN KEY (signature_media_id) REFERENCES public.photos(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.acceptance_acts
    ADD CONSTRAINT acceptance_acts_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.activity_log
    ADD CONSTRAINT activity_log_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.activity_log
    ADD CONSTRAINT activity_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.admin_intakes
    ADD CONSTRAINT admin_intakes_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.admin_intakes
    ADD CONSTRAINT admin_intakes_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.admin_intakes
    ADD CONSTRAINT admin_intakes_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.admin_intakes
    ADD CONSTRAINT admin_intakes_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.admin_shifts
    ADD CONSTRAINT admin_shifts_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.admin_shifts
    ADD CONSTRAINT admin_shifts_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.booking_service_prices
    ADD CONSTRAINT booking_service_prices_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.booking_service_prices
    ADD CONSTRAINT booking_service_prices_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_master_id_fkey FOREIGN KEY (master_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.posts(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.bookings
    ADD CONSTRAINT bookings_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.branches
    ADD CONSTRAINT branches_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.gate_passes
    ADD CONSTRAINT gate_passes_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.gate_passes
    ADD CONSTRAINT gate_passes_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.included_wash_pay
    ADD CONSTRAINT included_wash_pay_order_id_stage_fkey FOREIGN KEY (order_id, stage) REFERENCES public.included_washes(order_id, stage) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.included_wash_tariffs
    ADD CONSTRAINT included_wash_tariffs_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.included_wash_tariffs
    ADD CONSTRAINT included_wash_tariffs_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.included_washes
    ADD CONSTRAINT included_washes_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.included_washes
    ADD CONSTRAINT included_washes_master_id_fkey FOREIGN KEY (master_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.included_washes
    ADD CONSTRAINT included_washes_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.included_washes
    ADD CONSTRAINT included_washes_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.included_washes
    ADD CONSTRAINT included_washes_qualifying_service_id_fkey FOREIGN KEY (qualifying_service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.included_washes
    ADD CONSTRAINT included_washes_wash_service_id_fkey FOREIGN KEY (wash_service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.invoice_lines
    ADD CONSTRAINT invoice_lines_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.invoice_lines
    ADD CONSTRAINT invoice_lines_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.loyalty_entries
    ADD CONSTRAINT loyalty_entries_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.loyalty_entries
    ADD CONSTRAINT loyalty_entries_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.loyalty_entries
    ADD CONSTRAINT loyalty_entries_grant_id_client_id_fkey FOREIGN KEY (grant_id, client_id) REFERENCES public.loyalty_entries(id, client_id) ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE ONLY public.loyalty_entries
    ADD CONSTRAINT loyalty_entries_order_id_client_id_fkey FOREIGN KEY (order_id, client_id) REFERENCES public.orders(id, client_id) ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE ONLY public.loyalty_entries
    ADD CONSTRAINT loyalty_entries_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.master_rates
    ADD CONSTRAINT master_rates_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.master_rates
    ADD CONSTRAINT master_rates_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.master_skills
    ADD CONSTRAINT master_skills_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.master_skills
    ADD CONSTRAINT master_skills_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.master_skills
    ADD CONSTRAINT master_skills_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_default_supplier_id_fkey FOREIGN KEY (default_supplier_id) REFERENCES public.suppliers(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_ordered_by_id_fkey FOREIGN KEY (ordered_by_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.materials
    ADD CONSTRAINT materials_photo_id_fkey FOREIGN KEY (photo_id) REFERENCES public.photos(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.order_expenses
    ADD CONSTRAINT order_expenses_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_expenses
    ADD CONSTRAINT order_expenses_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.order_expenses
    ADD CONSTRAINT order_expenses_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_expenses
    ADD CONSTRAINT order_expenses_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_item_masters
    ADD CONSTRAINT order_item_masters_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.order_item_masters
    ADD CONSTRAINT order_item_masters_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_item_masters
    ADD CONSTRAINT order_item_masters_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_bundle_id_fkey FOREIGN KEY (bundle_id) REFERENCES public.service_bundles(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_master_id_fkey FOREIGN KEY (master_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_materials
    ADD CONSTRAINT order_materials_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.materials(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_materials
    ADD CONSTRAINT order_materials_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_master_id_fkey FOREIGN KEY (master_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.vehicles(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.org_settings
    ADD CONSTRAINT org_settings_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.org_tax_profiles
    ADD CONSTRAINT org_tax_profiles_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.invoices(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payouts
    ADD CONSTRAINT payouts_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payouts
    ADD CONSTRAINT payouts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payroll_adjustments
    ADD CONSTRAINT payroll_adjustments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.payroll_adjustments
    ADD CONSTRAINT payroll_adjustments_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payroll_adjustments
    ADD CONSTRAINT payroll_adjustments_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.payouts(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.payroll_adjustments
    ADD CONSTRAINT payroll_adjustments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payroll_profiles
    ADD CONSTRAINT payroll_profiles_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payroll_profiles
    ADD CONSTRAINT payroll_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payroll_reviews
    ADD CONSTRAINT payroll_reviews_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payroll_reviews
    ADD CONSTRAINT payroll_reviews_excluded_item_id_fkey FOREIGN KEY (excluded_item_id) REFERENCES public.order_items(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.payroll_reviews
    ADD CONSTRAINT payroll_reviews_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.photos
    ADD CONSTRAINT photos_act_id_fkey FOREIGN KEY (act_id) REFERENCES public.acceptance_acts(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.photos
    ADD CONSTRAINT photos_defect_id_fkey FOREIGN KEY (defect_id) REFERENCES public.vehicle_defects(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.photos
    ADD CONSTRAINT photos_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.photos
    ADD CONSTRAINT photos_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.service_bundle_item_prices
    ADD CONSTRAINT service_bundle_item_prices_bundle_item_id_fkey FOREIGN KEY (bundle_item_id) REFERENCES public.service_bundle_items(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.service_bundle_items
    ADD CONSTRAINT service_bundle_items_bundle_id_fkey FOREIGN KEY (bundle_id) REFERENCES public.service_bundles(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.service_bundle_items
    ADD CONSTRAINT service_bundle_items_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.service_bundles
    ADD CONSTRAINT service_bundles_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.service_materials
    ADD CONSTRAINT service_materials_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.materials(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.service_materials
    ADD CONSTRAINT service_materials_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.service_prices
    ADD CONSTRAINT service_prices_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.services(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.stock_count_lines
    ADD CONSTRAINT stock_count_lines_count_id_fkey FOREIGN KEY (count_id) REFERENCES public.stock_counts(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.stock_count_lines
    ADD CONSTRAINT stock_count_lines_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.materials(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.stock_counts
    ADD CONSTRAINT stock_counts_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.stock_counts
    ADD CONSTRAINT stock_counts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.stock_moves
    ADD CONSTRAINT stock_moves_corrects_move_id_fkey FOREIGN KEY (corrects_move_id) REFERENCES public.stock_moves(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.stock_moves
    ADD CONSTRAINT stock_moves_count_id_fkey FOREIGN KEY (count_id) REFERENCES public.stock_counts(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.stock_moves
    ADD CONSTRAINT stock_moves_legal_entity_id_fkey FOREIGN KEY (legal_entity_id) REFERENCES public.supplier_legal_entities(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.stock_moves
    ADD CONSTRAINT stock_moves_material_id_fkey FOREIGN KEY (material_id) REFERENCES public.materials(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.stock_moves
    ADD CONSTRAINT stock_moves_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.stock_moves
    ADD CONSTRAINT stock_moves_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.supplier_legal_entities
    ADD CONSTRAINT supplier_legal_entities_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.supplier_legal_entities
    ADD CONSTRAINT supplier_legal_entities_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_payments
    ADD CONSTRAINT supplier_payments_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.supplier_payments
    ADD CONSTRAINT supplier_payments_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.suppliers
    ADD CONSTRAINT suppliers_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.branches(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_photo_id_fkey FOREIGN KEY (photo_id) REFERENCES public.photos(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.vehicle_defects
    ADD CONSTRAINT vehicle_defects_act_id_fkey FOREIGN KEY (act_id) REFERENCES public.acceptance_acts(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE ONLY public.vehicles
    ADD CONSTRAINT vehicles_org_id_fkey FOREIGN KEY (org_id) REFERENCES public.orgs(id) ON UPDATE CASCADE ON DELETE RESTRICT;

