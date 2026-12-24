# Platform truth audit

Written 2026-12-08. Scope: MikroTik connectivity, hotspot management, the customer
portal, and the parts of the codebase that carry the most risk.

This document is deliberately unflattering. It records what the code actually does
today, separated from what the UI implies. Everything below was checked by reading
the code on branch `pr-218`. **Nothing below was verified against a running router,
a live database or a real customer.** That distinction is the point of the document.

---

## 1. What is real

These are implemented end to end in code, with the paths named so they can be
re-checked rather than taken on trust.

| Capability | Where | Notes |
|---|---|---|
| RouterOS API client | `lib/network/routeros.ts`, `lib/network/router-target.ts` | Login, read, write and read-back for direct/unbound routers. Connector-bound routers are blocked from direct fallback. |
| Router registration | `app/api/network/connect/route.ts` | Legacy direct path for routers reachable from the hosted runtime; read-only identity/resource check and encrypted credential registration only. Connector-bound routers use the local Windows setup assistant. |
| Local account provisioning | `lib/radius/sync.ts` → `lib/access-account-writer.ts` | Direct path remains for unbound/reachable routers; connector-bound routers fail closed until the separate write milestone is accepted. |
| FreeRADIUS projection | `lib/radius/radcheck.ts` | radcheck / radreply / radusergroup writes. |
| Hotspot portal page | `app/hotspot/[tenant]/page.tsx`, `components/hotspot-portal.tsx` | Public page, voucher entry, package shelf, M-Pesa purchase, usage display. |
| Voucher redemption | `lib/hotspot/portal.ts`, `app/api/hotspot/[tenant]/connect/route.ts` | Redeems a code, creates the subscription, waits for provisioning. |
| Customer portal | `app/portal/*` | Sign-in by account number + phone, PIN verification, invoices, usage, pay, top-up, tickets. |
| Site connector (read-only rollout) | `connector/windows/*` | Outbound HTTPS, fenced leases, typed system identity/resource reads; writes blocked until physical lab acceptance. |

## 2. What only looks like it works

These look complete in the interface but do not do the job in the deployment the
product is actually sold into.

### 2.1 "Connect a router" fails on a real network

`app/api/network/connect/route.ts` opens a TCP connection to the router **from the
server**. On Vercel that server is in a data centre; the router is at `192.168.x.x`
inside the customer's building. The connection cannot be made, and no amount of
retrying changes that.

The connector exists precisely to solve this, but it is a separate Windows service
that must be installed on the local network, enrolled, and bound to the router. Until
that has happened, every "connect", "probe" and "apply" button that reaches the router
directly is a button that works in a lab and not on a customer site.

**This is the main reason MikroTik "cannot connect".**

### 2.2 Hotspot management depends on three things being right at once

The hotspot is not one feature. For a customer to get online, all of these must be
true at the same time:

1. An active package supports HotSpot access and prepaid sales, and `isHotspot` publishes it on the portal. The portal flag is not the access method itself.
2. The portal branding is configured and the deployment has a public URL
   (`APP_URL`/`NEXT_PUBLIC_SITE_URL`); without it the portal address cannot be copied
   to a router and M-Pesa cannot call back.
3. The router is pointed at the portal (`hotspotPortal` on the NAS device), and the
   router is reachable at all — which brings back 2.1.

Any one missing produces a page that renders and a flow that fails. The console does
not walk the operator through the three dependencies in one place, which is why it
reads as "hotspot management doesn't work at all".

### 2.3 The customer portal is only as good as the provisioned account

`/portal/*` is real UI over real data, but a portal sign-in without a working
subscription shows a customer with nothing. Every failure upstream (router
unreachable, provisioning never applied) surfaces here as "the portal is broken".

### 2.4 Phone-number recovery is deliberately unavailable

`app/api/hotspot/[tenant]/connect/route.ts` refuses to restore an existing account
from a phone number alone. That is a security decision, not a bug, but the UI has to
say so or the customer thinks it failed.

## 3. What has never been proven

- No physical MikroTik acceptance run is recorded in this repository. `SESSION.md`
  lists hardware acceptance as outstanding, and the connector's own docs say the
  same.
- No real-device hotspot journey (voucher → access → usage → expiry) is recorded.
- No end-to-end portal test exists against a populated database.
- CI proves typecheck, lint, unit tests and schema checks. It does not prove that a
  customer can get online.

The honest summary: **the code paths exist, the acceptance does not.**

## 4. Codebase risk, specifically

These are the files most likely to produce the next error, ranked by size and by how
much they have been patched:

| File | Lines | Risk |
|---|---|---|
| `components/hotspot-portal.tsx` | ~1,300 | Five async flows in one client component; payment-polling state lives in the browser. |
| `app/dashboard/page.tsx` | ~1,080 | Reads a dozen analytics modules and renders every panel, every load. |
| `lib/radius/sync.ts` | ~900 | Provisioning, suspension, migration between authorities and cleanup in one module. |
| `lib/worker/handlers/usage.ts` | ~1,900 | Usage ingestion and fair-use decisions; connector usage migration remains staged after read-only acceptance. |
| `app/api/network/connectors/poll/route.ts` | ~250 | Raw SQL with string interpolation for the claim; correct today, fragile to edit. |

Common pattern in all of them: one file doing several jobs, and behaviour that can
only be understood by reading the whole file. That is the "patched and messy" feeling,
and it is real rather than cosmetic.

## 5. What "done" has to mean from here

For each core capability, this is the evidence that would justify saying it works:

1. **MikroTik** — enrol a connector on a LAN, connect a router from the dashboard,
   read system identity through the connector, write one subscriber account, read it
   back on the router.
2. **Hotspot** — with a plan, branding and a router pointed at the portal: redeem a
   voucher, land on the portal, verify `disabled`/active state on the router, and see
   usage appear.
3. **Portal** — sign in with a provisioned account, see balance, invoice, usage and
   raise a ticket; confirm the ticket appears in the console.
4. **Nothing claims success it cannot show.** A queued operation is "pending", never
   "applied".

Until 1–3 are recorded with the router and the database in front of us, any statement
that the platform "works" is a claim about code shape, not behaviour.
