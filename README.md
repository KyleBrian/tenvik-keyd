# Tenvik

**One connected workspace for running an internet service provider.**

Tenvik brings the day-to-day work of an ISP into one place: customer and subscriber records, service plans, billing, payments, network operations, hotspot services, support work and business reporting.

It is being built for internet providers that want clearer operations, fewer disconnected tools and a better experience for both their staff and their customers.

## What Tenvik helps you manage

- **Customers and subscribers** — keep customer details, service relationships, subscriptions and account history organised.
- **Plans and billing** — define the packages you sell, manage recurring and prepaid services, issue invoices and track balances.
- **Payments and collections** — follow payment activity and reconcile collections, including supported mobile-money workflows such as M-Pesa.
- **Network operations** — find the MikroTik on your network, adopt it, write the RADIUS wiring into it, read it back and verify it, from one console.
- **Usage and fair-use policies** — understand subscriber consumption and manage configured service limits.
- **Hotspot services** — manage prepaid access, vouchers and customer-facing hotspot experiences.
- **Customer self-service** — give subscribers a place to review account information, check bills and follow supported service actions.
- **Support and field work** — organise customer issues, work orders, installations and repairs.
- **Business visibility** — bring operational activity and reporting together so teams can make better decisions.

Availability of individual integrations and workflows depends on the deployment, provider configuration and the capabilities enabled for the organisation. We aim to describe what is available today accurately rather than present planned work as shipped functionality.

## Who Tenvik is for

Tenvik is designed for independent internet service providers and growing network operators. It supports the work behind delivering internet access—not just the act of collecting a monthly payment.

Whether a team is managing a small subscriber base or coordinating a larger operation, the goal is the same: make essential ISP work easier to understand, manage and improve.

## How Tenvik talks to your network

Tenvik never dials a private address from the cloud. A router on `192.168.x.x` is not reachable from a hosted deployment, and pretending otherwise is why so much ISP software asks operators to expose RouterOS to the internet.

Instead the platform talks to your equipment in three ways:

- **Discovery runs on your LAN.** A collector sweeps the operator's own private range for anything answering on ports 8728, 8729, 80, 443 and 8291, and reports what it found. Looking changes nothing; adopting a box is a separate, deliberate step.
- **A Windows connector does the writing.** The connector runs on a machine inside the network, holds an outbound HTTPS connection to Tenvik, and executes typed operations against the router through the RouterOS API. The platform never stores a route to your LAN and never accepts an inbound connection from it.
- **Subscriber identity lives in FreeRADIUS.** The connector writes the NAS client, the PPP and hotspot RADIUS settings and the incoming CoA listener. Packages become profiles, accounts become RADIUS secrets, and a plan change or suspension is applied with CoA rather than by waiting for the customer to reconnect.

Secrets written into a router are stored encrypted, keyed to the organisation that owns them. RouterOS passwords and RADIUS shared secrets are write-only: the console sends them once and cannot read them back.

Every network operation reports what it did line by line — what it wrote, what was already correct, and what failed — because "the router is not wired" is not something an operator can act on.

## Getting started

The product walks you through it. A new organisation lands on a dashboard with a **Setup guide** docked in the corner, and a **Connect** screen with three acts. Each act closes when the platform observes the evidence, not when a form was submitted:

1. **Connect your router.** Find the MikroTik on your network, adopt it into a site, then enrol the Windows connector with its one-time code. The act turns green when a connector reports in and a router is registered.
2. **Add your first customer.** Create a package, then put a subscriber on it. The account is written into the router through the connector and read back before it is called live.
3. **Take payments.** Connect M-Pesa, or record payments by hand and move on.

The guide can be hidden at any point from `/dashboard/setup`; it never blocks the rest of the product. Setup lives last in the sidebar, after Settings, because it is something you finish rather than something you live in.

Network work happens at **Network**: discovery first, then the router console with Apply, Verify and Live sessions, then connector enrolment. CoA, RADIUS readback and the access test are there for the day something is wrong.

Some network tasks need an administrator and access to the local network. Review each proposed router change before approving it, and never expose router management services to the public internet.

## Downloads

Download Tenvik from [GitHub Releases](https://github.com/KyleBrian/tenvik-keyd/releases). Use the release notes to choose the correct file for your device.

| Platform | Download |
|---|---|
| Android | APK for direct installation; AAB is for store distribution |
| Windows | Tenvik desktop installer (.exe) |
| Linux | AppImage |
| macOS | DMG or ZIP |

Only files attached to a published GitHub Release are official downloads. Workflow artifacts are temporary build outputs, not product releases. Desktop packages may be unsigned; review the release notes for platform-specific installation guidance.

## Product direction

We are working toward a more connected ISP operations experience: simpler onboarding, dependable network visibility, accurate usage and billing, safer service changes, and tools that help operators deliver a better customer experience.

We will continue to separate released capabilities from work that is still being developed. Product behaviour and supported integrations can evolve between releases.

## Team

Tenvik is built by a small team combining product development, engineering and content.

- **Bridget Daniels Mumbi — Content & Development.** Leads product content and contributes to development.

Team photography and the expanded team introduction will be added in a subsequent update.

## Development

This repository contains the Tenvik application and its supporting project assets.

For contributors working on the codebase:

Requirements: Node.js 24 and pnpm 10 (both pinned in `package.json`).

```bash
# 1. Dependencies (the postinstall step generates the Prisma client)
corepack pnpm install --frozen-lockfile

# 2. Environment. Start from the template and fill in what you need.
cp .env.example .env

# 3. Database: push the schema, apply migrations, verify tenant isolation
corepack pnpm db:push
corepack pnpm db:migrate
corepack pnpm db:verify

# 4. Develop
corepack pnpm dev
```

The gates the repository runs on every change:

```bash
corepack pnpm typecheck   # tsc --noEmit
corepack pnpm lint        # eslint, zero warnings allowed
corepack pnpm test        # regression suite + session continuity
corepack pnpm build       # prisma generate + next build
```

On a machine with less than 8 GB of free memory, `next build` needs a larger heap: `NODE_OPTIONS=--max-old-space-size=6144 corepack pnpm build`.

### The Windows connector

The connector is a separate .NET solution in `connector/windows`. It builds and tests without a router:

```bash
dotnet build connector/windows/Tenvik.RouterConnector.sln -c Release
dotnet test connector/windows/Tenvik.RouterConnector.sln -c Release
```

One test asserts the local credential store's directory ACL and therefore needs an elevated shell; on CI (`windows-latest`) it runs normally.

### Live checks

`pnpm verify:routeros` and `pnpm verify:radius` run against a real router and a real RADIUS server, using the `ROUTEROS_*` and `RADIUS_*` values from your environment. They are not part of `pnpm test` because they need hardware; run them before a rollout, not on every commit.

The exact environment requirements depend on which parts of the platform you are working on. Do not put production credentials, customer data or private keys in source control, issue comments or build logs.

## Security

Please do not publish security-sensitive details, customer information, credentials or router access information in public issues. Report suspected vulnerabilities privately to the repository maintainers.

Tenvik's network integrations should be used with least-privilege accounts and appropriate network isolation. Do not expose router management ports to the public internet.

## Project status

Tenvik is actively developed. The repository and release notes are the source of truth for what has shipped. A feature described in the product direction is not necessarily available in the current release.

---

Built for the people who keep their communities connected.
