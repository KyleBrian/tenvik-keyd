-- ---------------------------------------------------------------------------
-- Subscriber credentials and the FreeRADIUS database.
--
-- The platform could project a plan into RADIUS attributes and it could
-- read accounting rows back out of FreeRADIUS, but it never wrote a
-- SUBSCRIBER into FreeRADIUS. Nothing wrote a radcheck row, so a router
-- wired perfectly still rejected every subscriber, because the RADIUS
-- server had no row to check them against.
--
-- Two things are needed for that writer:
--
--   1. The subscriber's PPPoE password. There was nowhere to keep it. The
--      subscription had a radius_username and no password, so there was
--      nothing to write into radcheck.value.
--
--   2. To know WHICH FreeRADIUS database to write into. RADIUS_DB_URL is
--      one environment variable for the whole deployment, but every tenant
--      points at its own FreeRADIUS server. Two operators can legitimately
--      have the same account number, and on a shared FreeRADIUS they would
--      be the same row — one operator's subscriber could authenticate on
--      the other's router.
--
--      So the database is now per tenant, and a tenant without one shares
--      the deployment-wide RADIUS_DB_URL, in which case their RADIUS
--      usernames are namespaced with the tenant id. See
--      lib/radius/username.ts, which is the single place that decision is
--      made and the single place the accounting reader agrees with it.
--
-- The password column holds an encrypted value, never a plaintext one.
-- ---------------------------------------------------------------------------

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS radius_password text;

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS radius_database_url text;
