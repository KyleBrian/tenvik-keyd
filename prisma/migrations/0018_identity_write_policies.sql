-- The write policies on identities, for databases that already ran 0015.
--
-- WHY A NEW MIGRATION RATHER THAN A CHANGE TO 0015
--
-- Because 0015 has run on some databases, and a migration that has run
-- is a promise. Changing it would leave the deployed databases with the
-- old policies — the ones with a SELECT policy and no INSERT policy —
-- and the new code expecting the new ones.
--
-- WHAT WAS BROKEN
--
-- `identities` had row-level security ENABLED and FORCED, and exactly
-- one policy: a SELECT policy. Row-level security with FORCED means the
-- application role is subject to it, and a table with no INSERT policy
-- rejects every insert.
--
-- So registration failed — with the error surfacing as "We could not
-- create that account. Please try again." — on any database where the
-- application role is not a superuser.
--
-- It was invisible in development for two reasons, and both of them
-- are worth stating plainly:
--
--   1. The development database grants the application role superuser
--      rights, and a superuser bypasses row-level security entirely.
--
--   2. The sandbox the tests ran against did the same thing.
--
-- So the tests passed, the developer signed up an operator successfully,
-- and the first production install could not create an account at all.
--
-- THE FIX
--
-- The write policies, which are unconstrained because an identity is a
-- global record: one person, one row, and a row per organisation they
-- operate. A tenant-scoped policy on it would be meaningless — the row
-- belongs to no single tenant, and the person may be in three of them.
--
-- What the person may SEE is decided by tenant_memberships, which IS
-- tenant-scoped, and by the staff row, which is the authorisation
-- record. The identities table holds a name, an email and a phone
-- number, and no business data at all.

DROP POLICY IF EXISTS identities_insert ON identities;
CREATE POLICY identities_insert ON identities
  FOR INSERT TO app_user
  WITH CHECK (true);

DROP POLICY IF EXISTS identities_update ON identities;
CREATE POLICY identities_update ON identities
  FOR UPDATE TO app_user
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS identities_delete ON identities;
CREATE POLICY identities_delete ON identities
  FOR DELETE TO app_user
  USING (true);
