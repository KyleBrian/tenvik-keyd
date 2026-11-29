-- ---------------------------------------------------------------------------
-- A webhook secret has to be recoverable, so `secret_hash` alone is not enough.
--
-- WHAT WAS WRONG
--
-- `webhook_endpoints` shipped with a single column for the signing secret, and
-- it held a HASH. The intent was the same as for API keys: store something
-- that proves the secret without being the secret.
--
-- That works for a lookup and fails for a signature. A webhook signature is an
-- HMAC over the request body, and an HMAC takes the secret as a key — a hash
-- cannot stand in for it. With only a hash in the table the platform could
-- never have signed a single delivery, so the endpoint rows would have been
-- decoration, and a receiver would have had no way to tell a real Tenvik
-- webhook from anybody who knew the URL.
--
-- THE FIX
--
-- `secret_encrypted` holds the secret in the same envelope as a router
-- credential or a RADIUS shared secret: AES-256-GCM, bound to the tenant and
-- to this column by the associated data, so a value moved to another row does
-- not decrypt. `secret_hash` stays, because it is what the console shows and
-- what "is this the secret I was given" compares against.
--
-- NULLABLE, AND THAT IS DELIBERATE
--
-- Existing rows have no recoverable secret and cannot be given one. A NULL
-- here means "this endpoint was created before signing existed": it can still
-- be listed and deleted, and delivery refuses it rather than sending an
-- unsigned payload that a receiver would be right to trust.
--
-- Safe to run twice.
-- ---------------------------------------------------------------------------

ALTER TABLE webhook_endpoints
  ADD COLUMN IF NOT EXISTS secret_encrypted TEXT;

-- The delivery worker claims due rows by tenant and time; this is the index
-- that stops that query becoming a scan once an operator has history.
CREATE INDEX IF NOT EXISTS webhook_deliveries_due_idx
  ON webhook_deliveries (next_attempt_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS webhook_deliveries_tenant_status_idx
  ON webhook_deliveries (tenant_id, status);
