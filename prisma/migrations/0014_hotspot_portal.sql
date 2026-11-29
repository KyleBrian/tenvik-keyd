-- The hotspot portal, and the two things it needs to know.
--
-- 1. plans.is_hotspot — which packages can be sold to somebody standing in
--    a hotel lobby with a phone. A plan is either a monthly subscription or
--    a packet sold on the portal, and the portal needs to tell them apart.
--
-- 2. subscriptions.connection_type — how the subscriber is connected:
--    fiber, wireless, fixed_wireless or hotspot. This is the field that
--    makes "how many of my wireless customers are on the 5 Mbps plan" a
--    question the console can answer. It is nullable on purpose: a
--    subscription created before the field existed has not been classified,
--    and a default would quietly claim it had.
--
-- 3. nas_devices.hotspot_portal — whether this router has been pointed at
--    the operator's hotspot portal. The console shows it, because "is the
--    portal actually on this router" is a question that has to be asked
--    somewhere.
--
-- Every statement is additive and idempotent.

ALTER TABLE plans
  ADD COLUMN IF NOT EXISTS is_hotspot boolean NOT NULL DEFAULT false;

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS connection_type text;

ALTER TABLE nas_devices
  ADD COLUMN IF NOT EXISTS hotspot_portal boolean NOT NULL DEFAULT false;

-- The starter plan set already contains a hotspot packet. Mark it, so an
-- operator who signs up has something to sell on the portal on day one
-- instead of an empty shelf.
UPDATE plans
   SET is_hotspot = true
 WHERE slug = 'hotspot-daily'
   AND is_hotspot = false;

-- The connection type is a closed set. A value outside it is a mistake in
-- the application, and a check is cheaper than a report that is wrong.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'subscriptions_connection_type_check'
  ) THEN
    ALTER TABLE subscriptions
      ADD CONSTRAINT subscriptions_connection_type_check
      CHECK (
        connection_type IS NULL
        OR connection_type IN ('fiber', 'wireless', 'fixed_wireless', 'hotspot')
      );
  END IF;
END $$;
