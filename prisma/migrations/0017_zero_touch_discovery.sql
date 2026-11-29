-- 0017_zero_touch_discovery.sql
--
-- Finding the routers, instead of being told where they are.
--
-- WHAT WAS MISSING
--
-- Registering a router meant typing its address, its MAC and its name into
-- a form. The technician standing in front of the box knew all three, and
-- the platform made them write all three down, and the only feedback they
-- got for getting it wrong was a failure message.
--
-- The tables below are what let the platform find the router itself, keep
-- what it found, and adopt the device when the technician says "yes, that
-- one".
--
-- THE THREE TABLES
--
--   discovered_devices  What was found. One row per device, per operator,
--                       reduced by an identity key so that the same box
--                       seen by MNDP, by the ARP table, by the DHCP server
--                       and by a subnet sweep is still one row.
--   discovery_jobs      One record of one discovery run, with the
--                       diagnostics. "Nothing was found" and "the router
--                       refused the login" are different answers, and the
--                       run is where the difference is kept.
--   site_collectors     The agent that runs at a site the platform cannot
--                       reach, so a NATed or firewalled branch is not a
--                       branch the platform can never see.
--
-- AND THE COLUMNS ON nas_devices
--
-- The router record now carries what the platform learned about the
-- hardware — the MAC address, the model, the serial number, the RouterOS
-- version — instead of only what the operator typed. The MAC address in
-- particular is what makes adoption safe: it is the one identifier of a
-- router that does not change when it is re-addressed, so adopting a
-- router that is already registered updates it rather than registering it
-- twice.
--
-- EVERY STATEMENT IS ADDITIVE AND IDEMPOTENT
--
-- The file may be run against a database that already has these tables
-- (because `prisma db push` created them from the schema) and against one
-- that does not. Both are the same outcome.

-- ---------------------------------------------------------------------------
-- 1. The routers the platform found
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS discovered_devices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id       uuid REFERENCES sites(id) ON DELETE SET NULL,

  -- The canonical identity of the device. Unique per operator.
  identity_key  text NOT NULL,

  ip_address    text,
  mac_address   text,
  hostname      text,
  manufacturer  text,
  model         text,
  os_version    text,
  serial_number text,

  -- router | switch | access_point | phone | computer | printer | camera |
  -- nas | unknown
  device_type   text NOT NULL DEFAULT 'unknown',

  -- The vendor as the platform names it, when it knows.
  vendor        text,

  -- mndp | lldp | cdp | dhcp | arp | snmp | scan | manual | collector
  discovery_source text NOT NULL DEFAULT 'scan',
  discovery_sources text[] NOT NULL DEFAULT ARRAY[]::text[],

  -- Only the ports that actually answered are recorded. The platform does
  -- not publish a list of ports it believes might work.
  api_port      integer,
  api_protocol  text,
  web_port      integer,
  ssh_port      integer,
  open_ports    integer[] NOT NULL DEFAULT ARRAY[]::integer[],
  capabilities text[] NOT NULL DEFAULT ARRAY[]::text[],

  -- A credential offered at the moment of discovery, encrypted with the
  -- operator's key. Moved onto the router record at adoption and cleared
  -- from here.
  credential_username text,
  credential_password text,

  -- The SNMP community string, encrypted. An SNMP community is a
  -- credential, so it is stored like one and never returned.
  snmp_community text,

  -- discovered | adopting | adopted | unreachable | unsupported |
  -- duplicate | ignored
  status        text NOT NULL DEFAULT 'discovered',
  status_reason text,

  adopted_nas_device_id uuid REFERENCES nas_devices(id) ON DELETE SET NULL,
  adopted_at   timestamptz,

  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  last_probed_at timestamptz,

  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

-- One device per operator, whatever found it.
CREATE UNIQUE INDEX IF NOT EXISTS discovered_devices_tenant_identity_key_idx
  ON discovered_devices (tenant_id, identity_key);

CREATE INDEX IF NOT EXISTS discovered_devices_tenant_status_idx
  ON discovered_devices (tenant_id, status);

CREATE INDEX IF NOT EXISTS discovered_devices_tenant_site_idx
  ON discovered_devices (tenant_id, site_id);

CREATE INDEX IF NOT EXISTS discovered_devices_tenant_last_seen_idx
  ON discovered_devices (tenant_id, last_seen_at);

CREATE INDEX IF NOT EXISTS discovered_devices_adopted_nas_device_idx
  ON discovered_devices (adopted_nas_device_id);

-- ---------------------------------------------------------------------------
-- 2. The runs
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS discovery_jobs (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id   uuid REFERENCES sites(id) ON DELETE SET NULL,

  -- site | seed | subnet | collector
  scope     text NOT NULL,
  target    text,

  -- pending | running | completed | partial | failed
  status    text NOT NULL DEFAULT 'pending',
  -- manual | schedule | collector
  trigger   text NOT NULL DEFAULT 'manual',

  found           integer NOT NULL DEFAULT 0,
  new_devices     integer NOT NULL DEFAULT 0,
  updated_devices integer NOT NULL DEFAULT 0,

  collectors  text[] NOT NULL DEFAULT ARRAY[]::text[],
  diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,

  error       text,
  duration_ms integer,

  started_at  timestamptz,
  finished_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS discovery_jobs_tenant_created_idx
  ON discovery_jobs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS discovery_jobs_tenant_status_idx
  ON discovery_jobs (tenant_id, status);

CREATE INDEX IF NOT EXISTS discovery_jobs_status_idx
  ON discovery_jobs (status);

-- ---------------------------------------------------------------------------
-- 3. The collectors
--
-- A collector runs at a site the platform cannot reach. Its token is
-- stored as a hash, like the API keys, so a database leak does not hand
-- over a working credential.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS site_collectors (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id   uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,

  name        text NOT NULL,
  token_hash  text NOT NULL,
  token_prefix text NOT NULL,

  -- pending | online | offline | revoked
  status      text NOT NULL DEFAULT 'pending',
  version     text,
  last_seen_at timestamptz,
  last_job_id uuid,
  last_error  text,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS site_collectors_token_hash_idx
  ON site_collectors (token_hash);

CREATE UNIQUE INDEX IF NOT EXISTS site_collectors_tenant_site_name_idx
  ON site_collectors (tenant_id, site_id, name);

CREATE INDEX IF NOT EXISTS site_collectors_tenant_status_idx
  ON site_collectors (tenant_id, status);

-- ---------------------------------------------------------------------------
-- 4. What the platform learned about the routers it already manages
--
-- These are ADDED, not replaced. An existing router keeps everything it
-- had, and simply gains the columns the sync fills in.
-- ---------------------------------------------------------------------------

ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS mac_address text;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS model text;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS os_version text;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS serial_number text;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS router_identity text;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS discovery_source text;
ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS snmp_community text;

CREATE INDEX IF NOT EXISTS nas_devices_tenant_mac_address_idx
  ON nas_devices (tenant_id, mac_address);

CREATE INDEX IF NOT EXISTS nas_devices_tenant_ip_address_idx
  ON nas_devices (tenant_id, ip_address);

-- ---------------------------------------------------------------------------
-- 5. Tenant isolation
--
-- The same policy as everywhere else, on all three new tables.
--
-- The policy is named `tenant_isolation` — the same name migration 0015
-- looks for — so that the pattern in that file, which discovers the tables
-- that need a policy rather than being given a list, skips these three
-- instead of adding a second, redundant policy beside them.
--
-- discovered_devices and discovery_jobs are FORCED, because the application
-- role owns them and an owner is not subject to its own policies unless
-- they are forced. That is the difference between the isolation being real
-- and the isolation being decorative.
--
-- site_collectors is NOT forced, and that is deliberate.
--
-- A collector presents a token, and the platform has to find out WHICH
-- collector it belongs to before it knows which tenant the request is
-- for. The tenant is a property of the row being looked up, so looking
-- the row up by tenant is circular — exactly as it is for a staff
-- session and a password-reset token, which are exempt for the same
-- reason and are listed as such in scripts/verify-rls.mjs.
--
-- So the policy is still in place, and the table still has row-level
-- security enabled; it is simply not FORCED, so the owner can perform
-- this one lookup. Everything else about the table is tenant-scoped in
-- the application: every read and every write goes through withTenant().
-- ---------------------------------------------------------------------------

ALTER TABLE discovered_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE discovered_devices FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON discovered_devices;
CREATE POLICY tenant_isolation ON discovered_devices
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE discovery_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE discovery_jobs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON discovery_jobs;
CREATE POLICY tenant_isolation ON discovery_jobs
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE site_collectors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation ON site_collectors;
CREATE POLICY tenant_isolation ON site_collectors
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- The application role needs the same rights on the tables that were
-- added here, because the policies are enforced against it.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
