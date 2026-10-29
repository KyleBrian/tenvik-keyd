-- ---------------------------------------------------------------------------
-- Router credentials and the RADIUS endpoint.  (STEP 1 of 2)
--
-- The platform can register a MikroTik and log in to it over the RouterOS
-- API. That needs three things that did not exist before:
--
--   1. RouterOS credentials, per router. The password is stored encrypted
--      with APP_ENCRYPTION_KEY, because a database dump must not hand over the
--      keys to every customer's network.
--   2. The RADIUS shared secret, per router. It replaces the old plaintext
--      `secret` column.
--   3. The address of the FreeRADIUS server, per tenant and optionally per
--      router, because the platform pushes that address to the router when it
--      wires the router up.
--
-- WHY THIS FILE DOES NOT DROP THE OLD COLUMN
--
-- The old `secret` column held a shared secret in the clear, and it must go.
-- A credential that nothing reads is still a credential that a stolen backup
-- exposes.
--
-- But it is dropped in 0008, not here, and the reason is that the value
-- cannot be migrated in SQL: encrypting it needs APP_ENCRYPTION_KEY, and a
-- key does not belong in a migration file. The value is moved by
--
--     npm run db:encrypt-secrets
--
-- which reads the plaintext column and writes an encrypted one, using the
-- same crypto helper the application uses. If the column is dropped first,
-- the shared secret is simply gone, and every router on that deployment
-- stops authenticating its subscribers with no explanation.
--
-- So the order for an existing deployment is:
--
--     npm run db:encrypt-secrets     # move the plaintext across, encrypted
--     npm run db:migrate             # applies this file, then 0008
--
-- Running the backfill twice is harmless. Running it after the drop is
-- harmless too: it reports that there is nothing left to move.
-- ---------------------------------------------------------------------------

ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS radius_secret text;
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS router_username text;
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS router_password text;
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS radius_server_ip text;
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS wiring_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS last_verified_at timestamptz;

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS radius_server_ip text;
