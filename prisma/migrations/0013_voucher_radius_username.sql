-- ---------------------------------------------------------------------------
-- 0013_voucher_radius_username.sql
--
-- The RADIUS username a voucher provisions.
--
-- `vouchers.radius_username` is in the Prisma schema and has been since the
-- Voucher model was written. No migration ever added it to the table, so it
-- exists ONLY in a database that somebody ran `prisma db push` against.
--
-- That is invisible on a development machine, where the push happened, and
-- fatal on a deployment, where the migration path was used instead. The
-- symptom is a 500 with an empty body on the voucher page and on voucher
-- creation:
--
--   Invalid `prisma.voucher.createMany()` invocation:
--   The column `radius_username` does not exist in the current database.
--
-- Every other column on this table arrived with the table. This one did
-- not, because it was added to the schema later and the schema is not what
-- a deployment runs.
--
-- THE COLUMN IS THE ACCOUNT NAME
-- ------------------------------
-- A voucher redeems into a router account, and the account name on the
-- router is derived from the code — so the same code always means the same
-- account. That is what makes a redemption that half failed safe to run
-- again: the account is either there or it is not, and creating it twice is
-- a trap rather than a duplicate.
--
-- The derivation is the same one the application uses
-- (lib/billing/vouchers.ts): a "v", then the code with everything that is
-- not a letter or a digit removed, in lower case. The rows that already
-- exist are backfilled with the name they would have been given.
-- ---------------------------------------------------------------------------

ALTER TABLE vouchers
  ADD COLUMN IF NOT EXISTS radius_username text;

-- The rows that are already here get the name they would have been given.
-- A row that already has one is left alone, so this is safe to run again.
UPDATE vouchers
   SET radius_username = 'v' || regexp_replace(lower(code), '[^a-z0-9]', '', 'g')
 WHERE radius_username IS NULL;

-- The schema says the field is required.
ALTER TABLE vouchers
  ALTER COLUMN radius_username SET NOT NULL;
