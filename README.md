# Tenvik

**One connected workspace for running an internet service provider.**

Tenvik brings the day-to-day work of an ISP into one place: customer and subscriber records, service plans, billing, payments, network operations, hotspot services, support work and business reporting.

It is being built for internet providers that want clearer operations, fewer disconnected tools and a better experience for both their staff and their customers.

## What Tenvik helps you manage

- **Customers and subscribers** — keep customer details, service relationships, subscriptions and account history organised.
- **Plans and billing** — define the packages you sell, manage recurring and prepaid services, issue invoices and track balances.
- **Payments and collections** — follow payment activity and reconcile collections, including supported mobile-money workflows such as M-Pesa.
- **Network operations** — connect and manage supported MikroTik equipment, view network status and coordinate service changes.
- **Usage and fair-use policies** — understand subscriber consumption and manage configured service limits.
- **Hotspot services** — manage prepaid access, vouchers and customer-facing hotspot experiences.
- **Customer self-service** — give subscribers a place to review account information, check bills and follow supported service actions.
- **Support and field work** — organise customer issues, work orders, installations and repairs.
- **Business visibility** — bring operational activity and reporting together so teams can make better decisions.

Availability of individual integrations and workflows depends on the deployment, provider configuration and the capabilities enabled for the organisation. We aim to describe what is available today accurately rather than present planned work as shipped functionality.

## Who Tenvik is for

Tenvik is designed for independent internet service providers and growing network operators. It supports the work behind delivering internet access—not just the act of collecting a monthly payment.

Whether a team is managing a small subscriber base or coordinating a larger operation, the goal is the same: make essential ISP work easier to understand, manage and improve.

## Getting started

1. Open the Tenvik application and create or access your account.
2. Set up your organisation and the services you offer.
3. Add your customers, plans and subscribers.
4. Configure the integrations and network equipment your operation uses.
5. Use the dashboard to manage daily work and review what needs attention.

Some network setup tasks require an administrator and access to the local network. Follow the in-product guidance and review each proposed router change before approving it. Never expose router management services directly to the public internet.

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

1. Install the Node.js and pnpm versions declared by the repository.
2. Install dependencies with `pnpm install --frozen-lockfile`.
3. Copy the example environment file and configure the required local services.
4. Generate the Prisma client and apply the development database migrations using the repository scripts.
5. Run the application with the development command documented in `package.json`.

The exact environment requirements depend on which parts of the platform you are working on. Do not put production credentials, customer data or private keys in source control, issue comments or build logs.

## Security

Please do not publish security-sensitive details, customer information, credentials or router access information in public issues. Report suspected vulnerabilities privately to the repository maintainers.

Tenvik's network integrations should be used with least-privilege accounts and appropriate network isolation. Do not expose router management ports to the public internet.

## Project status

Tenvik is actively developed. The repository and release notes are the source of truth for what has shipped. A feature described in the product direction is not necessarily available in the current release.

---

Built for the people who keep their communities connected.
