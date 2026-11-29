-- ---------------------------------------------------------------------------
-- 0028_identity_credential.sql
--
-- The credential moves to the identity, and the session learns to exist
-- without an organisation.
--
-- WHAT WAS WRONG
--
-- Three things were tangled together, and untangling them is this whole
-- change:
--
--   1. THE CREDENTIAL WAS PER ORGANISATION.
--      The password hash lived on the staff row, and there is one staff
--      row per organisation. A person who ran two ISPs had two
--      passwords, and the sign-in route checked the password against
--      every one of their staff rows and accepted the first match. So
--      "the old password from organisation A opens organisation B" was
--      true by construction, and changing a password in one organisation
--      did not change it in the other.
--
--   2. THE SESSION COULD NOT EXIST WITHOUT AN ORGANISATION.
--      A session named a staff row, and a staff row belongs to a
--      tenant. So there was no way to represent "a person who has signed
--      up and has not joined an organisation yet" — the exact state a
--      new signup is in. The onboarding route had to invent a separate
--      third-party account layer to hold that state.
--
--   3. THE ACCOUNT LAYER WAS SOMEONE ELSE'S.
--      Clerk held the identity and the platform held the organisations,
--      and the two were joined by an email match. That stitch was the
--      authorisation hole: a lookup by email was a lookup by something
--      anybody could type.
--
-- WHAT THIS MIGRATION DOES
--
-- It is ADDITIVE ONLY. It adds the credential to the identity, it makes
-- the session nullable in both of its organisation-shaped fields, it
-- adds the token table, and it adds the invitation table. Nothing is
-- dropped here — the drops are 0030, and they run after the backfill in
-- 0029 has moved the data.
--
-- THE ORDER MATTERS
--
--   0028  add the columns and the tables      (this file)
--   0029  move the data across                (safe to re-run)
--   0030  drop what is now empty               (safe to re-run)
--   0031  the row-level security for the new tables
--
-- Every statement here is safe to run twice, because the migration
-- runner records a file only when it has succeeded, and a file that
-- failed halfway is run again.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. The credential lives on the identity.
-- ---------------------------------------------------------------------------

-- The password hash. Null until the person has claimed the account, and
-- null for the accounts that never had a password at all.
ALTER TABLE identities ADD COLUMN IF NOT EXISTS password_hash text;

-- When the person proved they control the mailbox. Proof is a token
-- read out of the mailbox -- it is NOT proof for authorisation, and it
-- never gates a console action.
ALTER TABLE identities ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. The session is the person's, not the staff row's.
-- ---------------------------------------------------------------------------

-- Every session names an identity. Added nullable here and made NOT NULL
-- in 0030, once 0029 has filled it in for the sessions that existed
-- before this column did.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS identity_id uuid;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'sessions' AND column_name = 'identity_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'sessions_identity_id_fkey'
  ) THEN
    ALTER TABLE sessions
      ADD CONSTRAINT sessions_identity_id_fkey
      FOREIGN KEY (identity_id) REFERENCES identities(id) ON DELETE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS sessions_identity_idx ON sessions (identity_id);

-- The organisation is now optional on a session.
--
-- A session with no organisation is a real session: it may list the
-- organisations the person belongs to, create an organisation, and
-- accept an invitation into one. It may not read tenant-scoped data,
-- and the console refuses it exactly as it refused a missing session.
ALTER TABLE sessions ALTER COLUMN staff_user_id DROP NOT NULL;
ALTER TABLE sessions ALTER COLUMN tenant_id DROP NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. An organisation can be archived.
-- ---------------------------------------------------------------------------

-- Archiving is a soft delete: the organisation stops accepting work and
-- its members lose the console, but its sites, subscribers, invoices and
-- ledger stay exactly where they are. Nothing is destroyed, and
-- unarchiving is a single column change.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- ---------------------------------------------------------------------------
-- 4. One token table.
-- ---------------------------------------------------------------------------

-- Every kind of token that acts on a person, with the same rules: 32
-- random bytes, only the SHA-256 stored, single use, expiring.
--
-- The old per-tenant password_reset_tokens table is replaced by this
-- one. A password is now global to the person, so a token scoped to one
-- organisation would be a token that could only reset one of several.
CREATE TABLE IF NOT EXISTS identity_tokens (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id  uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  purpose      text NOT NULL,
  token_hash   text NOT NULL,
  payload      text,
  expires_at   timestamptz NOT NULL,
  used_at      timestamptz,
  requested_ip text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS identity_tokens_identity_purpose_idx
  ON identity_tokens (identity_id, purpose);
CREATE INDEX IF NOT EXISTS identity_tokens_expires_idx
  ON identity_tokens (expires_at);

-- ---------------------------------------------------------------------------
-- 5. Invitations.
-- ---------------------------------------------------------------------------

-- The token is the secret and the email is the address to send it to.
--
-- Acceptance is by an AUTHENTICATED IDENTITY, not by the email on this
-- row. The email is never compared with the accepting identity's email
-- to decide whether they may join: the token plus a valid session is
-- what grants access, and the email is only how the link reaches
-- somebody.
--
-- Because the token IS the secret it is stored hashed, is single use,
-- expires, and can be revoked.
CREATE TABLE IF NOT EXISTS invitations (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash            text NOT NULL,
  tenant_id             uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email                 text NOT NULL,
  role                  text NOT NULL DEFAULT 'viewer',
  status                text NOT NULL DEFAULT 'pending',
  expires_at            timestamptz NOT NULL,
  invited_by_identity_id uuid NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  accepted_by_identity_id uuid REFERENCES identities(id) ON DELETE SET NULL,
  accepted_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

-- The raw token is never stored, so the lookup is by its hash.
CREATE UNIQUE INDEX IF NOT EXISTS invitations_token_hash_key
  ON invitations (token_hash);
CREATE INDEX IF NOT EXISTS invitations_tenant_status_idx
  ON invitations (tenant_id, status);
CREATE INDEX IF NOT EXISTS invitations_email_idx
  ON invitations (email);
CREATE INDEX IF NOT EXISTS invitations_inviter_idx
  ON invitations (invited_by_identity_id);

-- ---------------------------------------------------------------------------
-- Grants.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON identity_tokens TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON invitations TO app_user;
  ELSE
    RAISE NOTICE 'role app_user does not exist; skipping grants on identity_tokens and invitations';
  END IF;
END $$;
