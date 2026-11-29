-- ---------------------------------------------------------------------------
-- 0030_identity_credential_drop.sql
--
-- The legacy columns go.
--
-- WHAT IS DROPPED AND WHY
--
--   staff_users.password_hash
--     The credential moved to the identity in 0028 and the data was
--     moved in 0029. A password per staff row is a password per
--     organisation, and the sign-in route that accepted "the password
--     matched ANY of my staff rows" is gone. What is left in this
--     column is a second copy of a secret, and a second copy of a
--     secret is a second thing to leak.
--
--   staff_users.clerk_user_id
--     Clerk is gone. Not disabled, not feature-flagged, not "used if
--     configured". The column had one job -- linking a third-party
--     account to a platform row -- and there is no third party.
--
--   identities.clerk_user_id
--     KEPT, ON PURPOSE.
--
--     This one survives, and the brief allows it: "if the column
--     remains for migration bookkeeping, null it after the claim flow
--     and stop reading it for auth."
--
--     It is not read for authentication and it is not read for
--     authorisation. It exists for one reason and one reason only: the
--     password claim flow nulls it when a person from the old account
--     cohort sets their first password, and after that the column is
--     empty. It is annotated as legacy wherever it appears.
--
--   password_reset_tokens
--     Replaced by identity_tokens. A password is now global to the
--     person, so a token scoped to one organisation would be a token
--     that could only reset one of several.
--
-- WHY THIS IS A SEPARATE FILE
--
-- Because the drops must not happen before the backfill has finished.
-- 0029 is safe to run again and reports what it did; this file is
-- what makes those columns unnecessary. An operator whose database
-- has not been backfilled yet can run 0028 and 0029, read the report,
-- and only then let this file run.
--
-- IT IS SAFE TO RUN TWICE
--
-- Every statement is IF EXISTS guarded, so a database that has already
-- been through this file is left exactly as it is.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Sessions that name nobody cannot be validated, so they are deleted.
-- ---------------------------------------------------------------------------
--
-- 0029 revoked them; this removes them. A revoked session is still a
-- row, and a session row with no identity is a row nothing can check.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'sessions' AND column_name = 'identity_id') THEN
    DELETE FROM sessions WHERE identity_id IS NULL;
    RAISE NOTICE 'sessions without an identity removed: %',
      (SELECT count(*) FROM sessions);
  END IF;
END $$;

-- Now the column can be mandatory. Every session names a person.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'sessions' AND column_name = 'identity_id') THEN
    ALTER TABLE sessions ALTER COLUMN identity_id SET NOT NULL;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. The per-organisation password goes.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'staff_users' AND column_name = 'password_hash') THEN
    -- A count first, because "how many passwords were on staff rows" is
    -- a number somebody will ask for.
    RAISE NOTICE 'staff rows carrying a password hash before the drop: %',
      (SELECT count(*) FROM staff_users WHERE password_hash IS NOT NULL);

    ALTER TABLE staff_users DROP COLUMN IF EXISTS password_hash;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. The third-party account link goes.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'staff_users' AND column_name = 'clerk_user_id') THEN
    RAISE NOTICE 'staff rows carrying a third-party id before the drop: %',
      (SELECT count(*) FROM staff_users WHERE clerk_user_id IS NOT NULL);
    ALTER TABLE staff_users DROP COLUMN IF EXISTS clerk_user_id;
  END IF;

  -- identities.clerk_user_id is deliberately KEPT. See the note at the
  -- top of this file: the password claim flow nulls it, and it is never
  -- read for authentication or authorisation.
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'identities' AND column_name = 'clerk_user_id') THEN
    RAISE NOTICE 'identities still carrying a third-party id (the claim flow nulls these): %',
      (SELECT count(*) FROM identities WHERE clerk_user_id IS NOT NULL);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. The per-organisation reset token goes.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_name = 'password_reset_tokens') THEN
    RAISE NOTICE 'password reset tokens before the drop: %',
      (SELECT count(*) FROM password_reset_tokens);
    DROP TABLE IF EXISTS password_reset_tokens;
  END IF;
END $$;
