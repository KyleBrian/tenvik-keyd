-- ---------------------------------------------------------------------------
-- 0033_identity_email_case_insensitive.sql
--
-- One person is one email address, and the DATABASE says so.
--
-- THE PROBLEM
--
-- `identities.email` carries a UNIQUE constraint. In PostgreSQL a unique
-- constraint on TEXT compares byte for byte, so it is CASE SENSITIVE:
--
--     'aisha@example.co.ke' <> 'AISHA@EXAMPLE.CO.KE'
--
-- and the two can sit in the table together.
--
-- The application never writes such a row. Every write path normalises
-- first — `normaliseEmail()` in `lib/identity.ts`, which is
-- `trim().toLowerCase()` — and the sign-in lookup normalises the
-- address it is given, so it finds the row the application wrote.
--
-- So on a healthy database this never happens. That is exactly why it
-- is a problem: it only happens when ONE write path forgets, and the
-- database has nothing to say about it.
--
-- WHY IT MATTERS WHEN IT DOES HAPPEN
--
-- The duplicate row is not merely untidy. It is INVISIBLE.
--
-- The sign-in lookup normalises the address, and the duplicate row is
-- stored with a different case, so the lookup never matches it. The
-- person signs in against the row the application wrote and the
-- duplicate sits there forever, holding a second membership, a second
-- set of sessions and a second audit trail — none of which they can
-- ever reach from the interface, and all of which the platform thinks
-- belongs to a different person.
--
-- A row that cannot be reached is worse than no row, because somebody
-- has to look at it before it can be cleaned up, and nobody knows it
-- is there.
--
-- THE FIX
--
-- A unique index on `lower(email)`. That is the constraint that says
-- what the business already says: one address, one person.
--
-- It is added IN ADDITION to the existing unique constraint, not
-- instead of it. The existing one is still correct — two identical
-- strings are still not allowed — and Prisma's schema still declares
-- it, so a database built with `prisma db push` keeps it too. This
-- migration adds the belt to the braces for a database that was
-- migrated.
--
-- A database built with `prisma db push` does NOT get this index,
-- because Prisma cannot express an index on an expression. The
-- application behaves identically on both: it normalises on every
-- write, so the index only ever catches a write that bypassed the
-- application.
--
-- ON EXISTING DUPLICATES
--
-- The index cannot be created while two rows share an address. This
-- migration does NOT merge them and does NOT pick a winner: which of
-- two identities is the real person is a decision about data, and
-- deciding it automatically would silently move memberships, sessions
-- and audit history onto a row that may be the wrong one.
--
-- So it refuses, and it names the duplicates. The operator resolves
-- them — and the backfill in 0029 already normalises, so a duplicate
-- here means the data was already dirty before this migration ran.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. The index, if it is not already there.
--
-- Idempotent: running this migration twice must not fail, so the
-- existence check comes first and the whole body is skipped when the
-- index is already in place.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'identities'
       AND indexname = 'identities_email_lower_key'
  ) THEN
    RAISE NOTICE 'identities_email_lower_key already exists; nothing to do.';
    RETURN;
  END IF;

  -- 2. Any duplicates stop it here, and are named.
  --
  -- The check runs BEFORE the index is created, so the failure message
  -- can be specific about which addresses collide. A bare "could not
  -- create unique index" tells the operator nothing they can act on.
  IF EXISTS (
    SELECT 1
      FROM identities
     GROUP BY lower(email)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'identities contains addresses that differ only by case: %. '
      'Resolve them before this migration runs — one address is one '
      'person, and the sign-in lookup cannot reach the row with the '
      'other case.',
      (
        SELECT string_agg(dupes, ', ')
          FROM (
            SELECT lower(email) || ' (' || count(*) || ' rows: '
                   || string_agg(email, ' | ') || ')' AS dupes
              FROM identities
             GROUP BY lower(email)
            HAVING count(*) > 1
             ORDER BY lower(email)
          ) AS duplicates
      );
  END IF;

  -- 3. The index itself.
  --
  -- CONCURRENTLY would avoid locking the table, but it cannot run
  -- inside a transaction, and every migration in this repository is
  -- applied inside one. The table is small — one row per person who
  -- has signed up — so the lock is held for a moment and the write is
  -- a single index build.
  CREATE UNIQUE INDEX IF NOT EXISTS identities_email_lower_key
    ON identities (lower(email));
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Say what was done.
--
-- The result is reported rather than assumed, because a migration that
-- silently does nothing is a migration nobody can verify.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  RAISE NOTICE 'identities_email_lower_key: %',
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND tablename = 'identities'
           AND indexname = 'identities_email_lower_key'
      )
      THEN 'one address is one person, enforced by the database'
      ELSE 'NOT CREATED — the index is missing'
    END;
END
$$;
