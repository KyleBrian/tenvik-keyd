-- ---------------------------------------------------------------------------
-- 0059_drop_clerk_user_id.sql
--
-- Clerk is gone. The identities.clerk_user_id column was kept as migration
-- bookkeeping so the password claim flow could find the old cohort and
-- null it. There is no claim flow any more, so the column and its index go.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'identities' AND column_name = 'clerk_user_id') THEN
    RAISE NOTICE 'identities carrying a legacy third-party id before the drop: %',
      (SELECT count(*) FROM identities WHERE clerk_user_id IS NOT NULL);
    DROP INDEX IF EXISTS identities_clerk_user_id_idx;
    ALTER TABLE identities DROP COLUMN IF EXISTS clerk_user_id;
  END IF;
END $$;
