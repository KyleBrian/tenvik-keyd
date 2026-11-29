-- ---------------------------------------------------------------------------
-- 0029_identity_credential_backfill.sql
--
-- Move the credential, the membership and the identity onto each other.
--
-- WHAT THIS DOES
--
-- Three legacy buckets, and the repair for each:
--
--   BUCKET 1 -- an identity that already has a password.
--     Nothing to do except consolidate: a person with several staff
--     rows had several hashes, one per organisation. The identity keeps
--     ONE. Where the identity already had a hash of its own, that one
--     wins -- it is the credential the person most recently chose. Where
--     it had none, the most recently updated staff row supplies it.
--
--   BUCKET 2 -- an identity with no password at all.
--     These people cannot sign in yet, because there is no credential to
--     check. They need the claim flow: a tokenised "set your password"
--     link, mailed to the address on file. A password cannot be
--     invented here, so this migration cannot finish this bucket -- it
--     can only leave the bucket cleanly identifiable, which is exactly
--     what "identities.password_hash IS NULL" means.
--
--   BUCKET 3 -- a staff row with no identity, or an identity with no
--     membership.
--     This is the onboarding defect: the account layer created the
--     person, the platform created the staff row, and nothing joined
--     them up. The repair is to create the identity from the staff
--     row's own email and write the membership that makes the staff row
--     reachable. Afterwards the switcher works and they can be granted
--     more organisations by invitation.
--
-- WHY IT IS SAFE TO RUN AGAIN
--
-- Every statement is idempotent. An identity that exists is reused, a
-- membership that exists is updated rather than duplicated, and a token
-- that exists is not copied twice. The runner also wraps each file in a
-- transaction, so a failure rolls the whole file back rather than
-- leaving half of it applied.
--
-- WHY EVERY STATEMENT IS GUARDED
--
-- Because this file also runs against a FRESH database, where the
-- base schema was created from prisma/schema.prisma and has never had
-- a staff_users.password_hash, a staff_users.clerk_user_id or a
-- password_reset_tokens table at all. A plain UPDATE against a column
-- that was never there is an error, and an error here stops every
-- migration after it from running.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 0. A consistency report, before anything is changed.
-- ---------------------------------------------------------------------------

-- Two identities whose emails differ only by case or by surrounding
-- whitespace are two identities for one person, and the sign-in form
-- will pick whichever one it happens to find. This does not fix them --
-- two people really can be merged by hand, and a merge is a decision a
-- human should make -- but it says how many there are.
DO $$
DECLARE
  dupes TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'identities' AND column_name = 'email') THEN
    SELECT string_agg(normalised || ' (x' || n || ')', ', ')
      INTO dupes
      FROM (
        SELECT lower(trim(email)) AS normalised, count(*) AS n
          FROM identities
         GROUP BY lower(trim(email))
        HAVING count(*) > 1
      ) d;

    IF dupes IS NOT NULL THEN
      RAISE NOTICE 'identities with case-variant duplicate emails: %', dupes;
    ELSE
      RAISE NOTICE 'no case-variant duplicate identity emails';
    END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Link staff rows to identities by email.
-- ---------------------------------------------------------------------------
--
-- The email here is a JOIN KEY for a repair, not an authorisation
-- decision: both rows already describe the same person, and the repair
-- is making the database say so explicitly. After this runs, nothing
-- resolves an identity by email to GRANT anything -- access comes from
-- the membership, which is what step 3 writes and what the sign-in
-- flow reads.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'staff_users' AND column_name = 'identity_id') THEN
    UPDATE staff_users s
       SET identity_id = i.id
      FROM identities i
     WHERE s.identity_id IS NULL
       AND lower(trim(s.email)) = lower(trim(i.email))
       AND i.id IS NOT NULL;

    RAISE NOTICE 'staff rows linked to an identity by email: %',
      (SELECT count(*) FROM staff_users WHERE identity_id IS NOT NULL);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Create the identity a staff row is missing.
-- ---------------------------------------------------------------------------
--
-- A staff row with no identity is a person the platform knows about and
-- cannot name. The identity is built from the staff row's own fields --
-- its email, its name, its phone -- so nothing is invented.
--
-- DISTINCT ON (email) matters: a person with three staff rows in three
-- organisations must get ONE identity, not three.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'staff_users' AND column_name = 'identity_id')
     AND EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'identities' AND column_name = 'password_hash') THEN

    INSERT INTO identities (id, email, full_name, phone, created_at, updated_at)
    SELECT DISTINCT ON (lower(trim(s.email)))
           gen_random_uuid(),
           lower(trim(s.email)),
           s.full_name,
           s.phone,
           now(),
           now()
      FROM staff_users s
     WHERE s.identity_id IS NULL
       AND length(trim(coalesce(s.email, ''))) > 0
       AND NOT EXISTS (
             SELECT 1 FROM identities i
              WHERE lower(trim(i.email)) = lower(trim(s.email))
           )
     ORDER BY lower(trim(s.email)), s.created_at;

    RAISE NOTICE 'identities created for orphan staff rows: %',
      (SELECT count(*) FROM identities);

    -- And link them, now that they exist.
    UPDATE staff_users s
       SET identity_id = i.id
      FROM identities i
     WHERE s.identity_id IS NULL
       AND lower(trim(s.email)) = lower(trim(i.email));

    RAISE NOTICE 'staff rows still without an identity: %',
      (SELECT count(*) FROM staff_users WHERE identity_id IS NULL);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Write the membership that makes a staff row reachable.
-- ---------------------------------------------------------------------------
--
-- A staff row with an identity but no membership is the onboarding
-- defect in its other form: the platform knows the person, the person
-- has an authorisation record in an organisation, and the sign-in flow
-- -- which reads memberships -- cannot see it. So the person could not
-- sign in to an organisation they demonstrably worked for.
--
-- The role and the status are copied from the staff row, because the
-- staff row is the authorisation record and the membership is the
-- explicit list of them.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'staff_users' AND column_name = 'identity_id') THEN
    INSERT INTO tenant_memberships
      (id, identity_id, tenant_id, role, status, last_used_at, created_at, updated_at)
    SELECT gen_random_uuid(),
           s.identity_id,
           s.tenant_id,
           s.role,
           CASE WHEN s.status = 'active' THEN 'active' ELSE 'disabled' END,
           s.last_login_at,
           now(),
           now()
      FROM staff_users s
     WHERE s.identity_id IS NOT NULL
       AND NOT EXISTS (
             SELECT 1 FROM tenant_memberships m
              WHERE m.identity_id = s.identity_id
                AND m.tenant_id = s.tenant_id
           )
    ON CONFLICT (identity_id, tenant_id) DO NOTHING;

    RAISE NOTICE 'memberships written for staff rows that had none: %',
      (SELECT count(*) FROM tenant_memberships);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Consolidate the credential onto the identity.
-- ---------------------------------------------------------------------------
--
-- One password per person, stored once.
--
-- Where the identity already has a hash, it keeps it. Where it has
-- none, the most recently updated staff row supplies it -- that row
-- carries the credential the person most recently used, and it is the
-- only honest choice when the rows disagree.
--
-- The staff rows' own hashes are left in place until 0030 drops the
-- column. Nothing reads them in the meantime.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'staff_users' AND column_name = 'password_hash')
     AND EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'identities' AND column_name = 'password_hash') THEN

    UPDATE identities i
       SET password_hash = source.hash
      FROM (
        SELECT DISTINCT ON (s.identity_id)
               s.identity_id,
               s.password_hash AS hash
          FROM staff_users s
         WHERE s.identity_id IS NOT NULL
           AND s.password_hash IS NOT NULL
         ORDER BY s.identity_id, s.updated_at DESC, s.created_at DESC
      ) source
     WHERE source.identity_id = i.id
       AND i.password_hash IS NULL;

    RAISE NOTICE 'identities that received a password hash: %',
      (SELECT count(*) FROM identities WHERE password_hash IS NOT NULL);
    RAISE NOTICE 'identities still without a password (bucket 2, needs the claim flow): %',
      (SELECT count(*) FROM identities WHERE password_hash IS NULL);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Sessions name an identity.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'sessions' AND column_name = 'identity_id')
     AND EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_name = 'staff_users' AND column_name = 'identity_id') THEN

    UPDATE sessions s
       SET identity_id = st.identity_id
      FROM staff_users st
     WHERE s.identity_id IS NULL
       AND s.staff_user_id = st.id
       AND st.identity_id IS NOT NULL;

    -- A session that names no identity cannot be validated, so it cannot
    -- be trusted. It is revoked rather than left alive: a session whose
    -- staff row was deleted is exactly the dangling session that must
    -- not keep working.
    UPDATE sessions
       SET revoked_at = now()
     WHERE identity_id IS NULL
       AND revoked_at IS NULL;

    RAISE NOTICE 'sessions now naming an identity: %',
      (SELECT count(*) FROM sessions WHERE identity_id IS NOT NULL);
    RAISE NOTICE 'sessions revoked for having no identity: %',
      (SELECT count(*) FROM sessions WHERE revoked_at IS NOT NULL AND identity_id IS NULL);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. The password reset tokens become identity tokens.
-- ---------------------------------------------------------------------------
--
-- The old table was scoped to a tenant and a staff row. A password is
-- now global to the person, so the token is too. The hash is copied
-- verbatim: an outstanding reset link in somebody's inbox keeps
-- working, which matters because the alternative is telling a real
-- operator to ask for a new link.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_name = 'password_reset_tokens')
     AND EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_name = 'identity_tokens') THEN

    INSERT INTO identity_tokens
      (id, identity_id, purpose, token_hash, expires_at, used_at, requested_ip, created_at)
    SELECT gen_random_uuid(),
           st.identity_id,
           'password_reset',
           t.token_hash,
           t.expires_at,
           t.used_at,
           t.requested_ip,
           t.created_at
      FROM password_reset_tokens t
      JOIN staff_users st ON st.id = t.staff_user_id
     WHERE st.identity_id IS NOT NULL
       AND NOT EXISTS (
             SELECT 1 FROM identity_tokens it WHERE it.token_hash = t.token_hash
           );

    RAISE NOTICE 'password reset tokens carried over to identity_tokens: %',
      (SELECT count(*) FROM identity_tokens WHERE purpose = 'password_reset');
  END IF;
END $$;
