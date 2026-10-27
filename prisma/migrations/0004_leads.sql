-- ---------------------------------------------------------------------------
-- Website enquiries.
--
-- Public-site leads. Not tenant data: there is no tenant_id, and therefore
-- no row-level security policy of the tenant kind. The application role gets
-- INSERT only, so a compromised application role can submit an enquiry but
-- cannot read the enquiry list.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS leads (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text,
  email             text NOT NULL,
  company           text,
  phone             text,
  subscriber_count  text,
  message           text NOT NULL,
  source            text NOT NULL DEFAULT 'website',
  created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS leads_created_at_idx ON leads (created_at);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT INSERT ON leads TO app_user;
  ELSE
    RAISE NOTICE 'role app_user does not exist; skipping grant on leads';
  END IF;
END $$;
