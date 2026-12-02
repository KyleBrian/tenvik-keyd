-- Revocation must not be represented as token consumption.
-- Email-change proof readers treat used_at as evidence of mailbox ownership;
-- canceled proofs therefore need their own state.
ALTER TABLE "identity_tokens"
  ADD COLUMN IF NOT EXISTS "revoked_at" TIMESTAMPTZ;

-- Invalidate any email-change proofs previously marked used by the old
-- cancellation implementation. This deliberately requires a fresh request.
UPDATE "identity_tokens"
SET "revoked_at" = "used_at"
WHERE "purpose" IN ('change_email_old', 'change_email_new')
  AND "used_at" IS NOT NULL
  AND "revoked_at" IS NULL;

CREATE INDEX IF NOT EXISTS "identity_tokens_identity_purpose_revoked_idx"
  ON "identity_tokens" ("identity_id", "purpose", "revoked_at");
