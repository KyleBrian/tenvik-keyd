## Official downloads

**Download Tenvik from [GitHub Releases](https://github.com/KyleBrian/tenvik-keyd/releases).**
Each release identifies its platform and version. The release notes explain which file to choose and how to install it.

| Platform / file | Use |
|---|---|
| **Android APK** (`.apk`) | Install directly on an Android phone or tablet. This is the normal Android download. |
| **Android App Bundle** (`.aab`) | Google Play distribution. It is not the normal file for direct installation. |
| **Windows installer** (`.exe`) | Windows desktop installation. The installer may be unsigned if the release signing certificate is not configured. |
| **Linux AppImage** (`.AppImage`) | Linux desktop installation. |
| **macOS DMG / ZIP** (`.dmg` / `.zip`) | Universal Intel and Apple Silicon packages. They are currently unsigned and not notarized; Gatekeeper may warn or block first launch. macOS automatic updates are disabled. |

Only assets actually attached to a published Release are official downloads. An Actions build artifact is a temporary CI download and is not a public product release.

---

<div align="center">

# Tenvik

**The operating system for a Kenyan ISP.**
Billing that reconciles. M-Pesa that settles. A network that provisions itself.

</div>

---

## What this is

Tenvik runs an internet service provider's business and its network from one
place. It bills subscribers, takes their money, and pushes that state out to
the routers, the RADIUS server and the customers themselves.

It is built for the way an ISP in Kenya actually works: **M-Pesa Daraja**
with the STK push wired end to end and **Airtel Money** beside it, **eTIMS**
e-invoicing to the Kenya Revenue Authority, a **double-entry ledger the
database itself refuses to let go unbalanced**, and **FreeRADIUS** written
into with the stock tables, so you can drop back to stock FreeRADIUS whenever
you want.

Three surfaces sit on that one platform, and they are three products rather
than three pages: the **operator console** the staff work in, the
**customer portal** the subscriber works in, and the **hotspot portal** a
walk-in customer works in on their phone.

![The operator console](artifacts/readme/02-console-dashboard.png)

## Who it is for

An ISP operator with subscribers, plans, a router or two, and staff who need
to know what happened to a customer's account without reading a database.

- **Billing** — recurring and prepaid charges, proration on a plan change,
  invoices, credit notes, taxes, and a ledger where every shilling is a
  journal entry that cannot be edited — only reversed, pointing back at the
  original.
- **Collection** — M-Pesa STK push from the console and from the customer's
  own portal, Airtel Money, C2B callbacks, reconciliation against the
  paybill, arrears and dunning, and automatic suspension and reactivation on
  the network.
- **Network** — MikroTik driven directly over its own API, RADIUS written
  into the standard FreeRADIUS tables, PPPoE secrets, hotspot vouchers,
  simple queues, DHCP, walled garden, and CoA to push a throttle or a
  disconnect.
- **Discovery** — find the MikroTiks on your network, prove what they are,
  and adopt them. Not an add-on. Part of the product.
- **The people** — one account each, with their own organisations, their own
  sessions, and their own place to change their password.

![Subscribers](artifacts/readme/03-console-subscribers.png)

## What an operator actually does with it

### The operator console

The console is the working surface. Its screens are grouped the way the work
is, and every one of them answers a question an operator is holding.

| | |
|---|---|
| **Setup guide** | one clear path from an empty account to a working MikroTik-backed ISP |
| **Dashboard** | the state of the business, in one sheet: cash collected, subscriptions still paying, arrears by age |
| **Action centre** | everything that needs a decision, worst first |
| **Reports** | revenue, subscriber movement, collections |
| **Platform analytics** | what the system did, whether it worked, and who used it |
| **Capability map** | every surface the platform has, and where it lives — one list, in `lib/console/features.ts`, not two |
| **Subscribers, Subscriptions, Plans** | the service relationship: who is on what, and what each plan becomes on the router |
| **Customers** | one customer's history — contacts, service changes, notes, payments, network events — in the order they happened |
| **Tickets, Work orders** | subscriber issues, and the installations and repairs behind them, assigned and tracked to the subscriber record |
| **Invoices, Payments, Arrears, Plan economics** | the bill, the collection, what is owed and how old it is, and what each plan is worth against what it is not collecting |
| **MikroTik & RADIUS, Networking desk** | the routers themselves, the RADIUS server, the queues, DHCP and the walled garden |
| **Router accounts, Access accounts** | the usernames and secrets read back off the routers compared against the ones being billed, and the platform's own copy of every subscriber's login |
| **Sites, Equipment, Warehouse and inventory** | where the service is delivered, what the ISP owns, and what is in stock or out with a customer |
| **Usage & FUP** | who is close to their cap, who has been throttled and why, what the CoA actually did, and what the network carried |
| **IP pools, Provisioning health** | the address space, and which subscribers can actually connect |
| **Hotspot vouchers, Hotspot portal** | prepaid codes for walk-in customers, the counter where they are sold, and the page the customer lands on |
| **Settings, Automation, Integrations** | trials, dunning, branding, tax, security, notifications, the portal, the hotspot, plan defaults, payments, support and access — each with its defaults; the platform's own background work; scoped API keys and webhook destinations |

![Billing](artifacts/readme/04-console-billing.png)

### The customer portal

The subscriber's own place. They sign in with an account number and the phone
number on the account, and a PIN by SMS — never with a password — and from
there they can check their usage against the plan's cap, read their
invoices, pay a bill, change their plan, buy a top-up and raise a ticket.

![The subscriber portal](artifacts/readme/13-portal.png)

### The hotspot portal

The captive portal is tenant-branded and served from the operator's public
domain. RouterOS redirects the handset through its local HotSpot
`login.html` handoff to the hosted portal; the portal then returns the
credentials to the router's own login endpoint. For HTTP-CHAP, the handoff
computes the RouterOS challenge response rather than sending a plain
password to a CHAP-only login. If the browser cannot reach the router login
address (for example, because of NAT or subnet separation), the portal
provides a controlled fallback with the credentials and instructions.

A walk-in customer has three main journeys:

1. **Redeem a voucher.** Enter a prepaid code purchased from the operator.
   The voucher is resolved within the operator's tenant and its assigned
   router scope, then provisioned to the matching MikroTik / RADIUS target.
2. **Buy a package.** Choose an active HotSpot plan, start an M-Pesa STK
   payment, and wait for the payment status. Once settlement is confirmed,
   the pending subscription is activated and pushed to the network. The
   portal reports payment success separately from network provisioning, so
   a router/RADIUS failure is not misreported as a failed payment.
3. **Payment status and retry.** A package purchase is associated with a
   customer phone number and payment intent. The portal can retry checking
   that payment and its provisioning state. Phone-number-only credential
   recovery is deliberately not enabled yet: a phone number must first be
   verified with a one-time code. Voucher customers should retain their code
   until that verified recovery flow is available.

The operator controls portal title, tagline, logo, accent colour, support
contacts and whether packages are shown. The package catalogue is read from
that tenant's active HotSpot plans; unrelated plans and other operators'
plans are not exposed.

#### HotSpot package policy

A HotSpot plan keeps distinct controls for different kinds of limits:

| Policy | Meaning |
|---|---|
| Session timeout | Maximum duration of one router session |
| Cumulative online-time allowance | Total connected time allowed across sessions |
| Maximum devices | Simultaneous device limit for the voucher/service |
| Fair-use allowance | Usage threshold that triggers a reduced-speed policy |
| Hard HotSpot traffic quota | Separate traffic ceiling for the prepaid package |

The fair-use allowance and hard traffic quota are not interchangeable.
Fair-use enforcement can throttle a live session; the hard quota is an
access ceiling. The policy is projected to RouterOS HotSpot profiles and
FreeRADIUS using the relevant session, shared-user, port-limit and
traffic-limit attributes. A plan's configured limits are also returned to
the customer portal as separate usage values.

#### Voucher and customer-device controls

Operators can organise voucher stock into named, paginated batches and bind
a batch to a specific router. Voucher lookup uses a tenant-bound HMAC hash;
the bearer code is stored encrypted so it can be retrieved for authorised
operational workflows without keeping a plaintext lookup value. Batch
withdrawal is limited to unused, unexpired vouchers.

The customer portal exposes voucher history and device associations. A new
device registration must prove that the submitted MAC address belongs to
the customer's voucher username in a live RouterOS active session. Removing
a device revokes matching hotspot cookies before disconnecting the active
router session. At present, `maxDevices` is checked when customers register
voucher devices and is also projected to RouterOS shared-user / RADIUS
Port-Limit controls for concurrent sessions. Those controls constrain
counts, not device identity; the exact product meaning across registered
devices and simultaneous sessions still needs final reconciliation.

**Boundary:** the customer MAC registry is not a RouterOS or FreeRADIUS
authentication allowlist. An unregistered MAC can still authenticate if it
has valid voucher credentials and a session slot is available. Enforcing
registered MAC identity in both local RouterOS and RADIUS authentication,
including safe behaviour for MAC randomisation and removed devices, is
tracked separately in
[issue #110](https://github.com/KyleBrian/tenvik-keyd/issues/110).

#### Usage and fair-use processing

Usage ingestion selects an accounting source per subscription from its
resolved authentication authority: FreeRADIUS accounting for central-RADIUS
subscribers, or RouterOS session snapshots for local-auth subscribers. A
tenant can use both without combining the same subscriber's counters from
both sources. Router wiring requests 300-second PPP interim updates and
configures active HotSpot profiles to honour the interval returned by
FreeRADIUS. It stores counter observations, calculates deltas from prior
samples, and allocates usage to the subscriber's billing-period windows. Repeated cumulative
counters are not added as if they were new traffic, and rollups are written
idempotently. Boundary allocations and first-observation baselines are
identified as estimated rather than presented as exact measurements.

The worker evaluates fair-use policy against the persisted rollups and
queues enforcement. Live throttling uses the appropriate RADIUS CoA or
RouterOS queue path. FastTrack can bypass simple queues, so the worker
detects that condition and records a degraded enforcement state instead of
claiming a throttle succeeded when the packet path may bypass it.

#### Payment and provisioning transaction boundary

A successful payment and a working network session are separate states.
The payment intent and provider callback establish the financial result;
the settlement path records the payment and its ledger effects. The portal
polls the payment status and can activate a pending subscription inline so
a customer does not have to wait for the next worker interval. The
background settlement/provisioning worker may observe the same payment,
which is why activation and provisioning are designed to be idempotent.

Voucher redemption is protected against concurrent requests: the
transaction locks the tenant-scoped voucher row and re-checks status and
expiry before marking it used and creating or activating the associated
service. Router/NAS scope is validated again during redemption and
provisioning retries. This prevents two simultaneous requests from
successfully spending the same voucher or moving it to a different router.

### The public site

Five pages: `/`, `/platform`, `/pricing`, `/docs` and `/contact`. The site
is its own thing — a near-black ground, hairline structure and one accent —
and it has its own component kit in `components/site.tsx`; the console's kit
is a different set of components.

## There is no back office

This part is architectural rather than cosmetic.

There is no `/admin` URL, no cross-tenant console and no platform superuser.
There is no flag on an identity that says "this person can see everything",
because there is nothing to set. An organisation's administrator is an
administrator **of that organisation** — granted by one membership, and
nobody at all in the next one.

What a person may see comes from their memberships and from nothing else. Not
from the shape of the URL they typed, and not from a role that outranks a
tenant. The route registry in `lib/routes.ts` decides which role may open
which screen and which endpoint, and the same decision is applied at both
doors: hiding a page from the sidebar is not access control.

The database agrees. Every tenant-scoped table carries a row-level security
policy bound to a transaction-local setting, so a query that forgets its
tenant clause returns nothing rather than another operator's subscribers.

## The stack

Next.js 15 on the App Router, React 19, TypeScript in strict mode, Tailwind
for the styling, Prisma 6 against PostgreSQL, and Zod for the request
bodies. One database, one schema, one migration runner.

The console, the customer portal, the hotspot portal and the public site are
the same application on the same deployment, reading the same tables. The
only thing that separates them is which session they will accept.

Money is `BigInt` minor units and never a float. Bytes are `BigInt` too: a
month of traffic overflows a double's byte precision, and the platform has
no idea how big a petabyte is until somebody's customers have used one.

## The data model

| | |
|---|---|
| `tenants`, `identities`, `tenant_memberships`, `staff_users`, `invitations`, `sessions` | the organisation, the person, the one credential, and the memberships that decide what they may see |
| `customers`, `plans`, `price_list_versions`, `subscriptions`, `vouchers` | the service relationship and what it costs |
| `invoices`, `payment_intents`, `payment_events`, `payment_allocations`, `refunds`, `credit_notes`, `tax_rates`, `fiscal_periods` | the bills and the money behind them |
| `ledger_accounts`, `journal_entries`, `journal_lines` | the journal. A deferred constraint trigger refuses to commit an entry whose debits do not equal its credits, so a bug in the application cannot produce an unbalanced ledger |
| `nas_devices`, `radius_provisions`, `ip_pools`, `ip_allocations`, `sites`, `router_health`, `network_session_logs`, `usage_rollups` | the network, and what it carried |
| `equipment`, `equipment_movements`, `discovered_devices`, `discovery_jobs`, `site_collectors` | the estate, and the finding of it |
| `tickets`, `technician_jobs`, `leads`, `notifications`, `notification_templates`, `usage_alerts`, `dunning_actions` | the work around the subscriber |
| `job_queue`, `audit_logs`, `api_keys`, `webhook_endpoints`, `webhook_deliveries`, `tenant_settings`, `etims_configs`, `portal_sessions`, `portal_otps` | the platform itself: its background work, its record of who did what, and the settings that make it this operator's |

## Running it

For the people who are going to change the code rather than use it.

### The environment

Copy `.env.example` to `.env` and fill it in. The core runtime values are:

| | |
|---|---|
| `POSTGRES_PRISMA_URL` | the application database. The Prisma schema reads this name — `DATABASE_URL` is an alias the platform's own scripts accept, so setting only that one leaves the application unable to connect |
| `APP_ENCRYPTION_KEY` | 32 bytes of hex, for personal data at rest |
| `APP_URL` | the public origin used for email links and payment callbacks |
| `DEFAULT_VAT_RATE` | the tax rate as a fraction — `0.16`, not `16` |
| `AUTH0_DOMAIN` | your Auth0 tenant domain, without a protocol prefix |
| `AUTH0_CLIENT_ID` / `AUTH0_CLIENT_SECRET` | the credentials of the Auth0 Regular Web Application |
| `AUTH0_SECRET` | a separate 32-byte hex secret used to encrypt Auth0 session cookies |
| `APP_BASE_URL` | the canonical public origin; production uses `https://tenvik-keyd.vercel.app`. Keep it aligned with the Auth0 application settings |
| `RESEND_API_KEY` / `MAIL_FROM` | Tenvik-managed transactional email, such as organisation invitations and account email-change confirmations; this is not Auth0's own identity-provider email delivery |
| `SUPABASE_STORAGE_URL` / `SUPABASE_STORAGE_BUCKET` / `SUPABASE_SERVICE_KEY` | optional server-side object storage; keep the service key server-only |

The ones that turn features on rather than switch them off: `RADIUS_DB_URL`
for the FreeRADIUS accounting database, `ROUTEROS_USER` and
`ROUTEROS_PASSWORD` for the routers, `HOTSPOT_SESSION_SECRET` for the
captive portal, `CRON_SECRET` for the worker, `APP_BACKUP_KEY` for the
backups, `REDIS_URL` for the shared cache, `ETIMS_ENVIRONMENT`,
`ETIMS_BHF_ID` and `ETIMS_CMC_KEY` for the KRA,
`MOBILESASA_API_TOKEN`, `MOBILESASA_SENDER_ID`, `MOBILESASA_OTP_SENDER_ID`, `MOBILESASA_DLR_CALLBACK_URL` and `MOBILESASA_WEBHOOK_SECRET` for SMS and delivery reports, plus
`AFRICASTALKING_USERNAME` and `AFRICASTALKING_API_KEY` for WhatsApp, `SUPPORT_EMAIL` and `SUPPORT_PHONE`
for the address customers are given, `DIAGNOSTIC_TOKEN` for the endpoint
that says why the database is unreachable, and `PORTAL_DEFAULT_TENANT_SLUG`
for a deployment that hosts more than one operator.

**Authentication status:** the current operator identity implementation is Auth0.
Supabase Storage is used for object storage where configured; that does not mean
Supabase Auth is live. The Supabase Auth migration is tracked in
[issue #98](https://github.com/KyleBrian/tenvik-keyd/issues/98) and is not
complete. Keep the Auth0 configuration until sign-in, verification, recovery,
native login, session revocation and RLS identity mapping have all been migrated
and accepted.

`APP_BACKUP_KEY` must be different from `APP_ENCRYPTION_KEY` and must be
stored somewhere else: a backup encrypted with the key that sits beside the
data is a copy, and a copy does not survive the thing that destroyed the
original.

For Auth0, enable the Database connection and email verification. In the
Auth0 Regular Web Application settings, add the deployment's
`APP_BASE_URL/auth/callback` to **Allowed Callback URLs**, and the
`APP_BASE_URL` origin to both **Allowed Logout URLs** and
**Allowed Web Origins**. Repeat those entries for localhost when testing
locally. The SDK's callback route is `/auth/callback`; the application
then sends the verified profile through `/api/auth/bridge` to establish
Tenvik's own revocable platform session.

For server-side Auth0 user lifecycle operations, create a separate
**Machine-to-Machine Application** and authorize it for **Auth0 Management API**
with only `read:users`, `update:users` and `delete:users`. Do not grant
all Management API permissions. Set its credentials as
`AUTH0_MGMT_CLIENT_ID` and `AUTH0_MGMT_CLIENT_SECRET` in the deployment
environment. Tenvik uses the client-credentials flow on the server only; these
credentials and Management API access tokens must never reach the browser.
The regular web application credentials above remain responsible for
interactive Universal Login.

`.env.example` is the whole list, and every entry in it says what it is for.

### The database

```bash
pnpm install
pnpm db:setup          # push the schema, apply the migrations, verify the RLS, check the schema
pnpm dev               # http://localhost:3000
```

`scripts/pg-bootstrap.sh` brings a local PostgreSQL up on port 5433 with the
stock FreeRADIUS schema alongside it, so the RADIUS writer can be exercised
against a real FreeRADIUS database rather than a fake one.

### The migrations

The migrations are plain SQL in `prisma/migrations/`, applied in sorted order
by `scripts/apply-migrations.mjs` and recorded in a ledger in the database,
so a second run is a no-op and three replicas starting together take turns
instead of racing.

```bash
pnpm db:migrate        # apply every pending migration
pnpm db:status         # what this database has, and what is pending
```

`pnpm db:push` pushes the Prisma schema instead. That is what you want on a
scratch database, and not what you want on one with customers in it.

### The build

```bash
pnpm build             # prisma generate, then next build
pnpm start             # serve the build
```

### The gate

```bash
pnpm gate
```

One command, one answer. The deployment configuration, the typecheck, the
tests, the row-level security, the tenant isolation, the database against
the schema and the migration ledger, the deployment artefact, the public
pages, a production build, and the live behaviour of a signup, an
organisation, the console and the portal against a running server.

The isolation step is worth singling out: it does not ask whether the
policies exist, it tries to cross them. PostgreSQL does not apply a table's
policies to the role that owns the table, so a check that only reports "RLS
is enabled" cannot see that the only role that ever connects was exempt.

## The scripts

| | |
|---|---|
| `pnpm dev` | the development server |
| `pnpm build` | generate the Prisma client, then build the application |
| `pnpm start` | serve a build |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | the unit and integration suite, on the Node test runner |
| `pnpm lint` / `pnpm lint:fix` | ESLint over the whole tree |
| `pnpm gate` | the deployment gate |
| `pnpm db:setup` | encrypt any legacy secrets, push the schema, apply the migrations, verify the RLS, check the schema |
| `pnpm db:migrate` | apply every pending migration |
| `pnpm db:status` | what this database has applied, and what is pending |
| `pnpm db:push` | push the Prisma schema to the database |
| `pnpm db:verify` | prove that row-level security is switched on, and that it was not widened |
| `pnpm db:check` | compare the database against the Prisma schema, column by column |
| `pnpm db:studio` | Prisma Studio |
| `pnpm db:generate` | regenerate the Prisma client |
| `pnpm db:encrypt-secrets` | move credentials that are stored in the clear into the encrypted form |
| `pnpm db:backup` | take an encrypted backup of the platform database |
| `pnpm db:restore-drill` | restore the most recent backup into a throwaway database and check the row-level security survived |
| `pnpm db:backfill-identities` | backfill the identity layer for rows created before it existed |
| `pnpm db:backfill-clerk` | migrate the legacy account cohorts, and report the count for each |
| `pnpm verify:radius` | write to a real FreeRADIUS database and check what FreeRADIUS would read |
| `pnpm verify:routeros` | the same, against a real router |
| `pnpm discover:mndp` | listen for MikroTik neighbours on the segment, without the API |
| `pnpm test:e2e-isolation` | prove that one operator cannot read or write another operator's data |
| `pnpm test:e2e-radius` | prove end to end that a subscriber can authenticate against a real FreeRADIUS database |

## Deployment

**The image.** `Dockerfile` is multi-stage: the dependencies are installed
once in a stage that is thrown away, the Prisma client is generated at build
time where a failure breaks the build instead of the first request, and the
runtime stage carries only what it runs. It runs as a non-root user, with
`tini` reaping the processes Node leaves behind, and its health check is the
platform's own `/api/health` — a static file answers even when the database
is down, and an orchestrator that keeps a broken container in the load
balancer is worse than one that restarts it.

**The migrations run in the container.** The entrypoint applies them before
the application serves its first request, records what it applied, takes an
advisory lock so replicas take turns, and refuses to start if a migration
fails — a container whose schema does not match its code serves errors on
half its pages, and that is much harder to diagnose than a container that
will not come up. `SKIP_MIGRATIONS=1` is there for the operator who manages
the schema themselves.

**Vercel is the production deployment path.** `vercel.json` builds with
`scripts/vercel-build.mjs`, which applies the pending migrations before a
production build and never touches the database on a preview build. The
canonical production origin is `https://tenvik-keyd.vercel.app`; preview deployments
remain separate.

**Docker Compose is retained for self-hosted deployments and local
integration testing.** It runs Postgres, Redis, the web container, the worker
and nginx on one machine. The worker is separate so long-running jobs do not
compete with dashboard requests. Kubernetes deployment manifests are not
maintained.

**Redis is optional.** Without it the platform uses Postgres for the cache
and the rate limiter's fast path, which is correct and one round trip
slower.

**Backups are encrypted, and the drill is rehearsed.** `pnpm db:backup` is
the scheduler's command. `pnpm db:restore-drill` restores the most recent
backup into a throwaway database and checks that the row-level security
survived the restore, because a restore without them is a database where one
operator can read another operator's subscribers. The drill refuses to
restore into the live database, so `RESTORE_DRILL_DATABASE_URL` must point
somewhere else.

**The production worker is scheduled by GitHub Actions.** The
`Tenvik Worker` workflow runs every five minutes and POSTs to
`/api/jobs/run`. Set the same `CRON_SECRET` value in two places:

1. GitHub repository **Settings → Secrets and variables → Actions → Secrets**,
   so the workflow can present it as a bearer token.
2. Vercel project **Settings → Environment Variables**, so the API can verify
   that bearer token at runtime. Apply it to Production and redeploy after
   changing it.

The workflow fails closed if its GitHub secret is missing, and the endpoint
returns 401 if the Vercel value is missing or does not match. Check the
**Actions → Tenvik Worker** run history to prove the scheduler is executing;
a workflow file and a green build do not prove that a scheduled tick ran.
A self-hosted worker can instead authenticate with a staff session.

## Where things are

| | |
|---|---|
| `lib/auth.ts` | the session: one identity, an optional organisation, re-validated on every request |
| `lib/routes.ts` | the registry: which role may open which screen and which endpoint |
| `lib/db.ts` | the Prisma client and `withTenant()`, which is the only way business data is read |
| `lib/audit.ts` | the append-only record of who did what |
| `lib/billing/`, `lib/ledger/` | charges, invoices, the journal |
| `lib/payments/` | M-Pesa Daraja, Airtel Money, C2B, settlement |
| `lib/etims/` | the Kenya Revenue Authority |
| `lib/radius/` | the FreeRADIUS writer, per vendor, plus CoA |
| `lib/usage/` | the usage rollups and the fair-use policy |
| `lib/network/routeros.ts` | the MikroTik client, written against the protocol |
| `lib/network/discovery/` | MNDP, SNMP, scanning, and adoption |
| `lib/network/session-log.ts` | the session log: what connected, from where, for how long |
| `lib/settings.ts` | the settings system, with its defaults |
| `lib/hotspot/` | the captive portal |
| `components/ui.tsx` | the console's kit: the panels, the tables, the badges, the figures |
| `components/charts.tsx` | the charts, drawn as SVG and rendered on the server |
| `tailwind.config.ts` → `colors.site` | every colour the public site uses |
| `docs/multi-tenancy.md` | the account model, and the three rules it does not break |
| `docs/integrations/mobile-sasa.md` | Mobile Sasa SMS setup, signed delivery reports, and safe retry behaviour |
| `docs/splynx-comparison.md` | the comparison, feature by feature |
