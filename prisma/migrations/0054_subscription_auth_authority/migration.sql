-- Make subscriber authentication authority an explicit, persisted policy.
-- Existing subscriptions retain the automatic compatibility strategy; the
-- access-policy resolver makes its decision deterministic and reports it.
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS auth_authority text NOT NULL DEFAULT 'automatic';

ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_auth_authority_check
  CHECK (auth_authority IN ('automatic', 'freeradius', 'router_local'));
