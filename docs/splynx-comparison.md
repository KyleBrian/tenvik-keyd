# Tenvik and Splynx, feature by feature

A comparison at the level of **operational depth**, not a checklist of names.

Both products do "billing" and "RADIUS" and "subscriber portal". That tells you
nothing. What matters is whether the billing engine prorates a mid-cycle plan
change, whether the RADIUS server survives its own database being down, and
whether a field technician can be told where to drive next. This document goes
through the pillars and answers that kind of question.

**How the Splynx side was established.** From the vendor's own documentation:
the product wiki at `wiki.splynx.com`, the marketing site, the OpenAPI spec at
`api-doc.splynx.com` (358 paths, ~700 operations, 24 tags), the v6.0 release
notes, the published pricing policy PDF, the support-article index and the
public feature board at `features.splynx.com`. Where a capability appears only
in marketing copy, it is marked as such below. Where it appears in the API
spec but has no interface, that is also said.

**How the Tenvik side was established.** From this repository: the code, the
schema, the migrations, and the product's own feature ledger in
`lib/console/features.ts`, which carries an honest `live | partial | planned`
status for 33 features. That ledger is the reference for what is claimed, and
the code is the reference for what is real. Where the two disagree, this
document follows the code.

**The Tenvik ledger in one line:** 16 live, 8 partial, 9 planned — and the
twenty-three features that are not live are almost all in one pillar: the
**network**. Billing, subscribers and support are complete.

---

## The scoreboard

| Area | Splynx | Tenvik | Depth note |
|---|---|---|---|
| Recurring billing | Deep | Live | Both prorate. Splynx runs a billing-run scheduler; Tenvik runs one through the worker. |
| Prepaid / voucher billing | Deep | Live | Tenvik's vouchers are a first-class product. |
| Credit notes | Full | Present (thin) | Splynx's are refundable, deletable, printable, syncable. Tenvik's exist but are thin. |
| Tax | Deep, per-region | Present | Splynx has a tax engine with multi-region rules; Tenvik has tax rates on invoices. |
| Double-entry ledger | Yes | Live | Tenvik's database refuses to commit an unbalanced entry. Splynx's ledger is not documented at this level. |
| M-Pesa | **One-line add-on, no mechanics** | **Live, full Daraja STK** | The single biggest functional difference. See below. |
| Payment gateways | 17+ | 3 | Splynx's breadth is real. |
| Kenya tax authority (eTIMS/KRA) | **None** | **Live** | Tenvik has this and Splynx has nothing like it. |
| RADIUS | Bundled FreeRADIUS + Zig module | Live, FreeRADIUS-compatible | Both write the standard tables. Tenvik's is verified against the stock schema. |
| RADIUS failover | Active-active, 4-hour sync | Planned | |
| Vendor breadth | 9+ documented vendors | MikroTik (deep), Cisco + Ubiquiti attributes | **The widest real gap.** |
| IPv6 | Delegated /64 per customer | Planned | |
| IPAM | Deep: hierarchy, split/merge, mass ping | Thin (10 references) | |
| MikroTik automation | Deep: queue trees, multi-router mirroring | Deep, own RouterOS client | Tenvik implements the wire protocol itself. |
| TR-069 / ACS | GenieACS front-end, paid | Not built | |
| Discovery | MikroTik add-on | MNDP + SNMP + scan + web + adopt | Tenvik's is native. |
| Network monitoring | SNMP v1/v2, RRD, weathermaps | SNMP (81 references), no weathermap | |
| Subscriber portal | Web + 3 mobile apps | Web portal (live) | Tenvik has no mobile app. |
| CRM / ticketing | Deep, with SLA buckets, comms log | Live tickets | Tenvik has no SLA engine. |
| Field service | Deep: travel time, checklists, workflows | Planned | |
| Inventory | Present | Partial | |
| Accounting integrations | 7 systems | **None** | **The second biggest gap.** |
| Reports | Fixed catalogue, no builder | Live analytics | |
| Open API | 358 paths, webhooks, **MCP server** | 3 v1 paths, webhooks, API keys | |
| Multi-tenancy | "Partners" on a shared database | Own account layer, RLS, no superuser | Different models; see below. |
| Support | 2 tickets/day/user, business hours CET | — | |
| Licence | Per active subscriber, $255+/mo | — | |

---

## 1. Billing engine

**Splynx.** Recurring and prepaid charges, automatic proration on plan change,
billing runs on a schedule, invoice documents with numbering, full-featured
credit notes (refundable, deletable, printable, syncable to accounting),
a per-region tax engine, fee and discount models, bundles with automatic
renewal, a tariff catalogue with burst-speed modelling, usage-based charging
for CAP and FUP, and a finance dashboard.

**Tenvik.** Invoicing, M-Pesa collection, arrears and dunning, plan economics
and a double-entry ledger are all **live**. Proration is implemented (48
references). Credit notes exist. Recurring charges run through the worker.
The ledger is the interesting part: the **database** rejects an entry whose
debits and credits do not balance, so an unbalanced journal entry cannot be
committed — not "the code tries to check".

**Where Splynx is deeper.** Three concrete places:

1. **Credit notes.** Splynx's are a full financial object — refundable against
   a payment, deletable, printable, and synchronisable to accounting. Tenvik's
   exist and appear in the model, but the surrounding lifecycle is thinner.
2. **Tax.** Splynx has a tax *engine* with multi-region rules and tax
   behaviour attached to products. Tenvik has tax rates attached to invoices.
   For Kenya, the KRA eTIMS requirement is the one that actually bites, and
   that is where Tenvik has something Splynx does not at all.
3. **Billing-run scheduling.** Splynx runs bills on a calendar. Tenvik's
   recurring charge runs in the worker on an interval. For an ISP whose bills
   land on the 1st, the difference is a settings screen versus a scheduler
   with per-cycle rules.

**Where Tenvik is ahead.** The ledger's balance constraint, and eTIMS (below).

**Splynx's own limitation, worth knowing:** a multi-currency / FX mechanism
does not exist — one global currency setting. A customer with revenue in two
currencies has to reconcile outside the platform.

---

## 2. Payments and collections

**Splynx.** Seventeen-plus gateways: Stripe, PayPal, Paystack, Safaricom
M-PESA, PayFast, Netcash, GoCardless (SEPA, UK Bacs, AU/NZ), SEPA and SEPA
CBI, Braintree, Authorize.net, Moneris, Worldpay/Payrix, Paymentus, IPpay,
1Voucher, Remita, PayEx, Cashdesk. Direct debit orders through four of them.
Bank-statement processing with custom per-bank handlers, imported manually or
pulled daily from a mailbox or a bank API, matched to invoices and settled.
Automatic reconnection of saved cards. Cash-desk handling with restricted
cashier accounts that see only a name, an invoice number and a balance.
Three-tier reminder schedules with per-partner variants. Network-level
suspension on non-payment with four mechanisms — CoA into a Reject pool, reject
IP pools 0–4, session drop, and IPv6 reject pools — a configurable grace
period, a minimum-balance threshold, and automatic reactivation within minutes
of payment.

**Tenvik.** M-Pesa Daraja with **real mechanics**: STK push initiation,
C2B callbacks, the settlement path, and a reconciliation step. Airtel as a
second provider. Rate limits on every payment endpoint. Suspend/reactivate
driven from the billing state machine into RADIUS.

**The M-Pesa difference, in detail — this is the one that matters most.**

Splynx lists "Safaricom M-PESA" in its integrations catalogue and describes
it in **one line of marketing copy**. Reading the whole of Splynx's
documentation, there is **no documented STK-push flow, no callback mechanics,
no paybill reconciliation**. Splynx's own payment-gateway documentation says
the only integrations with mechanics are the card and SEPA ones, and that
Kenyan rails are handled by writing "a custom handler" per bank.

Tenvik has the opposite: `lib/payments/daraja.ts` implements the STK push and
the callback, and `lib/etims/` implements the **Kenyan Revenue Authority's**
eTIMS e-invoicing — invoice initiation, document packing and the receipt QR —
with an explicit production/sandbox environment switch. 287 references to
M-Pesa and KRA across the codebase.

That is not a gap in Splynx's favour. It is the gap in *their* favour, in
Kenya, of a platform built for South Africa, Australia, the UK, the US and
Europe.

**Where Splynx is deeper.** Gateway breadth (17 vs 3), the bank-statement
handler model, the cash-desk restricted role, the reminder scheduling, and the
collection-cycle configuration (blocking period, grace period, minimum
balance) — all of which are settings in Splynx and code in Tenvik.

**Where Splynx is thin.** No payment-gateway failover or redundancy mechanism
is documented anywhere. Tenvik's provider layer is structured for it.

**Splynx's own limitation:** Flutterwave is not present in any Splynx source.

---

## 3. RADIUS / AAA

**Splynx.** FreeRADIUS bundled and pre-configured, two daemons. Customer
authentication via PPPoE, IPoE/DHCP with MAC-based auth, hotspot, wireless MAC
auth, static IP, DHCP Option 82, and PPP tunnels. Per-NAS-type RADIUS
attribute sets pre-configured per vendor (`Mikrotik-Rate-Limit`,
`WISPr-Bandwidth-Max-Down`, `Cisco-Avpair`), with extra attributes per
customer or per plan. **Administrative AAA** — the login to the network
equipment itself validated against the RADIUS database, with authorization
levels and MikroTik login logging. **Failover**, active-active with a
four-hour sync from the primary. **Local authorization via the MikroTik API**
— DHCP leases, PPP secrets and hotspot users kept on the router so customers
still connect when Splynx is offline. **Proxy accounting.** Twenty per-vendor
setup guides. A v6.0 Zig-native RADIUS module, off by default.

**Tenvik.** `lib/radius/` — eight modules: `nas`, `groups`, `password`,
`provisioner`, `radcheck`, `readback`, `sync`, `username`. Vendor attribute
projection for MikroTik, WISPr and Cisco. CoA and Disconnect-Request support
(RFC 5176, UDP 3799). Fair-use throttling pushed by CoA. Session-id
normalisation — RouterOS reports `Acct-Session-Id` as uppercase hex with a
`0x` prefix and a CoA sent in that form is silently dropped.

**The projection is verified, not asserted.** `scripts/verify-radius-live.ts`
writes against a real FreeRADIUS database and checks the result: **11 of 11
checks passed** against the unmodified FreeRADIUS schema — the NAS row with
its shared secret, the plan becoming a group with `Mikrotik-Rate-Limit`, the
password in `radcheck` under `Cleartext-Password` (the attribute FreeRADIUS
actually reads), the group membership, suspension removing the password so the
next login is refused, and removal clearing every table FreeRADIUS reads.

**Two traps Tenvik gets right that are easy to get wrong.** The
`Mikrotik-Rate-Limit` direction: MikroTik's `rx/tx` is **rx = the client's
upload, tx = the client's download**, and inverting it is the most common
cause of "the speeds are backwards". And reply attributes go in `radreply`,
never `radcheck` — a rate limit in `radcheck` is a *condition*, and the
subscriber will never authenticate.

**Where Splynx is deeper.** Failover, local authorization on the router,
administrative AAA, proxy accounting, and the breadth of the setup guides.
Tenvik has none of those. **This is a genuine gap**, and failover is the one
that costs an ISP money: without it, a FreeRADIUS outage takes every PPPoE
subscriber offline.

**Where Tenvik is ahead.** The stock-schema discipline. Splynx's own
documentation warns that a writer which puts reply attributes in `radcheck`
"passes against a fake and fails against FreeRADIUS" — and then writes the
subscriber into `radreply` where it belongs. Tenvik's writer was checked
against the real schema.

**Splynx's own limitation:** on MikroTik, DHCP reports accounting to Splynx
only when queues are applied dynamically via RADIUS; queues created via the
API report no accounting statistics. That is a trap Tenvik should know about
before it claims DHCP accounting.

---

## 4. Network management

### Routers and vendor breadth — **the widest gap in the product**

Splynx documents setup guides for **MikroTik** (DHCP, PPPoE with PPTP/L2TP/
OVPN, hotspot, OpenVPN, static IP via API, local DHCP via API, wireless ACL),
**Cisco** (IOS, IOS-XE, ASR 9010), **Juniper** (JUNOS PPPoE), **Ubiquiti**
(EdgeRouter PPPoE, wireless auth), **Cambium**, **Huawei GPON OLT** (paid
add-on), **Huawei NE NetEngine**, **netElastic vBNG**, **Linux Accel-PPP**
(PPPoE and IPoE), **DHCP Option 82**, and Openserve PPPoE-over-L2TP.

Tenvik implements **MikroTik deeply** — its own RouterOS client, 1,799 lines,
speaking the wire protocol directly with no dependency — and projects RADIUS
attributes for Cisco and Ubiquiti, but it drives those two through RADIUS
only. It does not drive a Cisco or Ubiquiti device directly.

**The MikroTik depth is genuinely comparable.** Splynx's own MikroTik
capability is queue-tree management with multi-router mirroring (authenticate
on one router, queue on a second, mirror to a third). Tenvik has the same
primitives: `configureRadius` wires a router to a RADIUS server idempotently
and reports which steps were already right; simple queues, hotspot profiles,
walled garden, IP pools, DHCP servers and address lists are all written
directly; PPPoE secrets and hotspot users are created and removed.

**Where Splynx is ahead, decisively:** the vendor count. An ISP with a mixed
estate cannot run Tenvik's console for the Cisco side. This is the single
biggest item on the gap list.

### IPv6 — **planned in Tenvik, deep in Splynx**

Splynx's IPv6 model is a documented hierarchy: a `/32` from the registry →
`/48` per site or NAS → a `/64` delegated to the customer's LAN, with two
IPv6 assignments per service (the WAN address and the delegated prefix), and
NDP/SLAAC at the endpoint. Native since v3.0.

Tenvik has six IPv6 references and the feature ledger says **planned**. For a
Kenyan ISP this is a live commercial question — RIPE/AFRINIC allocation and
delegation is table stakes in 2026.

### IPAM — **thin in Tenvik**

Splynx has a RootNet→EndNet hierarchy, network categories, location binding,
static reservations, IP locking on assignment, mass ping of a subnet, **split
and merge of subnets**, a graphical map with non-responding addresses marked,
configurable IP host categories, and a utilisation alert at 90%.

Tenvik has `lib/ipam.ts` and ten references. IP allocation and reservation
exist. The hierarchy, the split/merge and the map do not.

### Discovery — **Tenvik is ahead**

Splynx ships "MikroTik Discover and Export" as an **add-on** — auto-discovery
of MikroTik devices and export into the platform.

Tenvik has discovery built in: MNDP, SNMP, a port scan, web-interface
identification, and an adopt flow that proves the device is what it claims and
then wires it. It is not an add-on; it is part of the network model.

### TR-069 / ACS

Splynx's ACS is a front-end on GenieACS — auto-provisioning, remote reboot,
SSID and password changes (which the subscriber can also do from the portal),
mass firmware upgrades, per-device traffic, ping/traceroute, a built-in Wi-Fi
analyser, device factory-reset, file upload. It is a **separately licensed
add-on** at $100/month per 1,000 devices, despite the pricing page's "no paid
feature modules" claim. Tenvik has one descriptive mention and nothing else.

### Network monitoring

Splynx: SNMP v1 and v2 per device, ICMP ping, RRD, weathermaps showing
topology and live link usage, ping and traceroute tools, hardware records with
GPS polygons, and SSH-based **configuration backup and change tracking**.

Tenvik: SNMP exists (81 references), router health, and connection state. No
weathermap, no RRD, no configuration backup.

---

## 5. Subscriber self-service

**Splynx.** A white-label portal plus **three mobile apps** — customer, field
technician and support agent — for Android and iOS. The portal covers invoices,
usage, plan changes, saved payment methods, automatic recurring charges,
top-ups, direct payment links, and a blocked-customer payment page. Per-channel
notification opt-in/opt-out by group, controllable by the subscriber, with
Account & Security notifications that cannot be disabled.

**Tenvik.** `lib/portal/` and nine portal pages: login, pay, invoices, plan,
tickets, top-up, usage, verify. Live. M-Pesa payment and top-up from the
portal. Voucher redemption.

**Where Splynx is ahead.** The mobile apps. A portal without an app is a
material commercial difference for an ISP competing on experience.

**Where Tenvik is ahead.** The M-Pesa mechanics inside the portal, for the
same reason as above.

---

## 6. CRM, ticketing and field service

**Splynx.** Leads, quotes, contracts and e-signature since v6.0. A full
ticket lifecycle with queues, a communication log, WhatsApp as a native
channel since v5.2, and SLA monitoring on fixed 3/6/9-hour buckets. Field
service scheduling as first-class objects: reporter, address, GPS, related
customer/lead/network site/service, priority, assignee, scheduled window,
duration, checklist templates, workflow statuses, task labels, **travel time
in and out**, watchers, and a calendar. Google Calendar sync. Customer
self-scheduling of appointments is *not* documented. Mobile apps for the field
technician and the support agent.

**Tenvik.** Tickets are live. `technician_jobs` is a real table with audit
actions for created and completed. Stock and movements is partial. Field work
orders are planned. SLA: **zero** — no SLA engine at all.

---

## 7. Inventory, accounting, reporting, API

**Inventory.** Splynx has it. Tenvik has it partially — a device inventory
keyed on board type and serial with movement history, but no discovery of
swapped-out devices, which Splynx's own material admits as a limitation of
theirs too.

**Accounting integrations — the second widest gap.** Splynx supports **seven**:
Xero, Sage, QuickBooks, NetSuite, Zoho Books and others, with a "3×S → 3×P"
model (sends three things to the accounting system, pulls three back),
inbound reconciliation, bank reconciliation, activation fees of $1,000 for
NetSuite and Zoho Books, and custom development at $70/hour.

Tenvik has **zero**. No Xero, no Sage, no QuickBooks, no bank reconciliation.
The ledger exists and is the right shape for it; the connector does not.

**Reporting.** Splynx has a fixed catalogue of reports and dashboards. There is
**no custom report builder** — that is their limitation. Tenvik has live
analytics, including an advanced view.

**API.** Splynx: 358 paths, ~700 operations, 24 tags, an OpenAPI spec, webhooks
and hooks, and — genuinely notable — an **MCP server** in v6.0 (admin-only,
subscriber access is blocked). Tenvik: three `/api/v1` paths, API keys,
webhooks, and a full internal API. **Tenvik's public API is roughly two orders
of magnitude smaller.**

---

## 8. The one architectural difference

Splynx is **multi-tenant by partner**: a "partner" is an organisation, partners
scope what they can see, and some features are partner-specific. It is one
database with a partner column.

Tenvik is **multi-tenant by row-level security**: every business table carries
a `tenant_id`, every read and write runs inside `withTenant()`, and the
database refuses a write that is outside the context. The account layer is
Tenvik's own — one identity, one credential, membership as the only grant, and
**no platform superuser at all**.

Neither is wrong. But they imply different futures:

- Splynx's model makes "reseller" and "partner-scope" first-class, which is
  how it sells to ISPs that resell.
- Tenvik's model makes **the platform itself** incapable of reading a
  customer's data. That is a stronger security property to sell, and it is the
  reason the account layer was rebuilt rather than extended.

---

## 9. What Splynx has that we did not know we needed

Ranked by how much it costs an ISP not to have it.

1. **RADIUS failover.** Active-active with a four-hour sync. Without it, a
   FreeRADIUS restart is an outage for every PPPoE subscriber. This is a
   direct availability commitment and Tenvik cannot make it today.
2. **Vendor breadth beyond MikroTik.** Cisco, Juniper, Ubiquiti, Cambium,
   Huawei GPON, Huawei NE, netElastic, Accel-PPP. An ISP with a mixed estate
   is locked out of the console. Eight documented vendors against one.
3. **Accounting integrations.** Seven systems, plus bank reconciliation. Every
   ISP's finance department uses one of them, and the connector is what makes
   the platform stick.
4. **IPv6 delegation.** `/32` → `/48` → `/64`. Table stakes for an allocation.
5. **Field service scheduling** with travel time, checklists and workflow
   status — and a technician mobile app.
6. **Mobile apps.** Customer, field technician, support agent.
7. **TR-069 / ACS.** Auto-provisioning CPE and remote firmware. Paid add-on
   for them; differentiator for us.
8. **Local authorization on the router** — DHCP leases, PPP secrets and
   hotspot users kept on the router so customers connect when the platform is
   down. A genuinely good idea.
9. **Administrative AAA.** Network-device logins validated against the RADIUS
   database, with authorization levels, across hundreds of routers and APs.
10. **Configuration backup and change management** over SSH.
11. **Weathermaps, RRD, mass ping, split/merge subnets, IP categories.**
12. **A public API worth having** — 358 paths, an OpenAPI spec, and an MCP
    server.
13. **Reminder scheduling and a collection-cycle configuration**: blocking
    period, grace period, minimum balance, three reminder tiers.
14. **Cash-desk restricted roles.**
15. **Reseller/partner scoping.**

## 10. What Tenvik has that Splynx does not

1. **M-Pesa with real mechanics.** STK push, callback, settlement,
   reconciliation. Splynx's is a one-line catalogue entry.
2. **eTIMS — Kenya Revenue Authority e-invoicing.** A full client: initiation,
   document packing, receipt QR, an explicit production/sandbox switch, and
   certification checks before anything is sent. Splynx has nothing. For a
   Kenyan ISP this is not a feature, it is compliance.
3. **A ledger the database defends.** An unbalanced journal entry cannot be
   committed.
4. **No platform superuser.** There is no admin flag on an identity, no global
   role, and no URL that grants more than a membership. The only privileged
   thing in the system is the database's own refusal.
5. **One credential per person**, stored once, and re-validated on every
   request — so revoking a member kills their session immediately rather than
   at token expiry.
6. **Its own RouterOS client**, with no third-party dependency, TLS support
   for `api-ssl`, a legacy-challenge fallback for old routers, and an
   idempotent "wire this router to RADIUS" flow.
7. **Discovery as part of the product**, not as an add-on.
8. **An audit trail that names the person**, including platform-level actions
   that have no organisation.
9. **A free-radius-free deployment story** — the platform writes the standard
   FreeRADIUS tables, so an operator can drop back to stock FreeRADIUS at any
   time.

---

## 11. Where Splynx is weaker, and we can beat them

Their own documented limits, each one an opportunity:

- **No payment-gateway failover.** Documented nowhere.
- **No custom report builder.** The catalogue is fixed.
- **No multi-currency.** One global currency setting.
- **No payment-gateway redundancy**, no Flutterwave, and no Kenya-specific
  rail beyond the one-line M-PESA add-on.
- **SLA is fixed-bucket**, not target-based, not business-hours aware.
- **NetFlow is an API enum only** — no interface, no guide.
- **Walled garden is thin** — DNS redirect and reject pools, no builder.
- **Credit notes synced to accounting cannot be deleted.**
- **Sendmail transport removed in v6.0** with no automatic conversion.
- **"Select only visible rows" is still a feature request** in v6.0.
- **MCP is admin-only.**
- **Live bandwidth for non-MikroTik or IPoE subscribers needs a LibreQoS
  server** the ISP has to deploy themselves.
- **MikroTik DHCP accounting only reports when queues are applied dynamically
  via RADIUS.**
- **No sFlow, no BGP management.**

---

## 12. The ordered gap list

If the goal is Splynx-class coverage, this is the order the work should take,
by what an ISP actually pays for.

| # | Item | Why now |
|---|---|---|
| 1 | **RADIUS failover** | Availability of the whole platform's core. |
| 2 | **Accounting integrations (Xero first)** | The finance department decides renewal. |
| 3 | **Vendor breadth — Cisco, then Ubiquiti** | Unlocks mixed estates. |
| 4 | **IPv6 delegation** | Allocations and regulatory pressure. |
| 5 | **Field service scheduling** | The operational cost centre of an ISP. |
| 6 | **IPAM depth** — hierarchy, split/merge, map | Follows from 3; a big ISP cannot run on flat IP lists. |
| 7 | **Customer mobile app** | The commercial face of the product. |
| 8 | **Collection-cycle configuration** — grace period, minimum balance, reminders | Turns arrears handling from code into settings. |
| 9 | **Public API — 358 paths is the target, not 3** | Everything else is built on it. |
| 10 | **TR-069 / ACS** | Differentiator for CPE-heavy estates. |
| 11 | **Network monitoring** — weathermap, RRD, config backup | Operational trust. |
| 12 | **SLA engine** | Support quality, and Splynx's is weak. |

**And the three that are not on the list because they are already done, and
done in a way Splynx's is not:** M-Pesa, eTIMS, and the ledger.
