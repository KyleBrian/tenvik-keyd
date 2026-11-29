-- ---------------------------------------------------------------------------
-- Airtel Money, Kenya.
--
-- WHAT THIS ADDS
-- ---------------
-- A Kenyan ISP whose customers hold Airtel wallets cannot take their money
-- today: the platform only speaks to Safaricom's Daraja. An operator
-- therefore either loses those customers or collects the money outside
-- the platform, where the account is never recognised, the bill is never
-- settled and the subscriber is never activated.
--
-- These are the credentials Airtel's developer portal issues: the OAuth2
-- client pair, the environment, and the secret Airtel signs its callbacks
-- with.
--
-- WHY THE CALLBACK SECRET IS ITS OWN COLUMN
-- -----------------------------------------
-- A callback is a request to credit money. An unsigned one is a stranger's
-- word for it. When this column is set, a callback without a matching
-- HMAC-SHA256 over the body is refused outright.
--
-- Empty means the operator has chosen not to turn callback authentication
-- on. The platform says so in the logs rather than pretending the callback
-- was verified — and it confirms every Airtel payment with Airtel before
-- it credits anybody, so an unsigned callback still cannot move money on
-- its own.
--
-- Safe to run twice.
-- ---------------------------------------------------------------------------

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS airtel_environment TEXT NOT NULL DEFAULT 'sandbox',
  ADD COLUMN IF NOT EXISTS airtel_client_id TEXT,
  ADD COLUMN IF NOT EXISTS airtel_client_secret TEXT,
  ADD COLUMN IF NOT EXISTS airtel_callback_secret TEXT;

-- No index: the platform reads an operator's credentials by the tenant's
-- own primary key, which is already an index. A second one here would be
-- a copy of the first with a worse name.
