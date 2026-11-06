-- ---------------------------------------------------------------------------
-- Operator identity layer.
--
-- The application creates identities and tenant memberships during operator
-- signup. These tables were present in Prisma but missing from the deployed
-- database, which made every new operator registration fail mid-transaction.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS identities (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  full_name     text NOT NULL,
  phone         text,
  clerk_user_id text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS identities_clerk_user_id_idx
  ON identities (clerk_user_id);

ALTER TABLE staff_users
  ADD COLUMN IF NOT EXISTS identity_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'staff_users_identity_id_fkey'
  ) THEN
    ALTER TABLE staff_users
      ADD CONSTRAINT staff_users_identity_id_fkey
      FOREIGN KEY (identity_id) REFERENCES identities(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS staff_users_identity_id_idx
  ON staff_users (identity_id);

CREATE TABLE IF NOT EXISTS tenant_memberships (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id   uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  role          text NOT NULL DEFAULT 'viewer',
  status        text NOT NULL DEFAULT 'active',
  last_used_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tenant_memberships_identity_tenant_key UNIQUE (identity_id, tenant_id)
);

CREATE INDEX IF NOT EXISTS tenant_memberships_tenant_id_idx
  ON tenant_memberships (tenant_id);

ALTER TABLE tenant_memberships ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tenant_memberships'
      AND policyname = 'tenant_isolation'
  ) THEN
    CREATE POLICY tenant_isolation ON tenant_memberships
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON identities, tenant_memberships TO app_user;
  END IF;
END $$;
