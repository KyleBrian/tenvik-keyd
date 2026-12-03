-- 0045_identity_retention_rls_execution.sql
--
-- The identity deletion function is owned by the NOLOGIN identity_retention
-- role. Migration 0040 set row_security = off on that SECURITY DEFINER
-- function, but identity_retention is deliberately not a BYPASSRLS role.
-- PostgreSQL therefore raises 42501 when the function touches an RLS table,
-- even though migration 0040 installed narrowly scoped policies for this role.
--
-- Keep those policies active and let PostgreSQL enforce them. The function's
-- identity_id context check remains the authorization boundary; this change
-- does not grant BYPASSRLS or broaden any policy.

DO $identity_retention_membership$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_roles
     WHERE rolname = 'identity_retention'
  ) THEN
    RAISE EXCEPTION 'identity_retention role is missing; cannot repair deletion function';
  END IF;

  EXECUTE format('GRANT identity_retention TO %I', current_user);
END
$identity_retention_membership$;

ALTER FUNCTION public.prepare_identity_deletion(uuid)
  RESET row_security;

DO $identity_retention_membership_cleanup$
BEGIN
  EXECUTE format('REVOKE identity_retention FROM %I', current_user);
END
$identity_retention_membership_cleanup$;
