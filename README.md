<div align="center">

<img src="artifacts/readme/01-platform.png" alt="The Tenvik platform: billing, collection, provisioning and the subscriber portal" width="900" />

# Tenvik

**The operating system for a Kenyan ISP.**
Billing that reconciles. M-Pesa that settles. A network that provisions itself.

</div>

---

## What this is

Tenvik runs an internet service provider's business and its network from one
place. It bills subscribers, takes their money, and pushes that state out to
the routers, the RADIUS server and the customers themselves.

It is built for the way an ISP in Kenya actually works: **M-Pesa Daraja** with
the STK push wired end to end, **eTIMS** e-invoicing to the Kenya Revenue
Authority, a **double-entry ledger the database itself refuses to let go
unbalanced**, and **FreeRADIUS** written into with the stock tables so you can
drop back to stock FreeRADIUS whenever you want.

![The operator console](artifacts/readme/02-console-dashboard.png)

## Who it is for

An ISP operator with subscribers, plans, a router or two, and staff who need
to know what happened to Grace Wanjiru's account without reading a database.

- **Billing** — recurring and prepaid charges, proration on a plan change,
  invoices, credit notes, taxes, and a ledger where every shilling is a
  journal entry that cannot be edited — only reversed, pointing back at the
  original.
- **Collection** — M-Pesa STK push from the console and from the customer's
  own portal, C2B callbacks, reconciliation against the paybill, arrears and
  dunning, and automatic suspension and reactivation on the network.
- **Network** — MikroTik driven directly over its own API, RADIUS written into
  the standard FreeRADIUS tables, PPPoE secrets, hotspot vouchers, simple
  queues, DHCP, walled garden, and CoA to push a throttle or a disconnect.
- **Discovery** — find the MikroTiks on your network, prove what they are, and
  adopt them. Not an add-on. Part of the product.
- **The people** — one account each, with their own organisations, their own
  sessions, and their own place to change their password.

![Subscribers](artifacts/readme/03-console-subscribers.png)

## The three things worth looking at

### The ledger cannot be wrong

Every shilling that moves becomes a journal entry. A mistake is corrected by
posting a **reversal** that points back at the original — so the history of
what you billed and why survives every correction an accountant makes in month
three.

And the database refuses to commit an entry whose debits do not equal its
credits. That is not a rule the code follows and might forget. It is the
database declining the write.

### Kenya is not a footnote

Most ISP billing platforms treat local rails as an afterthought. Tenvik treats
them as the product.

**M-Pesa Daraja** is implemented properly: the STK push, the callback, the
settlement path and the reconciliation — not a gateway plugin with a one-line
description. **eTIMS** is a full client against the Kenya Revenue Authority:
invoice initiation, document packing, the receipt QR, an explicit
production/sandbox switch, and a certification check that refuses to send a
document to KRA for a tenant that has not been certified.

![Invoicing](artifacts/readme/04-console-billing.png)

### There is no back office

This is the part that is different, and it is architectural rather than
cosmetic.

There is no admin panel, no `/admin` URL, no operator console and no platform
superuser. There is no flag on an identity that says "this person can see
everything", because there is nothing to set. An organisation's administrator
is an administrator **of that organisation** — granted by one membership, and
nobody at all in the next one.

What a person may see comes from their memberships and from nothing else. Not
from the shape of the URL they typed, and not from a role that outranks a
tenant.

![Members and invitations](artifacts/readme/11-members.png)

## The platform area

An organisation is a first-class thing a person belongs to, rather than a
property of a staff row. You sign up, you land in the platform home with no
organisation, and from there you create one or accept an invitation into one.

![Your organisations](artifacts/readme/10-organisations.png)

An invitation is a **link, and the link is the secret**. It works once, it
expires, it can be revoked, and the address it was sent to is only where the
link went — anybody who is signed in when they click it may accept, and the
membership belongs to *them*, not to whoever the email was addressed to.

## The subscriber's side

The customer portal is where a subscriber pays a bill, checks their usage,
changes their plan, buys a top-up, raises a ticket, and redeems a voucher.

![The subscriber portal](artifacts/readme/13-portal.png)

## The network

| | |
|---|---|
| **MikroTik** | Driven directly over the RouterOS API — the client speaks the wire protocol itself, with no third-party dependency, TLS for `api-ssl`, and a fallback for routers old enough to answer a login with a challenge. |
| **RADIUS** | The standard FreeRADIUS tables, written with the platform's own writer and verified against the unmodified schema. |
| **Discovery** | MNDP, SNMP, port scanning and the web interface, then an adopt flow that proves what the device is before it is trusted. |
| **Queues, vouchers, DHCP, walled garden** | Written to the router, idempotently, so "apply" can be run as often as you like. |

![The network](artifacts/readme/06-console-network.png)

## The honest feature list

The product keeps its own ledger of what is live, what is being connected and
where it is headed — and the console shows it rather than hiding it.

**Live:** subscriber records, plans and pricing, subscriptions and trials,
invoicing, M-Pesa collection, arrears and dunning, plan economics, the
double-entry ledger, tickets, hotspot vouchers, the customer portal, the
hotspot portal, staff and roles, the audit trail, API keys and webhooks, and
network sites.

**Partial:** RADIUS authentication and accounting, IPv4 addressing and IPAM,
the MikroTik API, fair-use policy, the hardware estate, NAS types, stock and
movements.

**Planned:** RADIUS failover, IPv6 addressing, CPE management, NetFlow
accounting, IP host categories, pre-shared keys, traffic classes, coverage
maps, field work orders.

There are no pretend buttons and no mock numbers on the other side of this
list.

![Plans](artifacts/readme/05-console-plans.png)

## Where it stands against the field

The comparison against [Splynx](docs/splynx-comparison.md) is written out in
full, feature by feature, at operational depth — including the places where
Splynx is ahead and the three places where Tenvik is genuinely better.

Short version: **billing, subscribers and support are done; the network pillar
is where the remaining work is.** And on Kenyan rails and on the ledger,
Tenvik is ahead.

## The website

The public site is its own thing: a near-black ground, hairline structure and
one accent, drawn in the arrangement a good technical site uses rather than
the arrangement a brochure uses.

**Five pages, not nine.** `/about`, `/security` and `/integrations` were
folded into the pages they belonged to — the story and the security model
into `/platform`, the MikroTik procedure into `/docs` — and their URLs still
work as permanent redirects.

**One place decides how it looks.** Every colour on the site is in
`tailwind.config.ts` under `colors.site`; the structure is in
`app/globals.css`; the kit is in `components/site.tsx`; the navigation and
the list of what exists is in `lib/site-content.ts`. No page owns a colour or
a link, so the whole site can be re-skinned from a single edit.

**The centrepiece** is `components/network-canvas.tsx`: a bundle of fibre
drawn on a canvas, with light running along it. It is about 6 KB of
JavaScript instead of a video file, it stops when it scrolls out of view,
and it draws one still frame when the reader has asked for no motion.

The operator console and the customer portal keep their own surfaces. They
are products, not brochures, and a subscriber's phone screen is not a
marketing surface.

## Running it

For the people who are going to change the code rather than use it:

```bash
pnpm install
pnpm db:setup          # push the schema, apply the migrations, verify the RLS
pnpm dev               # http://localhost:3000
```

The database is the one thing it needs. `scripts/pg-bootstrap.sh` brings a
local PostgreSQL up on port 5433 with the stock FreeRADIUS schema alongside it,
so the RADIUS writer can be exercised against a real FreeRADIUS database
rather than a fake one.

```bash
pnpm gate                                   # the deployment gate
```

The checks worth knowing about:

| | |
|---|---|
| `pnpm db:verify` | proves the row-level security is actually there, and that it was not widened |
| `pnpm db:backfill-clerk` | migrates the three legacy account cohorts and reports the count for each |
| `node scripts/verify-radius-live.ts` | writes to a real FreeRADIUS database and checks what FreeRADIUS would read |
| `node scripts/verify-routeros-live.ts` | the same for a real router |
| `node scripts/shoot-readme.mjs` | regenerates the pictures in this file |

## Where things are

| | |
|---|---|
| `lib/auth.ts` | the session: one identity, an optional organisation, re-validated on every request |
| `lib/identity.ts` | the person, the one credential, and the only function that writes a membership |
| `lib/invitations.ts` | the token: hashed at rest, single use, expiring, revocable |
| `lib/organisations.ts` | the organisation: creation, archiving, the platform home |
| `lib/billing/`, `lib/ledger/` | charges, invoices, the journal |
| `lib/payments/` | M-Pesa Daraja, C2B, settlement, Airtel |
| `lib/radius/` | the FreeRADIUS writer, per vendor, plus CoA |
| `lib/network/routeros.ts` | the MikroTik client, written against the protocol |
| `lib/network/discovery/` | MNDP, SNMP, scanning, and adoption |
| `lib/etims/` | the Kenya Revenue Authority |
| `components/site.tsx` | the marketing site kit: header, footer, buttons, cards, tables |
| `components/network-canvas.tsx` | the fibre bundle on the home page |
| `lib/site-content.ts` | the site's navigation, its footer and its page inventory |
| `tailwind.config.ts` → `colors.site` | every colour the public site uses |
| `docs/multi-tenancy.md` | the account model, and the three rules it does not break |
| `docs/splynx-comparison.md` | the comparison, feature by feature |
