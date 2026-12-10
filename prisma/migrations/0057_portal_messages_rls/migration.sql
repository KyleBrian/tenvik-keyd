CREATE TABLE IF NOT EXISTS public.portal_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, customer_id uuid NOT NULL,
 sender text NOT NULL DEFAULT 'customer', body text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
 CONSTRAINT portal_messages_tenant_fkey FOREIGN KEY(tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
 CONSTRAINT portal_messages_customer_tenant_fkey FOREIGN KEY(tenant_id,customer_id) REFERENCES public.customers(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS portal_messages_tenant_customer_created_idx
 ON public.portal_messages(tenant_id,customer_id,created_at);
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
