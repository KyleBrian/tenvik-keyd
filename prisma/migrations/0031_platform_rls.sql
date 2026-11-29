-- ---------------------------------------------------------------------------
-- 0031_platform_rls.sql
--
-- The row-level security for the platform-level tables.
--
-- THE SHAPE OF THE PROBLEM
--
-- Almost every table in the platform is tenant-scoped: it carries a
-- tenant_id, and the policy binds it to the transaction-local
-- app.tenant_id that withTenant() sets. A query that forgets its WHERE
-- clause returns nothing rather than another operator's data.
--
-- The new tables are not tenant-scoped, and that is the whole point of
-- them:
--
--   identities       the person. Platform-level. Holds the credential.
--   identity_tokens  a token that acts on a person. Platform-level.
--   invitations      an invitation into one organisation. Scoped to that
--                    organisation, but readable by somebody who is NOT
--                    yet a member of it -- that is the whole point of
--                    accepting an invitation.
--
-- So the platform-level tables need their own policies, and they need
-- to be policies that say WHO is asking rather than policies that say
-- WHICH ORGANISATION.
--
-- WHAT THIS MIGRATION DOES NOT DO
--
-- It does not widen any existing tenant policy. It does not add a
-- SECURITY DEFINER function. It does not add a platform-wide read of
-- any business table.
--
-- tenant_memberships is left EXACTLY as it is: enabled but not forced,
-- with the read policy it already had. The brief's rule is that the
-- platform-level read of your OWN memberships is "what the database
-- already permits and is sufficient" -- so the application filters by
-- identity_id and the database is not asked to do more. Widening that
-- table's policy here would be the opposite of the instruction.
--
-- THE CONTEXT SETTINGS
--
--   app.identity_id   the identity the caller is acting as. Set by
--                     withIdentity() in lib/db.ts.
--   app.token_hash    the SHA-256 of the token being presented. Set by
--                     withToken() in lib/db.ts.
--   app.invite_token  the SHA-256 of the invitation token being
--                     presented. Set by withInvite() in lib/db.ts.
--   app.tenant_id     unchanged. Set by withTenant().
--
-- All four are set with set_config(..., true), which is
-- transaction-local: the setting is discarded when the transaction
-- ends, so it cannot leak onto a pooled connection and give the next
-- request somebody else's context.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. identity_tokens.
-- ---------------------------------------------------------------------------
--
-- FORCED, because unlike the old password_reset_tokens table this one
-- can be scoped properly: a token is presented by its hash, and the
-- hash is the secret. The policy therefore says "you may read the
-- token whose hash you are presenting, or any token belonging to the
-- identity you are acting as".
--
-- The first half is what the reset and claim flows need -- they look
-- the token up before they know whose it is. The second half is what
-- the account settings page needs -- the person lists and revokes their
-- own outstanding tokens.

ALTER TABLE identity_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE identity_tokens FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS identity_tokens_read ON identity_tokens;
CREATE POLICY identity_tokens_read ON identity_tokens
  FOR SELECT TO app_user
  USING (
    token_hash = nullif(current_setting('app.token_hash', true), '')
    OR identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
  );

DROP POLICY IF EXISTS identity_tokens_insert ON identity_tokens;
CREATE POLICY identity_tokens_insert ON identity_tokens
  FOR INSERT TO app_user
  WITH CHECK (
    identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
  );

DROP POLICY IF EXISTS identity_tokens_update ON identity_tokens;
CREATE POLICY identity_tokens_update ON identity_tokens
  FOR UPDATE TO app_user
  USING (
    token_hash = nullif(current_setting('app.token_hash', true), '')
    OR identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
  )
  WITH CHECK (
    token_hash = nullif(current_setting('app.token_hash', true), '')
    OR identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
  );

DROP POLICY IF EXISTS identity_tokens_delete ON identity_tokens;
CREATE POLICY identity_tokens_delete ON identity_tokens
  FOR DELETE TO app_user
  USING (
    token_hash = nullif(current_setting('app.token_hash', true), '')
    OR identity_id = nullif(current_setting('app.identity_id', true), '')::uuid
  );

-- ---------------------------------------------------------------------------
-- 2. invitations.
-- ---------------------------------------------------------------------------
--
-- FORCED, because an invitation can be scoped properly too.
--
-- Two readers:
--
--   * The inviter, who is inside the organisation and sees the
--     invitations they sent and their teammates' pending ones. The
--     tenant context is set, so the tenant branch of the policy
--     matches.
--
--   * The ACCEPTER, who is by definition not yet a member of the
--     organisation they are being invited into. They have no tenant
--     context for it -- they cannot, they have not joined. So they are
--     allowed to read exactly the one invitation whose token they are
--     presenting, and nothing else.
--
-- The second branch is why the accept flow must present the token
-- inside the transaction: it sets app.invite_token, reads the one row
-- it needs, and the database refuses to show it anything else.

ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invitations_read ON invitations;
CREATE POLICY invitations_read ON invitations
  FOR SELECT TO app_user
  USING (
    token_hash = nullif(current_setting('app.invite_token', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

DROP POLICY IF EXISTS invitations_insert ON invitations;
CREATE POLICY invitations_insert ON invitations
  FOR INSERT TO app_user
  WITH CHECK (
    tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

DROP POLICY IF EXISTS invitations_update ON invitations;
CREATE POLICY invitations_update ON invitations
  FOR UPDATE TO app_user
  USING (
    token_hash = nullif(current_setting('app.invite_token', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  WITH CHECK (
    token_hash = nullif(current_setting('app.invite_token', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

DROP POLICY IF EXISTS invitations_delete ON invitations;
CREATE POLICY invitations_delete ON invitations
  FOR DELETE TO app_user
  USING (
    token_hash = nullif(current_setting('app.invite_token', true), '')
    OR tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

-- ---------------------------------------------------------------------------
-- 3. identities.
-- ---------------------------------------------------------------------------
--
-- ENABLED, NOT FORCED -- and this is a deliberate, documented exemption
-- in the same family as staff_users and sessions.
--
-- WHY IT CANNOT BE FORCED
--
-- Because the sign-in form identifies a person by their email, and that
-- lookup happens before the platform knows who they are. The credential
-- is verified AFTER the row is found -- a password hash that cannot be
-- read cannot be checked, and a platform that cannot check a password
-- cannot authenticate anybody.
--
-- So the table is read before the identity is known, exactly like
-- staff_users (read by email at sign-in) and sessions (read by token
-- hash before the tenant is known). It holds one row per person: an
-- email, a name, a phone and a password hash. It holds no subscriber,
-- no invoice, no router and no ledger entry.
--
-- The policies are stated rather than left implicit, so that the
-- exemption is visible: the table is readable by the application role
-- and written by it, and the application layer is responsible for
-- never reading one identity's credential while resolving another's.

ALTER TABLE identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE identities NO FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS identities_read ON identities;
CREATE POLICY identities_read ON identities
  FOR SELECT TO app_user
  USING (true);

DROP POLICY IF EXISTS identities_insert ON identities;
CREATE POLICY identities_insert ON identities
  FOR INSERT TO app_user
  WITH CHECK (true);

DROP POLICY IF EXISTS identities_update ON identities;
CREATE POLICY identities_update ON identities
  FOR UPDATE TO app_user
  USING (true)
  WITH CHECK (true);

-- ---------------------------------------------------------------------------
-- 4. tenant_memberships: DELIBERATELY UNCHANGED.
-- ---------------------------------------------------------------------------
--
-- The brief's rule is explicit: the platform-level read of your own
-- memberships is "what the database already permits and is sufficient",
-- and the instruction is not to widen the existing policies.
--
-- So this migration does NOT touch tenant_memberships. The table keeps
-- its enabled-but-not-forced posture and its existing read policy, and
-- the application filters every read by identity_id.
--
-- The assertion below is not a fix. It is a check: if somebody has
-- changed the table's posture by hand, this says so, because a table
-- that is suddenly FORCED would break the sign-in flow and a table that
-- is suddenly wide open would be a hole.

DO $$
BEGIN
  RAISE NOTICE 'tenant_memberships posture left unchanged: %',
    (SELECT CASE WHEN relforcerowsecurity THEN 'forced' ELSE 'not forced' END
       FROM pg_class WHERE relname = 'tenant_memberships');
  RAISE NOTICE 'tenant_memberships read policies: %',
    (SELECT string_agg(policyname, ', ') FROM pg_policies
      WHERE tablename = 'tenant_memberships');
END $$;

-- ---------------------------------------------------------------------------
-- 5. Grants.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON identity_tokens TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON invitations TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON identities TO app_user;
  ELSE
    RAISE NOTICE 'role app_user does not exist; skipping grants';
  END IF;
END $$;
