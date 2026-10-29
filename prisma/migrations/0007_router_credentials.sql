-- ---------------------------------------------------------------------------
-- Router credentials and the RADIUS endpoint.
--
-- The platform can register a MikroTik and log in to it over the RouterOS
-- API. That needs three things that did not exist before:
--
--   1. RouterOS credentials, per router. The password is stored encrypted
--      with APP_ENCRYPTION_KEY, because a database dump must not hand over
--      the keys to every customer's network.
--   2. The RADIUS shared secret, per router. It replaces the old plaintext
--      `secret` column.
--   3. The address of the FreeRADIUS server, per tenant and optionally per
--      router, because the platform pushes that address to the router when
--      it wires the router up.
--
-- The old `secret` column held a shared secret in the clear, and it is
-- dropped rather than left in place. A credential that nothing reads is
-- still a credential that a stolen backup exposes. The value cannot be
-- migrated here — encrypting it needs a key that SQL does not have — so a
-- deployment with existing routers has to set the secret again from the
-- network page.
-- ---------------------------------------------------------------------------

ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS radius_secret text;
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS router_username text;
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS router_password text;
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS radius_server_ip text;
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS wiring_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE nas_devices ADD COLUMN IF NOT EXISTS last_verified_at timestamptz;

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS radius_server_ip text;

ALTER TABLE nas_devices DROP COLUMN IF EXISTS secret;
