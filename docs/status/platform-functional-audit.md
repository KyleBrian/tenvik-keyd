# Functional and security audit — what actually works

Written from reading the code on 7 December 2026, not from running it
against a router, a database or Safaricom. Where something is unproven it
says so.

## 1. Can the platform connect to a MikroTik?

Yes, and the architecture is the right one, but it cannot work without a
machine inside the network.

| Path | What it does | Where it runs |
| --- | --- | --- |
| Management connector | Holds an outbound HTTPS connection to Tenvik, claims operations, writes accounts and profiles over the RouterOS API | Windows service on the ISP's LAN |
| Discovery collector | Scans the local range, probes 8728/8729/80/443/8291, posts what it found | Same LAN, via `scripts/collector-agent.mjs` |
| Router health checks | Recorded against the connector's reporting | Cloud, reading stored rows |

The cloud never dials `192.168.x.x` directly, because it cannot. That is
why the connector exists. `lib/network/discovery/collectors.ts` runs the
scanning where the network is, and the connector is what makes remote
administration possible at all.

**Unproven:** no enrollment, bind, write or read-back has been exercised
against real RouterOS hardware. The C# compiles and its unit tests pass
(60/61; the one failure is an ACL test that requires an elevated shell),
but compilation is not a router accepting a command.

**What a real acceptance run needs:** one hAP or CHR, RouterOS 7, API
enabled, one Windows host, a tenant, and the checklist in
`docs/network/connector-access-account-write-contract.md`.

## 2. M-Pesa

Implemented end to end: settings, STK push, callback settlement, C2B
confirmation, ledger posting, portal and hotspot payment, and a
reconciliation track.

- Credentials are encrypted at rest with tenant-scoped context; secrets
  are only ever returned to the UI as booleans.
- Settlement is idempotent: unique event keys, `skipDuplicates`, one
  transaction for the callback, event, payment and follow-up jobs.
- The callback amount is checked against the intent before the payment
  is released.
- A callback that cannot be matched is answered with a retryable error
  rather than accepted.

**Gap:** the STK callback has no source verification. Daraja does not
sign callbacks, so the protection is that `CheckoutRequestID` is
unguessable and the amount must match. An allowlist of Safaricom's
callback addresses would close the remaining surface; it is not a
substitute for the amount check, and it is not there today.

**Unproven:** no live or sandbox STK push was run in this work.

## 3. Security posture

Present and verified in code:

- Tenant isolation through forced row-level security (`setTenantContext`),
  with cross-tenant reads returning only an id before the context switch.
- Credentials and M-Pesa secrets encrypted with a per-tenant context.
- Webhook delivery signed `t=…,v1=HMAC-SHA256`, compared in constant time,
  with a replay window.
- `CRON_SECRET` compared in constant time; a staff session is the only
  other way to run the worker.
- Session cookies `httpOnly`, `sameSite=lax`, `secure` in production.
- Rate limits on the hotspot connect and payment routes.
- Passwords hashed; no credential is written to logs.

Open, in order of what I would fix first:

1. **No second factor** on operator sign-in. This is the largest single
   risk: one phished password is the whole console.
2. **STK callback source allowlist** (see above).
3. **No CSP** on the console. Inline theme script is the only blocker.
4. **Audit log exists but is not reviewed anywhere** — nothing surfaces a
   sign-in from a new location.

## 4. Hotspot experience

Real, not mocked: a per-tenant accent colour and logo (`hotspot-settings`
writes them, `hotspot-portal.tsx` renders with them), voucher redemption,
M-Pesa purchase, session grants, and a photographic hero added in this
pass.

Missing for "personalised": no per-package imagery or welcome copy, and no
Swahili or per-locale welcome text even though the schema carries a locale
column.

## 5. Setup

New: a floating setup guide in the bottom-left of the console while any of
the four core steps are incomplete. It collapses to a pill, remembers
being dismissed, and links to the full guide.
