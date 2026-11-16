# Tenvik

**Billing software for internet service providers.** Recurring invoicing, M-Pesa
collection, MikroTik provisioning, usage and fair-use enforcement, a customer
portal, and KRA fiscal invoicing — on a double-entry ledger that always
balances.

Built in Nairobi. Runs on one server or on Kubernetes.

---

## What it actually does

| Domain | What it does |
|---|---|
| **The ledger** | Every shilling becomes a journal entry. The database refuses to commit an unbalanced one — a deferred constraint trigger, not a rule the code follows and might forget. Mistakes are reversed, never edited. |
| **Invoicing** | Recurring bills, prorated to the day, idempotent on re-run. KRA eTIMS invoice packing with the control-number fields carried from day one. |
| **Collection** | M-Pesa STK push and paybill (C2B). Reconciliation against the paybill. Dunning with a policy the operator sets. |
| **Provisioning** | RADIUS projection, FreeRADIUS row writing, `nas` registration, MikroTik PPPoE secrets, hotspot users, **simple queues** for hotspot speed shaping, DHCP/IP-pool push, walled garden, CoA and packet-of-disconnect. |
| **Usage** | Hourly rollups from `radacct`, fair-use enforcement that actually reaches the router, usage alerts before the throttle rather than after. |
| **Messaging** | SMS and WhatsApp through Africa's Talking, plus an email channel. Delivery receipts, bulk sends, per-message cost tracking, editable templates per tenant per locale. |
| **The portals** | An operator console (20 pages) and a customer portal (balance, invoices, usage, plan, pay, top-up, tickets) — both responsive, both in English and Swahili. |
| **Sites** | Every location, its routers and the subscribers served from them. Router state, PPPoE and hotspot counts, revenue and traffic by access type, daily/weekly/monthly trends, and a drill-down into the people at a site. |
| **Identity** | One person, one email, several organisations. The console carries a switcher, and a switch issues a new session rather than rewriting the old one. |
| **Operations** | An append-only audit log, backups with a restore drill that verifies the RLS policies survived, a tenant export, a job queue with a worker that runs unattended — including the recurring work, which is scheduled rather than assumed. |

---

## The three things that matter

### 1. One operator never sees another operator's data

Not by policy. By the database.

Every tenant-scoped table has row-level security **forced** — so the policies
apply to the table owner as well, which is the role that actually connects.
Every query runs inside `withTenant()`, which sets the transaction-local
`app.tenant_id`. A forgotten `WHERE` clause returns **no rows** rather than
another operator's subscribers.

Migration `0010` exists because the original policies were decorative:
Postgres does not apply RLS to the table owner, and the application role owns
the tables. The fix is `FORCE ROW LEVEL SECURITY`, and the deployment gate
verifies it.

**Eight tables cannot be forced**, because the platform has to read them
*before* it knows which tenant the caller belongs to, or because a system
job crosses tenants on purpose:

| Table | Why it is exempt |
|---|---|
| `staff_users` | Sign-in looks the operator up by email. The tenant is a property of the row, so looking it up by tenant is circular. |
| `sessions` | A session is looked up by its token, before its tenant is known. |
| `password_reset_tokens` | Same: looked up by the token in the email. |
| `payment_intents`, `payment_events` | The M-Pesa callback arrives with a merchant reference, not a tenant. |
| `job_queue` | The runner claims work for every operator in one statement. That is the point of it. |
| `tenant_memberships` | Choosing which organisation a person lands in **is** the act of determining the tenant. The same information is already readable through `staff_users`, so this adds no exposure. |
| `site_collectors` | A collector at a branch office presents a token, and the platform has to find out which collector it belongs to before it knows which operator the request is for. Same circularity, same reason. |

They keep RLS enabled with their policies in place and are filtered by the
application layer. The residual risk is real and is written down in
`scripts/verify-rls.mjs` rather than hidden.

### The two bugs this table hides

Both of these were found by running the platform against a **non-superuser**
application role, which is what a real deployment uses.

**Registration failed on every production install.** The `identities` table
had RLS forced and exactly one policy — a `SELECT` policy. A table with no
`INSERT` policy rejects every insert, and the application role is not a
superuser, so it does not get past it. The symptom was "We could not create
that account. Please try again." The development database grants the
application role superuser rights, and a superuser bypasses RLS entirely —
so it worked on the developer's machine and failed on the first real
install.

**Every operator was told their account had been disabled.** The memberships
were tenant-scoped, and the sign-in flow has to read *every* membership a
person has — that list is the question being answered. The database
resolved the circularity by returning nothing, and the sign-in said "Your
account is not active in any organisation."

The lesson is the same in both cases: **a superuser test database proves
nothing about row-level security.** If the role that connects can bypass
RLS, every isolation bug is invisible.

### 2. The money is where the disputes are

A subscriber who was not told their access was ending will dispute the bill.
So the platform tells them, and it actually disconnects the session — not just
the attributes.

Removing the RADIUS credentials stops the *next* login. Terminating the
session stops *this* one. Both happen, and a failure to disconnect is recorded
as a failure rather than swallowed.

### 3. A subscriber's traffic never reaches Tenvik

The router and the RADIUS server hold the session up. The platform is in the
control plane, not the data path — so it can be down without taking an ISP's
existing subscribers offline.

```
Tenvik ──writes──> FreeRADIUS <──asks── MikroTik ──> Subscriber ──> Internet
```

---

## Quick start

### What is actually required

**Node 20.9+ and PostgreSQL 15+.** That is the whole list.

**Docker is not required. WSL is not required. Kubernetes is not required.**
They are three ways to *operate* a deployment that you already know how to
run, and every one of them is optional. The platform is a Next.js application
and a Postgres database; if you have those, you have the platform.

This matters for the operators this is built for. A Kenyan ISP running one
server in an office, or a VPS in Nairobi, should not have to install a
container runtime to bill its customers — and on Windows, Docker Desktop
needs WSL2, which is a second install, a reboot, and a class of problem
nobody signed up for.

So: `pnpm install`, point `POSTGRES_PRISMA_URL` at a Postgres, run
`pnpm db:setup`, run `pnpm dev`. Done.

### The three values that are mandatory

```bash
# Generate each with:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

APP_ENCRYPTION_KEY=<64 hex characters>   # encrypts credentials at rest
CRON_SECRET=<32+ random characters>      # the worker's bearer token
POSTGRES_PASSWORD=<something long>       # the database
```

### On one machine, without Docker (the default)

```bash
pnpm install
cp .env.example .env      # fill it in
pnpm db:setup             # migrate, verify isolation, check schema
pnpm dev
```

You need Postgres 15 or later on the machine. The `db:setup` script applies
every migration in order, runs the tenant-isolation check and compares the
database against the schema — so if it finishes, the database is correct.

If you do not already have a Postgres, you do not need Docker to get one:

```powershell
# Windows — unpacks the binaries into a private folder; no service, no
# administrator prompt, nothing installed system-wide.
npm install --prefix "$env:LOCALAPPDATA\tenvik-pgtools" `
    @embedded-postgres/windows-x64@17.11.0-beta.19

pwsh scripts/pg-bootstrap.ps1
```

```bash
# Linux — the stock packages
sudo apt-get install -y postgresql-15
bash scripts/pg-bootstrap.sh
```

Both scripts create the `app_user` role, the database and the FreeRADIUS
schema, and neither touches the application. Delete the folder and every
trace is gone.

> **A note on Windows and `prisma generate`.** Prisma checks for updates on
> startup, and on a network where that check cannot complete it hangs
> indefinitely — which means `pnpm install`, `pnpm build` and CI all appear
> to freeze. Set `CHECKPOINT_DISABLE=1` in the environment to skip it. If a
> Prisma command ever seems to do nothing at all, that is the reason.

### With Docker (optional)

Use this when you want the whole stack — Postgres, Redis, the app, the
worker, nginx — brought up together. It is a convenience, not a requirement.

```bash
git clone <your-repo> tenvik && cd tenvik

cp .env.example .env
```

Then:

```bash
docker compose up -d
docker compose exec web pnpm db:setup     # migrate, verify isolation, check schema
```

The platform is on `http://localhost:8080`. nginx terminates TLS in front of
it; point a certificate at `deploy/nginx/certs/` when you have one.

### The demo operator, if you want one

The platform does not seed a demo operator. The database comes up empty, and the chart
of accounts and the starter packages are made for each operator when they
sign up. If you want the demo operator to look at screens with content in
them, run `pnpm db:seed:demo` — and remove it afterwards with
`pnpm db:remove-demo -- --yes`.

#### What the demo operator is

`pnpm db:seed:demo` makes "Riverside Broadband Ltd": twenty-one subscribers
across six months — seventeen paying, one on a trial, one suspended, two who
have left — three routers in three different states, a shelf of hotspot
vouchers, usage records, a ticket, and a billed month.

The month is the part that matters. It is billed with the platform's own
code — the same `generateInvoices` a scheduled run uses and the same
`postPayment` that posts a receipt — so the demo holds seventeen invoices,
sixteen payments, one invoice forty-five days late, and a journal that
balances to the cent. The console's monthly revenue is KES 34,000 across
seventeen subscribers, which is exactly KES 2,000 a subscriber, and those
are the numbers the marketing site quotes.

Signing in is `admin@demo.co.ke` / `demo1234`.

### The migrations, and how to tell where a database got to

```bash
pnpm db:migrate     # apply every migration that has not been applied
pnpm db:status      # what has been applied, and what is still pending
```

`db:migrate` does three things, in this order:

1. **Creates the base schema if the database has none.** The migration files
   assume the tables are already there — `prisma db execute` validates the
   SQL against the live database before it runs it, so a file that alters
   `journal_lines` is refused on a database that has no `journal_lines`. A
   database with no platform tables at all is therefore pushed from
   `prisma/schema.prisma` first. A database that has *some* tables is a live
   one, and is never pushed: a push reconciles by resetting when it cannot
   alter in place, and a reset on a deployment with customers in it is not a
   thing anybody wants to discover.
2. **Applies the migration files**, each in its own transaction, and records
   each one as it goes.
3. **Records what it applied** in `tenvik_migrations.applied_migrations`.

That ledger is the answer to the question that has no other answer: *which
migrations does this database have?* Without it, the only way to find out was
to run them all again and watch.

It lives in its own schema because `prisma db push` drops tables that are not
in `prisma/schema.prisma`, and the ledger has to outlive a schema sync.

**The deployment applies the migrations itself.** The container's entrypoint
runs `db:migrate` before the application starts, so the image and the
database cannot drift apart. It is a no-op after the first start, and an
advisory lock inside the runner means three replicas starting at the same
time take turns rather than race. If a migration cannot be applied the
container does not start — a schema that does not match the code serves 500s
on half its pages, and a 500 is much harder to diagnose than a container that
will not come up. Set `SKIP_MIGRATIONS=1` to start anyway.

To find out what a database is missing, run `pnpm db:status` against it. It
prints every migration file, whether it has been applied and when, and it
exits non-zero if anything is still pending — so it works as a release gate
as well as a diagnostic.

---

## The worker

**Nothing happens without it.** No invoices are generated, trials do not
convert, fair use is not enforced, usage is not rolled up, and notifications
are not sent — unless something calls `POST /api/jobs/run`.

There are two ways in, and they do the same thing:

- **A scheduler.** Set `CRON_SECRET` and the endpoint accepts
  `Authorization: Bearer $CRON_SECRET`. `vercel.json` already carries a cron
  entry that runs it every minute.
- **The worker script.** `scripts/worker.sh` signs in as a staff user and
  ticks on a loop. Use it under systemd on a self-hosted box — see
  `scripts/worker.service.example`.

The cron secret is deliberately **not** a staff password. A secret that exists
only to be presented to the worker has exactly one job; a password is typed by
people and ends up in half a dozen places.

The runner claims work for **every** tenant in one statement, and each job
then runs inside its own tenant's context. A cron run has no tenant of its
own, and it must not inherit one.

### The recurring work is scheduled, not assumed

Each tick enqueues the recurring jobs before it claims anything:
probing the routers every five minutes, pruning their health history
hourly, renewing the subscriptions whose period has ended, ending the
trials that have run out, enforcing fair use, and dispatching the
notifications.

Every recurring job carries an idempotency key built from the tenant and
the time bucket, so two ticks in the same minute enqueue the same key and
the second insert is a no-op. That is what makes it safe to schedule from
the tick itself rather than from a separate cron entry — a scheduler that
could double-enqueue would need its own locking, and a separate locking
mechanism is a separate thing to get wrong at three in the morning.

This was the worst failure mode a job platform can have: every handler
registered, every test passing, and **nothing happening**, because the
queue was only ever written to by things a person did.

---

## One person, several organisations

A person who runs two ISPs has **one email and one password**. Which
organisation they are looking at is a separate question, and the platform
answers it in a defined order: the organisation they asked for, then the
one they used last, then the first by slug. The console carries a
switcher, so "I was in the wrong account" is one click rather than a
support call.

The person is an `Identity`. The link between a person and an organisation
is a `TenantMembership`. The `StaffUser` row survives as the
**authorisation** record, because a role and a status are genuinely
per-organisation — an administrator of one ISP is not automatically an
administrator of another, and suspending somebody in one organisation
must not suspend them in the others.

Switching organisations issues a **new** session and revokes the old one.
The session carries the tenant id and the permission checks read it, so a
switch has to produce a session pointing at the new tenant; reusing the
old one would leave a valid token pointing at an organisation the person
has already left.

```bash
pnpm db:backfill-identities   # for staff rows created before this existed
```

The migration backfills too. The script exists because a platform that has
been running while the identity layer was being built has picked up new
staff rows since, and those would sign in but would not appear in the
switcher.

---

## Clerk, and how a person is personalised

Clerk is the **website's account layer**. It knows who somebody is. It
does not know which ISP they operate, and it is not the platform's
authentication — the operator console signs operators in with its own
scrypt sessions, and the customer portal signs subscribers in with its
own SMS PIN. Neither depends on Clerk being reachable.

### The shape

| Layer | What it knows | How it is keyed |
|---|---|---|
| **Clerk** | Who the person is: email, name, sign-in. | `clerkUserId` |
| **Identity** | The person as the platform knows them: one email, one identity, many organisations. | `identities.clerk_user_id` |
| **TenantMembership** | Which organisations they belong to, and their role in each. | `identity_id` + `tenant_id` |
| **StaffUser** | The authorisation record. One per organisation, carrying the role and the status. | `staff_users` |

**Why the Clerk id lives on the identity and not on the staff row.**
Because the person is one identity with several organisations. A Clerk id
on a staff row would only ever be found on one of them, and the person
would be permanently locked into whichever organisation the lookup
returned first. On the identity, the Clerk id resolves to the person, and
the person's memberships resolve to the organisations — the same code path
as an email sign-in, so the same switcher and the same answer.

### How the personalisation actually works

The platform personalises on **organisation**, not on person. A person
who runs two ISPs has one email and one password; which organisation
they are looking at is the variable.

The choice is made in a defined order:

1. The organisation they explicitly asked for.
2. The organisation in the `tenvik_org` cookie — the one they used last.
3. The one they used most recently, by `last_used_at`.
4. The first, alphabetically by slug, so it is deterministic.

The cookie is the platform's own rather than Clerk's. Clerk knows who the
person is; it does not know which ISP they operate, and writing that
answer into Clerk's metadata would need a write scope the deployment may
not have granted. The cookie holds a tenant **slug** — which is not a
secret, it is in the sign-in form — and the platform checks it against
the membership before honouring it. A cookie naming an organisation the
person is not a member of is ignored, not obeyed.

So: **set the personalisation from Clerk's own session claims if you
want to, but the platform will not depend on it.** Put the tenant slug in
`publicMetadata` and the switcher will not read it, because the
membership check is the authority and the cookie is the mechanism. The
one thing Clerk must do is be the authority on the *email* — that is what
lets a first-time Clerk sign-in resolve to an existing operator account
instead of creating a second one.

### When Clerk is not configured

Nothing breaks. The console signs operators in with its own sessions, the
portal signs subscribers in with its own PIN, and the middleware never
asks Clerk anything. The switch is in `lib/clerk-config.ts` and it is one
place, so the middleware, the root layout and the session layer cannot
disagree about it.

---

## Sites

Westlands, Kisingi, Utawala — the places the operator has a presence.

A site groups routers and the subscribers served from them. Everything the
operator asks about a place is answered from it: which routers are there
and which of them are off, how many PPPoE clients and how many hotspot
clients, how much revenue from each access type, how much traffic, and
which subscriptions are due for renewal.

**The site is a column, not a guess.** It is set on the subscription and
on the router. It is not derived from the customer's address string,
because an address is a thing somebody typed and a subscription is a
thing the platform is responsible for. Every number is an exact aggregate
rather than a fuzzy match.

**A router that cannot be reached is still listed.** The operator put it
exactly right: *"we can't obviously access the MikroTik, unless we are
connected."* So reachability is a **state** — online, offline, unknown —
and the state is written onto the router row at probe time. A router that
is unreachable is registered, it is at a site, and it is **offline**.

That distinction is the whole design. "Utawala's router is down" and
"there is no router at Utawala" are different problems with different
fixes, and a platform that collapses them into "no data" cannot tell them
apart. The first one sends the operator to drive out to Utawala; the
second one sends them to the cupboard to plug a router in.

Traffic is computed from **cumulative** counters, because that is what the
router reports: the rate is the difference between two readings. A router
that has only ever been read once has no throughput, and the screen says
so rather than showing zero.

---

## Finding the routers

The old workflow asked the technician to type the router's address, its MAC,
its name and its credentials into a form, and then told them whether they
had got it right. The new one asks them to **point at the box**.

### What the platform can do on its own

| Mechanism | What it sees | Credentials needed |
|---|---|---|
| **MNDP** | MikroTik's own neighbour protocol. Reports model, board, version and MAC address for every MikroTik on the segment. | none |
| **LLDP / CDP** | The open and Cisco neighbour protocols, over SNMP. Sees the switches, the access points and the cabinets. | SNMP community |
| **DHCP leases** | Everything that asks for an address, with the hostname it asked for. | none |
| **ARP table** | Everything that has talked to the router recently, DHCP or not. | none |
| **Port sweep** | The RouterOS API and the web interface on every address in a range. | none |
| **Collector** | The same, but run at a site the platform cannot reach. | collector token |

RouterOS 7 reads LLDP and CDP as well as MNDP and puts all three in
`/ip/neighbor/print`. So **one authenticated read of a router's neighbour
table reveals the MikroTiks, the switches and the access points around
it** — with their models and their addresses.

That is what makes this zero-touch rather than zero-typing: the platform
needs exactly **one** router it can already log in to, and it finds the rest
of the network from there.

### The technician's side

1. **Press one button.** No address, no MAC, no name.
2. **The devices come back**, each one saying what it is, what it is
   running and what the platform can do with it.
3. **Press one button on the one you want**, type the password if the
   platform does not have it, and confirm.

The manual form is still there — behind a disclosure, not in front of it.
It is for the router the platform genuinely cannot see, behind a firewall
nobody controls.

### Adopting a device

Adoption does five things, and it is careful about the order:

1. **Proves it is what it claims** — logs in over the RouterOS API and reads
   the board, the version, the serial number, the identity and the router's
   own MAC address.
2. **Checks whether it is already managed** — matching on the **MAC
   address** first, because that is the one identifier that does not change
   when a router is re-addressed. A router that is already managed is
   **updated**, never registered a second time.
3. **Saves it**, with the credentials encrypted and the site attached. The
   site is inherited from the router the device was discovered through, so
   it is right without anybody being asked.
4. **Writes back what it learned** about the hardware.
5. **Asks before changing anything on the router.**

### The router is not changed unless you ask

Writing the RADIUS settings changes how **every subscriber** on that router
authenticates. It is the right thing to do and it is not something to do
behind somebody's back.

So it is off unless the request says `applyRadius: true`. Without it, the
router is registered, monitored and synchronised — and the response says
exactly that the RADIUS settings were left alone.

### The collector

The platform reaches a router by opening an **outbound** connection to it.
That works when the router can be routed to. It does not work when the site
is behind a NAT with no port forward, when there is no tunnel, or when the
link is down — which is exactly when somebody wants to know what is on the
other end.

So a collector runs **at** the site:

```bash
export COLLECTOR_TOKEN=isc_...          # from the console, shown once
export COLLECTOR_PLATFORM=https://your-platform.example
node scripts/collector-agent.mjs
```

It needs nothing but Node — no dependencies, because the machine it runs on
is usually a router's own Linux box. It polls for work over one outbound
HTTPS connection, sweeps locally, and posts the result back.

Its token is stored as a SHA-256 hash, exactly like every other token in the
platform, and it authenticates **one** thing: reporting devices for its own
site. It cannot read subscribers, it cannot change a router, and it cannot
see another operator's data.

### What keeps running in the background

| Job | Every | What it does |
|---|---|---|
| `sync_network_devices` | 15 min | Reads every managed router, refreshes what the platform knows about it, and records its health. |
| `prune_discovered_devices` | 1 hour | Forgets the devices that have been gone for a month. An adopted device is never pruned. |

A router that does not answer is **data, not an exception** — it is recorded
as offline and the job moves on. And a router that answers but **refuses the
login** is recorded as its own state, because "the password is wrong" and
"the router is down" have completely different fixes and the summary must
not blur them.

### Four bugs this work uncovered

**The sweep expanded a CIDR to nothing.** The range expansion counted
**octets** where it had to count **bits**. A CIDR's length says how many
bits are the network part, so a /24 has eight host bits — 256 addresses —
but `4 - 24` is negative, and a loop running from 1 to a negative bound
runs zero times.

The result was that a sweep of `192.168.1.0/24` — the default value in the
console, and the most common thing an operator types — expanded to **no
addresses**, touched nothing, and reported that the network was empty. The
sweep looked like it worked and did nothing. The partial-address form
(`192.168.1.`) had the same problem for a different reason: `slice(0, -1)`
took the trailing dot off, so the private-range check was run against
`192.168.11` — a different address in a different octet.

Both are fixed, and both are covered by `lib/network/discover.test.ts`.

**Two reads at once came back mixed up.** A RouterOS reply is a *stream of
sentences*, and the client cannot tell which sentence belongs to which
command. Two commands in flight at once means the first reader consumes the
second command's rows.

That is not theoretical: it happens whenever two reads are started together
with `Promise.all`, which is the obvious way to write code that reads
several things at once. The result was a neighbour table silently mixed
with the ARP table — the platform describing one device's details as
belonging to another.

The fix is in the client, where it belongs: `RouterOsClient.command()` now
goes through a queue, so only one command is ever in flight on a socket.
That also repairs `readLiveSessions()`, which had the same problem.

**The isolation gate could never pass.** `scripts/e2e-isolation.ts` created
a customer for one operator and then asserted that the *other* operator
could see exactly one row — its own. On a fresh database that operator had
no rows, so the assertion failed and the release gate failed, every time,
for a reason that had nothing to do with isolation.

**A database outage became an opaque 500.** The rate limiter keeps its
counters in the same database as everything else, and the write was not
guarded. When the database went away, the counter's error escaped the
limiter and turned *every* endpoint into a 500 with an empty body — so the
outage looked like a bug in the endpoint rather than what it was, a
database that cannot be reached.

That was the last gate to fail. The platform already goes to some trouble
to explain exactly this ("the service is temporarily unavailable", with a
reference number in the log beside the real error), and the limiter was
taking the explanation away. The counter now fails **open**: the request
proceeds, and the endpoint's own database call produces the proper answer.
The only thing lost for as long as the database is down is the limit
itself — and a database that is down is refusing the work anyway.

---

## Routing

There are two populations and they sign in with two different things.

| | Operator | Customer |
|---|---|---|
| **Signs in with** | Email, password, role | Account number, phone, PIN |
| **Session** | `isp_session` — the platform's own | A portal session — the platform's own |
| **Screens** | `/dashboard` | `/portal` |
| **Sees** | The whole operator's business | One customer's own bill |

Neither depends on the other. A customer cannot reach an operator screen,
and an operator's staff session is not enough to read or spend a
customer's credit.

**Every screen lives in `lib/routes.ts`.** That file is the single source
of truth for which paths exist, which of them need a session, which roles
may see them, and which appear in the sidebar. The middleware reads it to
decide whether to redirect, the console reads it to build the sidebar,
and the pages read it to check the role. They cannot disagree, because
there is one file.

Two rules the registry enforces, because breaking either is expensive:

- **A dynamic path is never in the navigation.** `/dashboard/sites/[id]/subscribers`
  is a template, and Next.js's App Router refuses to put a template in a
  `<Link>`. It throws during the server render, which takes down **every**
  page in the console, because the sidebar is on every one of them. The
  symptom is "the console is broken" and the cause is one line in the
  registry.
- **A public endpoint has to be named.** The health check, the sign-in
  forms, the payment callbacks and the voucher redemption are open on
  purpose, and the test says so by name — so a new public endpoint cannot
  be added quietly.

The routing tests live in `lib/routing.test.ts` (the policy, over every
route) and `lib/routing-requests.test.ts` (the real handlers, for both
populations).

---

## Configuration

Everything in `.env.example` is documented there. The three that matter most:

| Variable | What it is | Why it is separate |
|---|---|---|
| `APP_ENCRYPTION_KEY` | Encrypts subscriber passwords, router credentials and RADIUS secrets at rest. Bound to the tenant and the column, so a value moved to another row fails to decrypt instead of returning the wrong secret. | Rotating it makes every stored credential unreadable. It is not rotated casually. |
| `CRON_SECRET` | The worker's bearer token. | It exists only to run the worker. |
| `APP_BACKUP_KEY` | Encrypts the database backups. | **Must be different from `APP_ENCRYPTION_KEY` and stored somewhere else.** A backup encrypted with a key beside the data is a copy, and a copy does not survive the thing that destroyed the original. |

Operator-facing settings — trial policy, dunning cadence, branding, tax rate,
security policy, portal settings, plan defaults — live in the console under
**Settings**, not in the environment. An environment variable is
deployment-wide, and this platform is multi-tenant: one operator's tax rate
cannot be everybody's tax rate.

---

## Deployment

| Target | What to read |
|---|---|
| One server | `docker-compose.yml`. Postgres, Redis, the app, the worker, nginx. |
| Kubernetes | `deploy/k8s/tenvik.yaml`. Three replicas, rolling updates, HPA, disruption budget, a default-deny network policy, and probes that distinguish "alive" from "ready". |
| Behind nginx | `deploy/nginx/`. TLS, Brotli, an edge cache, an edge rate limit, and least-connections load balancing. |
| CI/CD | `.github/workflows/ci.yml`. Types, lint, tests against a real Postgres, an image build with layer caching, a deploy, a smoke test, and a rollback. |

The database is migrated by the container, on every start, before it serves
a request. See [the migrations](#the-migrations-and-how-to-tell-where-a-database-got-to).

### The cache, and what is never cached

nginx caches the static assets forever (their filenames are content hashes)
and the public marketing pages for sixty seconds. It **never** caches the
console or the portal — a cached console page would show one operator another
operator's numbers, which is the exact failure the tenancy design exists to
prevent.

---

## Backups

```bash
pnpm db:backup          # pg_dump, encrypted, with retention
pnpm db:restore-drill   # restore into a throwaway database and verify
```

The drill restores into a database that is **not** the live one, and then
checks that the row-level security policies survived the restore. A restore
that completes without its policies is worse than a failed restore, because
it looks like a success.

The operator can also export their own tenant's data — JSON, with the
credential columns as the ciphertext they are stored as. It is the right to
leave, and it is the migration path for every future schema change.

---

## The layout

```
app/                 Routes. Pages and API handlers.
  api/               Every endpoint. Each one is rate limited.
  dashboard/         The operator console.
  portal/            The customer portal.
components/          The UI kits. site.tsx is the marketing site, ui.tsx is
                     the console, visuals.tsx is the product's own pictures.
lib/
  billing/           Invoicing, proration, trials, vouchers, renewals.
  ledger/            Double-entry posting.
  network/           The RouterOS client, queues, DHCP, walled garden.
    discovery/       Finding the routers: identity, the collectors, the
                     SNMP client, adoption, the background sync.
  radius/            The projection, the FreeRADIUS writer, nas, groups.
  analytics/         The operator's numbers. advanced.ts is the board,
                     sites.ts is the estate.
  identity.ts        One person, several organisations.
  worker/            The job handlers, the dispatcher, the scheduler.
  resilience.ts      Circuit breaker, retry with backoff, timeouts.
  rate-limit.ts      The shared limiter, one budget table.
  cache.ts           The cache, with a stale-while-error fallback.
  audit.ts           The append-only audit log.
  settings.ts        The operator's policy, per tenant.
prisma/              The schema, the migrations, the FreeRADIUS schema.
deploy/              nginx, Kubernetes.
scripts/             The worker, the migrations, the backups.
```

---

## Working on it

```bash
pnpm dev            # the dev server
pnpm typecheck      # tsc --noEmit
pnpm lint           # eslint
pnpm test           # vitest
pnpm gate           # the full pre-deployment gate
```

The code has a house style, and it is a deliberate one: **every file opens
with a comment explaining why the module exists, not what it does**, and
comments explain the failure mode a decision prevents. If you are adding to
this codebase, read three files first and match them.

The tests run against a real Postgres, not a mock — because the platform's
central guarantees are enforced by Postgres (the RLS policies, the balance
constraint, the idempotency key). A mock cannot test any of that.

### Checking the router discovery against a real database

The discovery work adds three tables, two of which are RLS-*forced*, so the
isolation has to be proven rather than asserted. The platform's own gate
does it:

```bash
pnpm db:migrate     # applies every migration, including 0017
pnpm db:verify      # asserts the tenant-scoped tables are actually protected
pnpm db:check       # asserts the database matches the schema
pnpm gate           # the full pre-deployment gate, against a live database
```

Two details are worth knowing when reading that output. `site_collectors`
is listed among the tables that are filtered by the application rather than
by the database, because a collector reports its findings *before* the
platform knows which tenant it belongs to — the token is the only thing it
has. That is the same circularity as `staff_users` and `sessions`, and it
is why the table is protected by RLS but not *forced*: a forced policy
would block the very query that has to run first.

And the migration is re-applied on every deployment, so it has to be safe
to run twice. Every statement in it is idempotent — `CREATE TABLE IF NOT
EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS` — and
`pnpm db:migrate` can be run as many times as you like.

---

## What is not built

Named, on purpose, because a platform that pretends is worse than one that
is honest:

- **Multi-currency.** The ledger is BigInt minor units and every model assumes
  KES. A second currency needs an exchange-rate table and a rounding policy on
  every journal line.
- **Per-site invoicing.** A site is a reporting dimension. Every invoice is
  still raised against the subscription, so a site cannot yet have its own
  billing calendar, its own tax treatment or its own invoice sequence. The
  numbers per site are exact; the *process* is still one calendar for the
  whole operator.
- **A published API.** The `ApiKey` and webhook models exist, but the API
  surface is not published until the console is stable. A published API is a
  compatibility promise.
- **KRA eTIMS certification.** The client packs and generates. The
  certification is an external process with a real cost and a lead time
  measured in weeks.

---

## Licence

Proprietary. Built by BKNG Labs, Nairobi.
