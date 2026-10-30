-- ---------------------------------------------------------------------------
-- What a voucher grants.
--
-- A voucher is usually a walk-in hotspot code: somebody buys a code at the
-- counter and types it into the wifi login page. An operator with a
-- prepaid PPPoE offering sells those too, and the platform has to know
-- which one it is when it redeems the code, because the two are
-- provisioned in different places — a hotspot user on the router, or a
-- PPPoE secret.
--
-- The default is hotspot because that is what the vouchers are for. An
-- existing row keeps the default, so no voucher changes meaning.
-- ---------------------------------------------------------------------------

ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS access_type text NOT NULL DEFAULT 'hotspot';
