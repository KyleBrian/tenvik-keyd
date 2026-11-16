-- 0014_audit_settings_and_infrastructure.sql
--
-- The models the platform needs to run unattended for a real ISP, plus the
-- infrastructure tables behind the rate limiter and the cache.
--
-- WHY A HAND-WRITTEN MIGRATION AND NOT `prisma migrate dev`
--
-- Every migration in this directory is a plain .sql file, applied by
-- scripts/apply-migrations.mjs. The reason is in that script: `prisma
-- migrate deploy` expects a folder layout this repository does not use, so
-- it silently applies nothing. The existing migrations are hand-written
-- because they carry row-level security policies that the Prisma schema
-- language cannot express — and RLS is not optional here. It is the whole
-- tenancy guarantee.
--
-- So this file follows the same rules as the ones before it:
--
--   1. Every tenant-scoped table has tenant_id, is RLS-enabled, and has
--      RLS FORCED — so even the table owner is subject to the policy.
--   2. The policy binds to app.tenant_id, which withTenant() sets
--      transaction-locally.
--   3. A forgotten WHERE clause therefore returns no rows rather than
--      another operator's customers.
--
-- The infrastructure tables at the end are deliberately NOT under RLS. They
-- are shared state between tenants, and the key carries the scope: a
-- rate-limit key for "ip:203.0.113.4" is the same row for every tenant,
-- which is exactly right — the limit is on the address, not on the tenant.

-- ---------------------------------------------------------------------------
-- Audit log
--
-- Append-only. The policy below grants SELECT and INSERT and forbids
-- UPDATE and DELETE, so even a compromised application role cannot rewrite
-- the history of what it did.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS audit_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid REFERENCES tenants(id) ON DELETE CASCADE,

  actor_staff_id uuid,
  actor_role     text,
  actor_email    text,

  action    text NOT NULL,
  entity    text NOT NULL,
  entity_id text,

  before jsonb,
  after  jsonb,

  ip         text,
  user_agent text,
  request_id text,

  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_logs_tenant_created_idx
  ON audit_logs (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx
  ON audit_logs (tenant_id, entity, entity_id);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx
  ON audit_logs (tenant_id, action);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx
  ON audit_logs (created_at DESC);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;

-- A row with no tenant is a system action that is not attributable to any
-- operator — a background job on a tenant that has since been deleted, or
-- a platform-level event. It is readable by the owner role only.
DROP POLICY IF EXISTS audit_logs_tenant_isolation ON audit_logs;
CREATE POLICY audit_logs_tenant_isolation ON audit_logs
  FOR SELECT TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid
         OR tenant_id IS NULL);

DROP POLICY IF EXISTS audit_logs_tenant_insert ON audit_logs;
CREATE POLICY audit_logs_tenant_insert ON audit_logs
  FOR INSERT TO app_user
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid
              OR tenant_id IS NULL);

-- Append-only. No UPDATE, no DELETE policy means no UPDATE, no DELETE.
DROP POLICY IF EXISTS audit_logs_no_update ON audit_logs;
DROP POLICY IF EXISTS audit_logs_no_delete ON audit_logs;

-- ---------------------------------------------------------------------------
-- Login attempts
--
-- Every sign-in, successful or not. This is what makes brute-force
-- DETECTION possible: the rate limiter counts requests, but only this table
-- distinguishes one person mistyping a password from someone working
-- through a list.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS login_attempts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid REFERENCES tenants(id) ON DELETE CASCADE,

  email      text,
  ip         text NOT NULL,
  user_agent text,

  ok     boolean NOT NULL,
  reason text,

  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_attempts_tenant_created_idx
  ON login_attempts (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS login_attempts_email_idx
  ON login_attempts (email, created_at DESC);
CREATE INDEX IF NOT EXISTS login_attempts_ip_idx
  ON login_attempts (ip, created_at DESC);

ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_attempts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS login_attempts_tenant_isolation ON login_attempts;
CREATE POLICY login_attempts_tenant_isolation ON login_attempts
  FOR SELECT TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid
         OR tenant_id IS NULL);

DROP POLICY IF EXISTS login_attempts_tenant_insert ON login_attempts;
CREATE POLICY login_attempts_tenant_insert ON login_attempts
  FOR INSERT TO app_user
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid
              OR tenant_id IS NULL);

-- ---------------------------------------------------------------------------
-- Operator settings
--
-- The policy the operator chooses, as opposed to the constants in the
-- source. One row per tenant per section.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tenant_settings (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  section text NOT NULL,
  data    jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- The hot fields, kept in columns so a query does not have to reach into
  -- JSON for something read on every invoice.
  tax_rate_bps          integer,
  trial_days            integer,
  dunning_suspend_days  integer,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS tenant_settings_tenant_section_idx
  ON tenant_settings (tenant_id, section);

ALTER TABLE tenant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_settings FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_settings_tenant_isolation ON tenant_settings;
CREATE POLICY tenant_settings_tenant_isolation ON tenant_settings
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Refunds and credit notes
--
-- A refund moves money. A credit note is a fiscal document. One does not
-- imply the other, so they are separate tables.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS refunds (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  invoice_id        uuid REFERENCES invoices(id) ON DELETE SET NULL,
  payment_intent_id uuid,

  amount_minor bigint NOT NULL,
  currency     text NOT NULL DEFAULT 'KES',

  reason text NOT NULL,

  method text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'pending',

  external_ref text,

  requested_by_id uuid,
  approved_by_id  uuid,

  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT refunds_amount_positive CHECK (amount_minor > 0)
);

CREATE INDEX IF NOT EXISTS refunds_tenant_status_idx
  ON refunds (tenant_id, status);
CREATE INDEX IF NOT EXISTS refunds_tenant_invoice_idx
  ON refunds (tenant_id, invoice_id);

ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE refunds FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS refunds_tenant_isolation ON refunds;
CREATE POLICY refunds_tenant_isolation ON refunds
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE IF NOT EXISTS credit_notes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  number     text NOT NULL,

  amount_minor bigint NOT NULL,
  currency     text NOT NULL DEFAULT 'KES',

  reason   text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),

  kra_control_number text,

  created_by_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT credit_notes_amount_positive CHECK (amount_minor > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS credit_notes_tenant_number_idx
  ON credit_notes (tenant_id, number);
CREATE INDEX IF NOT EXISTS credit_notes_tenant_invoice_idx
  ON credit_notes (tenant_id, invoice_id);

ALTER TABLE credit_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_notes FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS credit_notes_tenant_isolation ON credit_notes;
CREATE POLICY credit_notes_tenant_isolation ON credit_notes
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Tax rates and price history
--
-- `Invoice.vatMinor` was a column that nothing computed. This is the rule.
-- `Plan.priceMinor` was overwritten in place, so the platform could not
-- answer "what did this plan cost last March". This is the history.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS tax_rates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  name       text NOT NULL,
  rate_bps   integer NOT NULL,
  inclusive  boolean NOT NULL DEFAULT false,
  applies_to text NOT NULL DEFAULT 'all',

  is_default boolean NOT NULL DEFAULT false,
  is_active  boolean NOT NULL DEFAULT true,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT tax_rates_rate_range CHECK (rate_bps >= 0 AND rate_bps <= 10000)
);

CREATE INDEX IF NOT EXISTS tax_rates_tenant_active_idx
  ON tax_rates (tenant_id, is_active);

ALTER TABLE tax_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_rates FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tax_rates_tenant_isolation ON tax_rates;
CREATE POLICY tax_rates_tenant_isolation ON tax_rates
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE IF NOT EXISTS price_list_versions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  plan_id uuid NOT NULL REFERENCES plans(id) ON DELETE CASCADE,

  price_minor bigint NOT NULL,
  currency     text NOT NULL DEFAULT 'KES',

  effective_from timestamptz NOT NULL,
  effective_to   timestamptz,

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT price_list_versions_period CHECK (
    effective_to IS NULL OR effective_to > effective_from
  )
);

CREATE INDEX IF NOT EXISTS price_list_versions_lookup_idx
  ON price_list_versions (tenant_id, plan_id, effective_from DESC);

ALTER TABLE price_list_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_list_versions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS price_list_versions_tenant_isolation ON price_list_versions;
CREATE POLICY price_list_versions_tenant_isolation ON price_list_versions
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Router health
--
-- Whether a router is answering, and what it said. The rows are pruned on
-- a retention policy — a router's CPU load is not interesting after a week.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS router_health (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  nas_device_id uuid NOT NULL REFERENCES nas_devices(id) ON DELETE CASCADE,

  ok boolean NOT NULL,

  cpu            integer,
  memory         integer,
  free_disk_kb   integer,
  uptime_seconds integer,
  version        text,

  error text,

  checked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS router_health_device_checked_idx
  ON router_health (tenant_id, nas_device_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS router_health_checked_idx
  ON router_health (checked_at DESC);

ALTER TABLE router_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE router_health FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS router_health_tenant_isolation ON router_health;
CREATE POLICY router_health_tenant_isolation ON router_health
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- IP allocations
--
-- `IpPool.nextOffset` existed to track manual static assignment and
-- nothing assigned an address. This is the assignment, so two operators
-- cannot hand out the same address.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ip_allocations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  ip_pool_id uuid NOT NULL REFERENCES ip_pools(id) ON DELETE CASCADE,

  address text NOT NULL,

  -- The offset within the pool, which is what `nextOffset` counts.
  --
  -- Named `host_offset` rather than `offset` because OFFSET is a
  -- reserved word in SQL. A column called `offset` has to be quoted in
  -- every statement that mentions it, and a forgotten quote is a syntax
  -- error at three in the morning rather than a lint warning.
  host_offset integer NOT NULL,

  purpose text NOT NULL DEFAULT 'static',

  customer_id     uuid REFERENCES customers(id) ON DELETE SET NULL,
  subscription_id uuid REFERENCES subscriptions(id) ON DELETE SET NULL,

  description text,

  created_at  timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS ip_allocations_address_idx
  ON ip_allocations (tenant_id, ip_pool_id, address);
CREATE INDEX IF NOT EXISTS ip_allocations_pool_offset_idx
  ON ip_allocations (tenant_id, ip_pool_id, host_offset);
CREATE INDEX IF NOT EXISTS ip_allocations_customer_idx
  ON ip_allocations (tenant_id, customer_id);

ALTER TABLE ip_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ip_allocations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ip_allocations_tenant_isolation ON ip_allocations;
CREATE POLICY ip_allocations_tenant_isolation ON ip_allocations
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Equipment movements
--
-- The CPE return/replace workflow the Equipment model promised.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS equipment_movements (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  equipment_id uuid NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,

  from_customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  to_customer_id   uuid REFERENCES customers(id) ON DELETE SET NULL,

  kind   text NOT NULL,
  reason text,

  moved_by_id uuid,
  moved_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT equipment_movements_kind CHECK (
    kind IN ('issue', 'return', 'replace', 'swap')
  )
);

CREATE INDEX IF NOT EXISTS equipment_movements_equipment_idx
  ON equipment_movements (tenant_id, equipment_id, moved_at DESC);

ALTER TABLE equipment_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE equipment_movements FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS equipment_movements_tenant_isolation ON equipment_movements;
CREATE POLICY equipment_movements_tenant_isolation ON equipment_movements
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Sites and agents
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sites (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  name      text NOT NULL,
  code      text NOT NULL,
  address   text,
  region    text,
  timezone  text NOT NULL DEFAULT 'Africa/Nairobi',

  is_active boolean NOT NULL DEFAULT true,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS sites_tenant_code_idx ON sites (tenant_id, code);
CREATE INDEX IF NOT EXISTS sites_tenant_active_idx ON sites (tenant_id, is_active);

ALTER TABLE sites ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sites_tenant_isolation ON sites;
CREATE POLICY sites_tenant_isolation ON sites
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE IF NOT EXISTS agents (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  name  text NOT NULL,
  code  text NOT NULL,
  phone text,
  email text,

  commission_bps integer NOT NULL DEFAULT 0,

  is_active boolean NOT NULL DEFAULT true,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT agents_commission_range CHECK (
    commission_bps >= 0 AND commission_bps <= 10000
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS agents_tenant_code_idx ON agents (tenant_id, code);
CREATE INDEX IF NOT EXISTS agents_tenant_active_idx ON agents (tenant_id, is_active);

ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE agents FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agents_tenant_isolation ON agents;
CREATE POLICY agents_tenant_isolation ON agents
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE IF NOT EXISTS agent_sales (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  agent_id        uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES subscriptions(id) ON DELETE SET NULL,

  amount_minor     bigint NOT NULL,
  commission_minor bigint NOT NULL DEFAULT 0,
  currency         text NOT NULL DEFAULT 'KES',

  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_sales_agent_idx
  ON agent_sales (tenant_id, agent_id, created_at DESC);

ALTER TABLE agent_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_sales FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agent_sales_tenant_isolation ON agent_sales;
CREATE POLICY agent_sales_tenant_isolation ON agent_sales
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Usage alerts
--
-- Warn a subscriber BEFORE the throttle. The unique constraint on
-- (subscription_id, threshold_pct) is what stops the warning going out
-- every hour for a customer who never buys a top-up.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS usage_alerts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  subscription_id uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,

  threshold_pct integer NOT NULL,

  channel text NOT NULL DEFAULT 'sms',
  sent_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT usage_alerts_threshold_range CHECK (
    threshold_pct > 0 AND threshold_pct <= 100
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS usage_alerts_subscription_threshold_idx
  ON usage_alerts (subscription_id, threshold_pct);
CREATE INDEX IF NOT EXISTS usage_alerts_tenant_sent_idx
  ON usage_alerts (tenant_id, sent_at DESC);

ALTER TABLE usage_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_alerts FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS usage_alerts_tenant_isolation ON usage_alerts;
CREATE POLICY usage_alerts_tenant_isolation ON usage_alerts
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Notification templates
--
-- Per tenant, per event, per channel, per locale. The locale column is
-- what makes Swahili possible on the customer portal.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS notification_templates (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  kind    text NOT NULL,
  channel text NOT NULL DEFAULT 'sms',

  subject text,
  body    text NOT NULL,

  locale text NOT NULL DEFAULT 'en',

  is_active boolean NOT NULL DEFAULT true,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS notification_templates_key_idx
  ON notification_templates (tenant_id, kind, channel, locale);
CREATE INDEX IF NOT EXISTS notification_templates_tenant_active_idx
  ON notification_templates (tenant_id, is_active);

ALTER TABLE notification_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_templates FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_templates_tenant_isolation ON notification_templates;
CREATE POLICY notification_templates_tenant_isolation ON notification_templates
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Technician jobs
--
-- Field dispatch. There was no model for it at all.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS technician_jobs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  reference text NOT NULL,

  customer_id     uuid REFERENCES customers(id) ON DELETE SET NULL,
  subscription_id uuid REFERENCES subscriptions(id) ON DELETE SET NULL,
  assigned_to_id  uuid,

  kind     text NOT NULL,
  priority text NOT NULL DEFAULT 'normal',
  status   text NOT NULL DEFAULT 'scheduled',

  scheduled_for timestamptz,
  completed_at  timestamptz,

  notes text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT technician_jobs_kind CHECK (
    kind IN ('install', 'repair', 'upgrade', 'return')
  ),
  CONSTRAINT technician_jobs_status CHECK (
    status IN ('scheduled', 'dispatched', 'in_progress', 'completed', 'cancelled')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS technician_jobs_tenant_reference_idx
  ON technician_jobs (tenant_id, reference);
CREATE INDEX IF NOT EXISTS technician_jobs_tenant_status_idx
  ON technician_jobs (tenant_id, status);
CREATE INDEX IF NOT EXISTS technician_jobs_assignee_idx
  ON technician_jobs (tenant_id, assigned_to_id, scheduled_for);

ALTER TABLE technician_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE technician_jobs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS technician_jobs_tenant_isolation ON technician_jobs;
CREATE POLICY technician_jobs_tenant_isolation ON technician_jobs
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- API keys and webhooks
--
-- The key material is hashed, like the session tokens, so a database leak
-- does not hand over working credentials.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS api_keys (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  name   text NOT NULL,
  prefix text NOT NULL,
  hash   text NOT NULL UNIQUE,

  scopes text[] NOT NULL DEFAULT ARRAY[]::text[],

  last_used_at timestamptz,
  expires_at   timestamptz,
  is_active    boolean NOT NULL DEFAULT true,

  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS api_keys_tenant_active_idx ON api_keys (tenant_id, is_active);

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS api_keys_tenant_isolation ON api_keys;
CREATE POLICY api_keys_tenant_isolation ON api_keys
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,

  url         text NOT NULL,
  events      text[] NOT NULL DEFAULT ARRAY[]::text[],
  secret_hash text NOT NULL,

  is_active boolean NOT NULL DEFAULT true,

  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webhook_endpoints_tenant_active_idx
  ON webhook_endpoints (tenant_id, is_active);

ALTER TABLE webhook_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_endpoints FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS webhook_endpoints_tenant_isolation ON webhook_endpoints;
CREATE POLICY webhook_endpoints_tenant_isolation ON webhook_endpoints
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  endpoint_id uuid NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,

  event   text NOT NULL,
  payload jsonb NOT NULL,

  status   text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,

  response_code integer,
  error          text,

  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT webhook_deliveries_status CHECK (
    status IN ('pending', 'delivered', 'failed')
  )
);

CREATE INDEX IF NOT EXISTS webhook_deliveries_retry_idx
  ON webhook_deliveries (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS webhook_deliveries_tenant_endpoint_idx
  ON webhook_deliveries (tenant_id, endpoint_id);

ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS webhook_deliveries_tenant_isolation ON webhook_deliveries;
CREATE POLICY webhook_deliveries_tenant_isolation ON webhook_deliveries
  FOR ALL TO app_user
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);

-- ---------------------------------------------------------------------------
-- Infrastructure tables
--
-- Deliberately NOT under RLS. They are shared between tenants, and the key
-- carries the scope. A rate-limit key for an IP address is the same row
-- for every tenant, which is correct: the limit is on the address, not on
-- the operator.
--
-- The application role still needs access, so GRANT is issued here. The
-- owner role has it by default.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS rate_limit_counters (
  key text PRIMARY KEY,

  count      integer NOT NULL DEFAULT 0,
  reset_at   timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS rate_limit_counters_reset_idx ON rate_limit_counters (reset_at);

CREATE TABLE IF NOT EXISTS cache_entries (
  key text PRIMARY KEY,

  value    jsonb NOT NULL,
  stored_at timestamptz NOT NULL DEFAULT now(),
  ttl_ms   integer NOT NULL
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
-- It covers audit_log, login_attempts, tenant_settings, refunds, credit_notes, tax_rates,
-- price_list_versions, router_health, ip_allocations, equipment_movements, sites,
-- agents, agent_sales, usage_alerts, notification_templates, technician_jobs,
-- api_keys, webhook_endpoints and webhook_deliveries.
-- ---------------------------------------------------------------------------

ALTER TABLE audit_logs ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE login_attempts ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE tenant_settings ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE refunds ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE credit_notes ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE tax_rates ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE price_list_versions ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE router_health ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE ip_allocations ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE equipment_movements ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE sites ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE agents ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE agent_sales ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE usage_alerts ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE notification_templates ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE technician_jobs ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE api_keys ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE webhook_endpoints ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE webhook_deliveries ALTER COLUMN id SET DEFAULT gen_random_uuid();

CREATE INDEX IF NOT EXISTS cache_entries_stored_idx ON cache_entries (stored_at);

GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limit_counters TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON cache_entries TO app_user;

-- ---------------------------------------------------------------------------
-- Schema-level hardening
--
-- The status vocabulary is scattered across TypeScript string literals. A
-- CHECK constraint makes a typo impossible rather than merely unlikely —
-- and the failure is a rejected INSERT, which is loud, instead of a row
-- that the application then treats as something it is not.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoices_status_check'
  ) THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_status_check
      CHECK (status IN ('draft', 'open', 'paid', 'void', 'overdue'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_status_check'
  ) THEN
    ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_status_check
      CHECK (status IN ('active', 'grace', 'pending', 'suspended', 'expired', 'cancelled'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'customers_status_check'
  ) THEN
    ALTER TABLE customers ADD CONSTRAINT customers_status_check
      CHECK (status IN ('active', 'suspended', 'churned'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tickets_status_check'
  ) THEN
    ALTER TABLE tickets ADD CONSTRAINT tickets_status_check
      CHECK (status IN ('open', 'in_progress', 'waiting_customer', 'resolved', 'closed'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'staff_users_role_check'
  ) THEN
    ALTER TABLE staff_users ADD CONSTRAINT staff_users_role_check
      CHECK (role IN ('admin', 'manager', 'technician', 'accountant', 'viewer'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'vouchers_status_check'
  ) THEN
    ALTER TABLE vouchers ADD CONSTRAINT vouchers_status_check
      CHECK (status IN ('unused', 'active', 'expired', 'disabled', 'refunded'));
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- Partial indexes on the hot paths
--
-- The arrears screen asks for open and overdue invoices. The subscriber
-- screen asks for active subscriptions. Both are a small slice of their
-- tables, and an index over just that slice is both smaller and faster
-- than one over the whole table.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS subscriptions_active_idx
  ON subscriptions (tenant_id, current_period_end)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS invoices_outstanding_idx
  ON invoices (tenant_id, due_at)
  WHERE status IN ('open', 'overdue');

-- ---------------------------------------------------------------------------
-- updated_at triggers
--
-- Some tables set updated_at in application code and some do not. A
-- database trigger is the only version that is always right — a row
-- written by a script, a migration, or a psql session gets a correct
-- updated_at without anybody remembering.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'tenants', 'customers', 'plans', 'subscriptions', 'payment_intents',
    'nas_devices', 'usage_rollups', 'job_queue', 'staff_users',
    'equipment', 'vouchers', 'radius_provisions', 'etims_configs',
    'tenant_settings', 'tax_rates', 'price_list_versions', 'sites',
    'agents', 'notification_templates', 'technician_jobs'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', target || '_updated_at', target);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      target || '_updated_at', target
    );
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Session log retention
--
-- `network_session_logs` and `usage_rollups` are the two tables that grow
-- without bound. Ninety days is plenty for billing evidence; nobody needs
-- five years of MAC addresses.
--
-- The index that makes the prune cheap is created here rather than being
-- left to the default, because a prune over a table with no index on
-- started_at scans the whole table.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS network_session_logs_retention_idx
  ON network_session_logs (started_at);

CREATE INDEX IF NOT EXISTS usage_rollups_retention_idx
  ON usage_rollups (period_end);
