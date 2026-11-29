-- ---------------------------------------------------------------------------
-- PPPoE account management: the fields an operator needs, and the money.
--
-- WHAT THIS MIGRATION ADDS
-- -----------------------
-- Five things, all of which the account page needs and none of which the
-- schema had:
--
--   1. The parts of a customer's name (first, last), kept beside the
--      display name.
--   2. Coordinates, optional, for the site map and the technician's visit.
--   3. A staff flag: this account is on the network but it is not billed.
--   4. An installation date, which is not the same as the creation date.
--   5. A credit balance: money the customer paid that no bill has claimed.
--
-- Plus the two that make an overpayment legible:
--
--   6. `invoices.amount_paid_minor` — how much of a bill has settled it.
--      Without it a part-paid invoice is indistinguishable from an unpaid
--      one, and the arrears page asks a customer who has paid to pay again.
--
--   7. `payment_allocations` — the split of one payment across the bills
--      it settled and the credit it left. This is the record that answers
--      "the customer paid 3,500 and the bill was 3,000 — where is the
--      other 500?" without a guess.
--
-- SAFE TO RUN TWICE
-- ------------------
-- Every statement is IF NOT EXISTS, and the new table is created only if
-- it is absent, so a re-run after a partial failure repairs rather than
-- breaks.
-- ---------------------------------------------------------------------------

-- The parts of the name.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS first_name TEXT,
  ADD COLUMN IF NOT EXISTS last_name TEXT;

-- Where the customer physically is. Nullable, and never guessed.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

-- Staff: the account exists and is served, and is not billed.
--
-- The column is a boolean that defaults to FALSE, so every existing row is
-- a billable customer — which is what they were before this migration, and
-- what they must stay unless an operator says otherwise.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS is_staff BOOLEAN NOT NULL DEFAULT FALSE;

-- Money received that no invoice has claimed yet.
ALTER TABLE customers
  ADD COLUMN IF NOT EXISTS credit_balance_minor BIGINT NOT NULL DEFAULT 0;

-- The day the service went live, as opposed to the day the row was made.
--
-- Existing rows get the moment this migration runs. That is the best
-- available answer and it is honest: it is the day the platform learned
-- about them, not a guess about when the technician arrived.
ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS installed_at TIMESTAMP NOT NULL DEFAULT NOW();

-- Why a subscription is suspended, so the console can say whether to chase
-- the customer or go and look at a router.
ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS suspend_reason TEXT;

-- How much of an invoice has been settled.
ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS amount_paid_minor BIGINT NOT NULL DEFAULT 0;

-- The split of a payment across bills and credit.
CREATE TABLE IF NOT EXISTS payment_allocations (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  customer_id       UUID NOT NULL,
  payment_intent_id UUID NOT NULL REFERENCES payment_intents (id) ON DELETE CASCADE,
  invoice_id        UUID REFERENCES invoices (id) ON DELETE CASCADE,
  amount_minor      BIGINT NOT NULL,
  kind              TEXT NOT NULL,
  created_at        TIMESTAMP NOT NULL DEFAULT NOW(),

  -- A credit row has no invoice; an invoice row must have one. The platform
  -- refuses to write anything else, so the table cannot say "applied to
  -- nothing" without the kind column saying so.
  CONSTRAINT payment_allocations_kind_check
    CHECK (kind IN ('invoice', 'credit')),

  -- The compound key the customer relation needs. An allocation cannot
  -- point at a customer belonging to another tenant.
  CONSTRAINT payment_allocations_customer_fk
    FOREIGN KEY (tenant_id, customer_id)
    REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);

-- The arrears page reads a customer's open bills by customer and by age.
CREATE INDEX IF NOT EXISTS payment_allocations_customer_idx
  ON payment_allocations (tenant_id, customer_id, created_at DESC);

-- A payment's own split.
CREATE INDEX IF NOT EXISTS payment_allocations_payment_idx
  ON payment_allocations (payment_intent_id);

-- Settling a bill: the invoice is read by id and written by id, so the
-- primary key already covers it, but the open-bill query filters on
-- (tenant, customer, status) and sorts by due date.
CREATE INDEX IF NOT EXISTS invoices_customer_open_idx
  ON invoices (tenant_id, customer_id, due_at)
  WHERE status IN ('open', 'overdue');
