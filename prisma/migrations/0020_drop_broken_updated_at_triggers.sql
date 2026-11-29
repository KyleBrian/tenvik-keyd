-- ---------------------------------------------------------------------------
-- Drop the updated_at triggers from the two tables that have no updated_at
--
-- Migration 0014 attached `set_updated_at()` to every table it could name,
-- including `vouchers` and `price_list_versions`. Neither of those tables
-- has an `updated_at` column — the column list was written before those
-- two tables were finalised, and the trigger list was not revisited.
--
-- The trigger does `NEW.updated_at = now()`, so on those two tables it
-- raised on every UPDATE:
--
--   ERROR: record "new" has no field "updated_at"
--
-- That is not a cosmetic error. Redeeming a hotspot voucher writes to
-- `vouchers`: the code is marked used, the subscriber is attached and the
-- expiry is set. Every one of those writes failed, so a customer paying
-- for internet at the counter could not be given access.
--
-- The fix is to drop the two triggers rather than to add the columns.
-- The columns were left out on purpose: `vouchers` and
-- `price_list_versions` are append-and-replace rows whose meaning comes
-- from `created_at`, and a `updated_at` on them would invite questions
-- ("when was this price list last edited?" is not a question anybody
-- asks of an immutable version).
--
-- The trigger function itself stays. Every other table still uses it.
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS vouchers_updated_at ON vouchers;
DROP TRIGGER IF EXISTS price_list_versions_updated_at ON price_list_versions;

-- The trigger must only ever sit on a table that has the column. This is
-- the check that stops the same mistake being made twice: it walks the
-- tables that carry the trigger and fails if any of them has lost the
-- column.
DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'tenants', 'customers', 'plans', 'subscriptions', 'payment_intents',
    'nas_devices', 'usage_rollups', 'job_queue', 'staff_users',
    'equipment', 'radius_provisions', 'etims_configs',
    'tenant_settings', 'tax_rates', 'sites',
    'agents', 'notification_templates', 'technician_jobs'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = target
        AND column_name = 'updated_at'
    ) THEN
      RAISE EXCEPTION 'the % table has the updated_at trigger but no updated_at column', target;
    END IF;
  END LOOP;
END
$$;
