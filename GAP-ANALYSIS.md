# Tenvik against Splynx — what to close, in what order

This is not a feature diff. A diff produces a list of sixty things, and
working through a list of sixty things is how a platform ends up with sixty
half-built features and no customers.

This is a priority order, derived from what the code already does, what an
ISP's buying decision actually turns on, and what Splynx is structurally good
at. It also names things **not** to build, because the cheapest way to lose a
year is to build a competitor's feature that nobody in your market asked for.

---

## 1. Where Tenvik is already ahead

These are not marketing claims. Each is enforced by the database or proven
against real hardware, and a competitor cannot match them by shipping a screen.

| | Why it is hard to copy |
|---|---|
| **A ledger that cannot go unbalanced** | A deferred constraint trigger on `journal_lines` refuses an unbalanced entry at commit. Most ISP platforms have a "transactions" table and a report that hopes. Disputes end here. |
| **Tenant isolation in the database** | `FORCE ROW LEVEL SECURITY` on every tenant-scoped table, with `withTenant()` setting a transaction-local tenant. A forgotten `WHERE` returns nothing rather than another operator's subscribers. The nine documented exemptions exist because forcing them breaks sign-in — and that reasoning is written down. |
| **M-Pesa as a first-class citizen** | STK push, C2B paybill, reconciliation, and a `payment_events` audit trail. Not a Stripe plugin hoping the currencies line up. |
| **KRA eTIMS packing** | Invoice packing with control-number fields carried from day one. Certification is an external process, but the hard part is written. |
| **Provisioning verified against a real router** | `verify-routeros-live.ts` runs 15 checks against a real RB941-2nD: login, identity, multi-row reads, RADIUS wiring, read-back verification, idempotent re-apply, user/secret create→read→remove, live sessions. `verify-radius-live.ts` proves the other end against a real FreeRADIUS schema. |
| **A worker that schedules its own recurring work** | Invoices, trials, fair-use enforcement and notifications are enqueued by the tick with idempotency keys, not assumed to be triggered by something. |

**The honest read:** on billing correctness and tenancy, you are ahead. On
breadth of network management, you are years behind, and you will not close
that by writing faster.

---

## 2. Table stakes — close these or lose the deal

Ordered by how often they appear in an actual procurement conversation.

### ✅ Done — signed webhook delivery

`WebhookEndpoint` and `WebhookDelivery` existed with nothing writing to them,
and `secret_hash` made signing impossible: an HMAC needs the secret, and a
hash cannot stand in for one.

Closed:
- migration `0022` adds `secret_encrypted`, bound to tenant and column, so a
  value moved to another row will not decrypt.
- `lib/webhooks.ts` — HMAC-SHA256 over `"<timestamp>.<body>"`, delivered with
  `X-Tenvik-Signature: t=...,v1=...`; retries delegated to the job runner
  rather than a second scheduler.
- `emitEventInTx()` writes the delivery and its job in the **caller's**
  transaction, so an invoice cannot exist without its webhook and a webhook
  cannot fire for a rolled-back invoice. It swallows its own failures: a
  webhook problem must never roll back a payment.
- `lib/worker/handlers/webhooks.ts` — the `deliver_webhook` job.
- `/api/settings/webhooks` — create, list with recent deliveries, disable.

**The event catalogue is short on purpose.** It lists only what something
emits, because a subscription that never fires is indistinguishable from a
broken endpoint:

| Event | Emitted in |
|---|---|
| `payment.received` | the M-Pesa settlement callback |
| `subscriber.created` | the subscriber create transaction |
| `invoice.created` | the billing run, inside the transaction |
| `subscriber.suspended` | the dunning/suspension job |

Proven live: 17 checks for delivery against a real HTTP receiver — valid
signature, tampered body rejected, dead receiver left pending with the reason
— and 11 checks for `subscriber.created` firing through the real API, in the
same transaction as the subscriber.

### P0 — a write API

`/api/v1` is live and read-only: `/me`, `/subscribers`, `/invoices`, with
scoped keys, revocation, and a 303-correct console for issuing them.

The next three endpoints, in this order:
1. `POST /api/v1/subscribers` — an ISP migrating from a spreadsheet needs to load 400 customers before they will consider you.
2. `POST /api/v1/subscribers/{id}/suspend` and `/restore` — the most common support action, and the one an operator wants in their own tooling.
3. `POST /api/v1/invoices/{id}/payments` — recording an off-platform payment (cash, bank transfer) is a daily task in every Kenyan ISP.

Every write needs an idempotency key header. Without one, a retried request
bills somebody twice, and that is the kind of bug customers leave over.

### P0 — emit the rest of the events

`payment.received` fires. The others do not yet, and an endpoint that
subscribes to `invoice.created` receives nothing:
`invoice.created` (in the invoicing run), `invoice.paid` (in settlement),
`subscriber.created` (registration), `subscriber.suspended` / `restored`,
`subscription.renewed`. Each is one call in the path that already knows the
fact — the same shape as the payment hook.

### P0 — scheduled reports with a CSV export

There is analytics on screen and no way to get it out. Finance wants a monthly
arrears export; an accountant will not retype a web page.

One screen, three reports (revenue, arrears ageing, subscriber movement), one
schedule, email the CSV as an attachment. Reuse the existing worker and the
notification channel rather than inventing a second scheduler.

### P1 — multi-currency

The README is honest that the ledger is single-currency. This blocks every
operator outside Kenya and every Kenyan operator with a USD-priced upstream.
It is also the most invasive change on this list: it touches every journal
line, every rounding decision and every report. Do it deliberately, with an
exchange-rate table and a per-invoice captured rate — never a rate looked up
at report time.

### P1 — a second NAS vendor

The RADIUS projection is vendor-aware in one place (`MikroTik-Rate-Limit`) and
MikroTik-only in practice. Ubiquiti and Cisco are the next two devices an ISP
will ask about. The work is a vendor dictionary table and a per-vendor
attribute mapper — not a rewrite, but not a weekend either.

---

## 3. The trap list — do not build these next

Each of these appears on the competitor's feature list. Each is a year of work
that does not win a Kenyan ISP.

- **Coverage maps.** Splynx's is a sales tool for a national operator. A
  regional ISP knows where its network is. Build it when a customer asks for
  it by name and quotes it as a reason not to sign.
- **Voice.** Telephony is a different business with different regulation and a
  different support burden. Partner; do not build.
- **AI.** Nothing in this product is improved by a chat box. If AI goes
  anywhere, it is anomaly detection on payment reconciliation — which is a
  database query with a threshold, not a language model.
- **Document signing.** Integrate a signing service via the API you are about
  to build. Do not implement signatures.
- **NetFlow.** Useful, expensive to store, and only the largest operators will
  notice. This is a P3.
- **CPE management** (TR-069). Genuinely valuable and genuinely a second
  product. Only after the API and webhooks are done.
- **A mobile app.** The customer portal is already responsive, which is the
  90% case. An app is a store listing, a review inbox and a release cadence
  forever.

---

## 4. The wedge

Splynx is a broad, mature, European platform. You will not out-breadth it. You
can out-depth it in one market:

> **The only ISP platform whose books an accountant trusts, whose M-Pesa
> reconciliation is exact, and whose MikroTik provisioning is proven against
> real hardware.**

Everything in section 2 supports that sentence. Everything in section 3
distracts from it.

Concretely, the next four things, in order:

1. **Signed webhook delivery** — unblocks every integration.
2. **Write API with idempotency** — unblocks migration, which is how you get
   a customer off Splynx at all.
3. **Scheduled reports with CSV** — the first thing an accountant asks for.
4. **A second router vendor** — the first thing a network engineer asks for.

---

## 5. What is still unproven

Written down rather than implied, because a platform that pretends is worse
than one that is honest:

- **RouterOS 7 is untested.** The client is verified on RouterOS 6.47.9
  (RB941-2nD). The `/get`-returns-packed-`ret` and `!trap`-on-bad-login bugs
  found there were both real and are fixed, and the code is now
  version-agnostic where it matters — but "works on any MikroTik" needs a
  second router to be a claim rather than a hope.
- **No live FreeRADIUS process.** The projection is verified against the real
  schema (11 checks), but no Access-Request has been answered. The remaining
  step is a FreeRADIUS server, a wired router and one dial-up.
- **`invoice.paid` and `subscriber.restored` do not exist as events.** Neither
  has a status transition that emits it — invoices are not marked paid by an
  update the platform performs, and there is no restore path yet — so neither
  is advertised. Add them when the transition exists, not before.
- **`invoice.created` is wired but not triggered end to end.** It is emitted
  inside the billing transaction and the code path typechecks and passes its
  tests, but no billing run was executed against a subscribed endpoint in this
  round. The other three events are proven live.
- **eTIMS is packed, not certified.** The certification is external, paid, and
  measured in weeks.
