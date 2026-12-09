ALTER TABLE public.portal_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.portal_messages FORCE ROW LEVEL SECURITY;
DO $migration$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='portal_messages' AND policyname='tenant_isolation') THEN
    CREATE POLICY tenant_isolation ON public.portal_messages
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
  END IF;
END $migration$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portal_messages TO app_user;