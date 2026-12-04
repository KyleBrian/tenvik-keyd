# Tenvik engineering handover

**Last reconciled:** 2026-12-04  
**Repository:** `KyleBrian/tenvik-keyd`  
**Production target:** `https://tenvik.co.ke`

This file is the engineering handover. Verify live GitHub state before relying on release versions, workflow results, PR heads, or deployment status.

## Project boundaries

- Tenvik is a hosted ISP management platform.
- Vercel is the production application and deployment target.
- PostgreSQL/Prisma and versioned SQL migrations are the persistence layer. Tenant isolation and database RLS are release-critical.
- The current interactive identity provider in the codebase is **Auth0**, which bridges verified identities into Tenvik's own revocable database-backed sessions. A planned move to Supabase Auth is not complete until the application, native login, identity mapping, recovery, and RLS subject model have all been migrated and tested. Do not document Supabase Auth as live prematurely.
- Android is a Capacitor application; desktop is an Electron application.
- MikroTik RouterOS is integrated directly, with FreeRADIUS available for shared RADIUS authentication/accounting.
- No Kubernetes deployment path is maintained. Vercel is production; Docker Compose remains useful for local integration and optional self-hosting.

## Canonical origin

Use `https://tenvik.co.ke` for production defaults, metadata, native shells, offline retry links, scheduled worker calls, and release smoke-test configuration. Vercel preview URLs are deployment previews, not canonical application URLs.

## Release model

Android and desktop have independent version tracks:

- Android: `android-vX.Y.Z`, APK and AAB, signature verification, SHA-256 checksums.
- Desktop: `vX.Y.Z`, Windows NSIS installer, Linux AppImage, universal macOS DMG and ZIP.
- Desktop package version and `.github/desktop-release.json` must match.
- Electron updates use the dedicated `desktop-latest` prerelease feed. Never use the repository-wide latest release because Android releases share the repository.
- macOS packages are currently unsigned and not notarized; macOS automatic updates remain disabled until signing and notarization are configured.
- Windows Authenticode signing depends on the release certificate secrets.

Always inspect actual GitHub Releases and verify the updater alias after publishing. A versioned desktop release alone does not prove that automatic updates are available.

## Engineering guardrails

1. No demo, seed, or mock records in production-facing paths.
2. Do not weaken tenant isolation, RLS, or database roles to silence a failing check.
3. SQL migrations must be replayable, transactional where required, and recorded consistently in the migration ledger.
4. Do not report RouterOS/RADIUS enforcement as successful until the router or RADIUS server confirms the intended state.
5. Usage enforcement must stop or degrade safely when router polling/accounting data is stale or incomplete.
6. Payment callbacks, worker retries, voucher redemption, and provisioning must be idempotent and tenant-scoped.
7. Keep CI useful; avoid repeated release-workflow dispatches for unrelated code changes.
8. Treat production smoke tests and real device/router acceptance as separate from a green build.

## Core verification commands

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm lint
pnpm db:verify
pnpm db:check
pnpm desktop:verify
pnpm mobile:verify
pnpm gate
```

Live RouterOS and FreeRADIUS verification require explicitly configured test infrastructure:

```bash
pnpm verify:routeros
pnpm verify:radius
pnpm test:e2e-radius
```

Do not run live verification against customer equipment without an approved maintenance/test window.

## Current engineering workstreams

- **Platform integrity:** authentication migration, SQL/RLS correctness, tenant boundaries, billing and payment reconciliation.
- **RouterOS and RADIUS:** provisioning, usage freshness, safe fair-use enforcement, voucher/device ownership, recovery and health monitoring.
- **Release integrity:** signed Android packages, Windows/Linux/macOS build and install checks, desktop updater feed publication, and canonical origin consistency.
- **Engineering automation:** GitHub issues, milestones, projects, discussions, PR reviews and agent-assisted investigation must remain synchronized with the code and evidence.

## History boundary

This repository was created on 2026-10-28. Its Git history cannot establish changes from January through September 2026; use the repository's actual first commit as the start of its auditable history. Do not infer earlier work from the current file tree.
