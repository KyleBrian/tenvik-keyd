-- ---------------------------------------------------------------------------
-- Row-level security for the phase 11 tables.
--
-- Same rule as the rest of the platform: a row is visible only to the
-- transaction that set app.tenant_id. The portal is the interesting case —
-- a customer session must still be tenant-scoped, because a customer id
-- from another operator's tenant must never resolve.
-- ---------------------------------------------------------------------------

DO $$
DECLARE
  t TEXT;
  tenant_tables TEXT[] := ARRAY[
    'etims_configs', 'portal_sessions', 'portal_otps', 'radius_provisions'
  ];
BEGIN
  FOREACH t IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = t
        AND policyname = 'tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I
         USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
         WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
        t
      );
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
