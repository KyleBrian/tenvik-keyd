-- Link each Tenvik identity to its immutable Auth0 subject.
-- Existing rows remain NULL until their owner completes a verified Auth0 sign-in.
ALTER TABLE "identities"
  ADD COLUMN IF NOT EXISTS "auth0_user_id" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "identities_auth0_user_id_key"
  ON "identities" ("auth0_user_id");
