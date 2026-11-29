-- 0015_identity_and_sites.sql
--
-- Two changes that are really one change.
--
-- 1. THE PERSON BECOMES SEPARATE FROM THE ORGANISATION.
--
--    One email, several organisations. A consultant who runs three ISPs,
--    or a franchise owner with a group of companies, signs in once and
--    works across all of them.
--
-- 2. THE PLATFORM LEARNS ABOUT PLACES.
--
--    Westlands, Kisingi, Utawala. A router belongs to a site, and a
--    subscription is delivered from a site. That is what makes "the
--    service in Utawala is down" and "1,240 PPPoE clients in Westlands"
--    sentences the platform can say.
--
-- WHY THE MIGRATION IS CAREFUL ABOUT THE EXISTING STAFF ROWS
--
-- The staff_users table is the tenant-scoped authorisation record, and
-- every role check in the platform reads it. So it stays, and it stays
-- exactly where it is.
--
-- What changes is that a staff row can now point at an Identity. The
-- backfill below creates one Identity per distinct email and links the
-- staff rows to it — so a person who already worked for two ISPs
-- becomes one Identity with two staff rows and two memberships, without
-- their role, their sessions or their password changing.
--
-- The backfill is idempotent and safe to re-run.

-- ---------------------------------------------------------------------------
-- The identity
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS identities (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email      text NOT NULL UNIQUE,
  full_name  text NOT NULL,
  phone      text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS identities_email_idx ON identities (email);

-- ---------------------------------------------------------------------------
-- The membership
--
-- The explicit list of which organisations a person belongs to. It is
-- what the sign-in flow reads to decide where a person lands, and what
-- the organisation switcher lists.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tenant_memberships (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id  uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  -- The role in THIS organisation. Same vocabulary as the staff role,
  -- and kept in step with it.
  role   text NOT NULL DEFAULT 'viewer',
  -- active | disabled
  status text NOT NULL DEFAULT 'active',

  -- When the person last used this organisation. It decides where a
  -- sign-in lands when the person has more than one and does not pick.
  last_used_at timestamptz,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT tenant_memberships_role_check CHECK (
    role IN ('admin', 'manager', 'technician', 'accountant', 'viewer')
  ),
  CONSTRAINT tenant_memberships_status_check CHECK (
    status IN ('active', 'disabled')
  )
);

-- ---------------------------------------------------------------------------
-- The UUID default, set explicitly.
--
-- WHY THIS IS HERE AND NOT ONLY IN THE CREATE TABLE
--
-- `db:setup` runs `prisma db push` BEFORE the migrations, so on a fresh
-- install these tables already exist and the CREATE TABLE IF NOT EXISTS
-- above is a no-op. And Prisma implements `@default(uuid())` in the
-- CLIENT, not in the database — so the table `db push` created has no
-- database-level default at all.
--
-- Every raw INSERT below relies on that default. Without it the backfill
-- fails with a NOT NULL violation on the id, and the failure happens on
-- the first fresh install — which is the worst possible moment to find
-- out that the migration was never actually exercised.
--
-- Setting the default explicitly is idempotent and works either way:
-- whether the migration created the table or found it already there.
--
-- It covers identities and tenant_memberships.
-- ---------------------------------------------------------------------------

ALTER TABLE identities ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE tenant_memberships ALTER COLUMN id SET DEFAULT gen_random_uuid();

ALTER TABLE identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE identities FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS identities_read ON identities;
CREATE POLICY identities_read ON identities
  FOR SELECT TO app_user
  USING (true);

-- The WRITE policies, and why they are not tenant-scoped.
--
-- An identity is a GLOBAL record. One person, one row, and a row per
-- organisation they operate. A tenant-scoped policy on it would be
-- meaningless — the row belongs to no single tenant, and the person it
-- describes may be in three of them.
--
-- So the write is allowed, and the protection is elsewhere:
--
--   * The table holds no subscriber data, no billing data and no
--     credentials. A name, an email and a phone number.
--   * What the person may SEE is decided by tenant_memberships, which
--     IS tenant-scoped, and by the staff row, which is the
--     authorisation record.
--   * The email is the person's, and it is unique across the platform,
--     so a duplicate identity is a database error rather than a second
--     person.
--
-- WITHOUT THESE, REGISTRATION DOES NOT WORK AT ALL ON A REAL DEPLOYMENT.
--
-- Row-level security is ENABLED and FORCED here, so an INSERT needs a
-- policy that allows it. A table with only a SELECT policy rejects
-- every insert — and the application role is not a superuser, so it
-- does not get past it.
--
-- That failure was invisible in development, because the development
-- database grants the application role superuser rights, and a
-- superuser bypasses row-level security entirely. The registration
-- worked on the developer's machine and failed on the first production
-- install. Which is the worst way for it to break.
DROP POLICY IF EXISTS identities_insert ON identities;
CREATE POLICY identities_insert ON identities
  FOR INSERT TO app_user
  WITH CHECK (true);

DROP POLICY IF EXISTS identities_update ON identities;
CREATE POLICY identities_update ON identities
  FOR UPDATE TO app_user
  USING (true)
  WITH CHECK (true);

-- The deletion policy, for the same reason: an identity is removed when
-- the last organisation it belongs to goes away, and that happens in a
-- transaction whose tenant context is the organisation being removed.
DROP POLICY IF EXISTS identities_delete ON identities;
CREATE POLICY identities_delete ON identities
  FOR DELETE TO app_user
  USING (true);

-- The memberships are tenant-scoped: a caller may only see the
-- organisations they belong to.
ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_memberships FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_memberships_tenant_isolation ON tenant_memberships;
CREATE POLICY tenant_memberships_tenant_isolation ON tenant_memberships
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE UNIQUE INDEX IF NOT EXISTS tenant_memberships_identity_tenant_idx
  ON tenant_memberships (identity_id, tenant_id);
CREATE INDEX IF NOT EXISTS tenant_memberships_tenant_idx
  ON tenant_memberships (tenant_id);

-- The link from the staff row to the identity.
ALTER TABLE staff_users
  ADD COLUMN IF NOT EXISTS identity_id uuid
  REFERENCES identities(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS staff_users_identity_idx
  ON staff_users (identity_id);

-- ---------------------------------------------------------------------------
-- THE BACKFILL
--
-- One Identity per distinct email, and one membership per staff row.
--
-- The staff row's role and status are COPIED into the membership rather
-- than the other way round, because the staff row is what the platform
-- already reads. The membership is the explicit list; the staff row
-- stays the authorisation record.
--
-- The full name comes from the staff row that has one. A person with two
-- staff rows and two different spellings of their name keeps whichever
-- the first row carried — this is a backfill, not a merge.
-- ---------------------------------------------------------------------------

INSERT INTO identities (email, full_name, phone, created_at, updated_at)
SELECT
  lower(email) AS email,
  min(full_name) AS full_name,
  min(phone) AS phone,
  now(),
  now()
FROM staff_users
GROUP BY lower(email)
ON CONFLICT (email) DO NOTHING;

-- The link. The email is matched case-insensitively, because the staff
-- rows were written with whatever case the operator typed.
UPDATE staff_users s
   SET identity_id = i.id
  FROM identities i
 WHERE lower(s.email) = i.email
   AND s.identity_id IS NULL;

-- The membership. One per staff row, so a person who worked for two
-- ISPs gets two memberships and one identity.
--
-- IT RUNS INSIDE A DO BLOCK, ONE TENANT AT A TIME, AND THAT IS NOT A
-- STYLE CHOICE
--
-- The memberships table has a tenant-scoped policy: a caller may only
-- write rows for the tenant the transaction is scoped to. A migration
-- has no tenant — it is a platform-wide operation touching every
-- operator — so a single INSERT ... SELECT across all staff rows is
-- refused by the database.
--
-- The alternatives are all worse:
--
--   * Turning off the policy for the migration means the backfill runs
--     with no isolation at all, which is exactly the state the policies
--     exist to prevent.
--   * Making the policy exempt for a "migration" role means creating a
--     role that can write across every tenant, which is a standing
--     hole rather than a one-off.
--
-- So the loop sets the tenant context for each tenant in turn and
-- writes that tenant's rows as that tenant. The isolation is enforced
-- throughout the backfill, and the rows it writes are indistinguishable
-- from rows the application wrote.
--
-- The context is set with is_local = true, so it is transaction-local:
-- it is discarded when the transaction ends and cannot leak onto a
-- pooled connection.
DO $$
DECLARE
  target_tenant uuid;
BEGIN
  FOR target_tenant IN SELECT id FROM tenants LOOP
    PERFORM set_config('app.tenant_id', target_tenant::text, true);

    INSERT INTO tenant_memberships (
      identity_id, tenant_id, role, status, last_used_at, created_at, updated_at
    )
    SELECT
      s.identity_id,
      s.tenant_id,
      s.role,
      s.status,
      s.last_login_at,
      s.created_at,
      now()
    FROM staff_users s
    WHERE s.tenant_id = target_tenant
      AND s.identity_id IS NOT NULL
    ON CONFLICT (identity_id, tenant_id) DO UPDATE SET
      role = EXCLUDED.role,
      status = EXCLUDED.status,
      last_used_at = GREATEST(
        COALESCE(tenant_memberships.last_used_at, '-infinity'::timestamptz),
        COALESCE(EXCLUDED.last_used_at, '-infinity'::timestamptz)
      ),
      updated_at = now();
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Sites
--
-- The Site table was added in migration 0014. What is missing is the
-- LINK — which router serves which town, and which subscriber is served
-- from where.
--
-- Both are nullable, and that is deliberate. A router registered before
-- this migration still has to be monitored, and a subscription created
-- before it still has to be billed. The absence of a link means "not
-- attributed to a site yet", which is a state the console shows; it does
-- not mean "not monitored".
-- ---------------------------------------------------------------------------

ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS site_id uuid
  REFERENCES sites(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS nas_devices_site_idx ON nas_devices (site_id);

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS site_id uuid
  REFERENCES sites(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS subscriptions_site_access_idx
  ON subscriptions (tenant_id, site_id, access_type);

-- ---------------------------------------------------------------------------
-- The traffic counters
--
-- The router's cumulative interface counters. Cumulative, not a rate,
-- because the router reports counters and not rates — a rate is only
-- meaningful against the previous reading, and the health rows are kept
-- long enough for that difference to be computed.
-- ---------------------------------------------------------------------------

ALTER TABLE router_health
  ADD COLUMN IF NOT EXISTS rx_bytes bigint NOT NULL DEFAULT 0;
ALTER TABLE router_health
  ADD COLUMN IF NOT EXISTS tx_bytes bigint NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------------------
-- The site health rollup
--
-- "Which routers are off" is the question the operator asks about a
-- town. Answering it from the health rows means scanning them on every
-- page load, and the answer gets slower as the history grows.
--
-- So the CURRENT state of each router is written to the device row
-- itself, and the history stays in router_health for the graph. The
-- device row is the fast answer; the health table is the record.
-- ---------------------------------------------------------------------------

ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS health_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS health_checked_at timestamptz;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS health_error text;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS last_rx_bytes bigint NOT NULL DEFAULT 0;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS last_tx_bytes bigint NOT NULL DEFAULT 0;

-- The status vocabulary, enforced rather than hoped for.
--
--   unknown     the platform has not talked to this router yet
--   online      the last probe answered
--   offline     the last probe did not answer
--   degraded    the last probe answered, but reported a problem
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'nas_devices_health_status_check'
  ) THEN
    ALTER TABLE nas_devices ADD CONSTRAINT nas_devices_health_status_check
      CHECK (health_status IN ('unknown', 'online', 'offline', 'degraded'));
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- The row-level security policies for the new tables
--
-- The identities table is deliberately NOT tenant-scoped.
--
-- A person is not a property of an organisation, and the platform has to
-- be able to find the identity by email BEFORE it knows which tenant the
-- caller belongs to — that is the whole point of the sign-in flow. So
-- the identities table is readable by the application role, and the
-- memberships table is the tenant-scoped link that keeps the
-- authorisation decision where it belongs.
--
-- The identities table holds no subscriber data and no business data. It
-- holds a name, an email and a phone number for a person who is an
-- operator. The memberships table decides what that person can see.
-- ---------------------------------------------------------------------------



-- The staff_users table keeps its existing policy, which is the one
-- that lets sign-in look a person up by email before the tenant is
-- known. That exemption is deliberate and is documented in migration
-- 0010.
--
-- But the staff row now points at an identity, and the identity carries
-- a name and an email across every tenant the person belongs to. A
-- cross-tenant read of staff_users would therefore expose an identity's
-- email to another operator.
--
-- The email on the staff row is not sensitive — an operator's own email
-- address is on every invoice they send — but the AGGREGATION of it is.
-- So the staff row's email is what the sign-in flow reads, and the
-- sign-in flow is the ONE place that legitimately reads across tenants.
-- The existing exemption covers it.

-- ---------------------------------------------------------------------------
-- The indexes the site screens need
--
-- The site drill-down asks for: the routers at a site, the subscribers
-- served from it by access type, and the subscriptions due for renewal.
-- These are the indexes behind those three questions.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS subscriptions_site_status_idx
  ON subscriptions (site_id, status);

CREATE INDEX IF NOT EXISTS subscriptions_site_period_idx
  ON subscriptions (site_id, current_period_end);

-- The renewal screen filters by site AND by the end of the billing
-- period, in that order.
CREATE INDEX IF NOT EXISTS subscriptions_renewals_idx
  ON subscriptions (tenant_id, current_period_end)
  WHERE status IN ('active', 'grace', 'pending');
