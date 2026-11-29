-- The Clerk user id on the identity.
--
-- WHY IT IS ON THE IDENTITY AND NOT ON THE STAFF ROW
--
-- Because the person is one identity with several organisations. The
-- staff row is the authorisation record and there is one per
-- organisation, so a Clerk id stored there would only ever be found on
-- one of them — and the Clerk sign-in would be permanently locked into
-- whichever row the lookup returned first.
--
-- On the identity, the Clerk id resolves to the person, and the person's
-- memberships resolve to the organisations. The same code path as an
-- email sign-in, which means the same switcher, the same "which
-- organisation" question, and the same answer.
--
-- WHY THE INDEX IS NOT UNIQUE
--
-- Because `prisma db push` treats a new unique constraint as a possible
-- data loss and refuses to apply it without an explicit flag. On a
-- fresh install — the one moment the column is guaranteed to be empty —
-- that would break `db:setup` for no benefit at all.
--
-- The uniqueness is enforced in the application instead, where it can be
-- enforced properly: `linkClerkIdentity` looks for an identity that
-- already carries the Clerk id, and refuses to move one.

ALTER TABLE identities
  ADD COLUMN IF NOT EXISTS clerk_user_id text;

-- The lookup that matters: "which person is this Clerk user?"
--
-- The name matches the one Prisma generates for `@@index([clerkUserId])`,
-- and the index is a plain one rather than a partial one, so the two
-- agree. A partial index cannot be described in the Prisma schema, so
-- `prisma db push` would try to replace it — and would fail if the
-- migration had already created it under the same name.
--
-- A plain index on a nullable column indexes the NULLs too. That is a
-- few wasted pages, and it buys the two tools agreeing.
CREATE INDEX IF NOT EXISTS identities_clerk_user_id_idx
  ON identities (clerk_user_id);
