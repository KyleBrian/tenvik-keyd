-- Persist the last successfully applied network authority separately from
-- the requested automatic/freeradius/router_local policy. A deployment-wide
-- RADIUS URL change must not silently switch accounting sources for existing
-- subscribers before they have been re-provisioned.
ALTER TABLE public.radius_provisions
  ADD COLUMN IF NOT EXISTS resolved_auth_authority text,
  ADD COLUMN IF NOT EXISTS accounting_source text;

ALTER TABLE public.radius_provisions
  ADD CONSTRAINT radius_provisions_resolved_authority_check
  CHECK (resolved_auth_authority IS NULL OR resolved_auth_authority IN ('freeradius', 'router_local'));

ALTER TABLE public.radius_provisions
  ADD CONSTRAINT radius_provisions_accounting_source_check
  CHECK (accounting_source IS NULL OR accounting_source IN ('radius', 'routeros'));
