# Tenvik engineering handover

**Last reconciled:** 2026-12-04  
**Repository:** `KyleBrian/tenvik-keyd`  
**Source of truth:** the live `main` branch and its current commit; do not rely on a hard-coded SHA in this handover.  
**Production target:** `https://tenvik.co.ke`

This file is the engineering handover. Verify live GitHub state before relying on release versions, workflow results, PR heads, or deployment status.

## Project boundaries

- Tenvik is a hosted ISP management platform.
- Vercel is the production application and deployment target.
- PostgreSQL/Prisma and versioned SQL migrations are the persistence layer. Tenant isolation and database RLS are release-critical.
- The current interactive identity provider in the codebase is **Auth0**, which bridges verified identities into Tenvik's own revocable database-backed sessions. A planned move to Supabase Auth is not complete until the application, native login, identity mapping, recovery, and RLS subject model have all been migrated and tested. Do not document Supabase Auth as live prematurely.
- Supabase Storage is used for object storage where configured; it is not evidence that Supabase Auth is active.
- Android is a Capacitor application; desktop is an Electron application.
- MikroTik RouterOS is integrated directly, with FreeRADIUS available for shared RADIUS authentication/accounting.
- No Kubernetes deployment path is maintained. Vercel is production; Docker Compose remains useful for local integration and optional self-hosting.

## Canonical origin

Use `https://tenvik.co.ke` for production defaults, metadata, native shells, offline retry links, scheduled worker calls, and release smoke-test configuration. Vercel preview URLs are deployment previews, not canonical application URLs.

## Verified release state

- **Android v1.0.5** is published as `android-v1.0.5` with APK, AAB and SHA-256 checksums. It was built from commit `81fa5865fed7e97f9b674c04991af0a944583ee6`, before the canonical-origin reconciliation. Issue [#115](https://github.com/KyleBrian/tenvik-keyd/issues/115) tracks Android v1.0.6 with the corrected origin and a real-device upgrade test.
- **Desktop v1.0.5** is published as `v1.0.5` with Windows NSIS, Linux AppImage, universal macOS DMG/ZIP and platform checksums.
- The dedicated **`desktop-latest`** prerelease updater feed is published and contains `latest.yml`, `latest-linux.yml`, `latest-mac.yml` and all desktop packages. The release run that published it is [47307031699](https://github.com/KyleBrian/tenvik-keyd/actions/runs/47307031699).
- Windows Authenticode signing is not configured, so the installer is unsigned. macOS packages are unsigned and not notarized; macOS automatic updates remain disabled until Developer ID signing and notarization are configured.
- Main commit `b8a741d` has successful CI, Android release verification, Vercel and Vercel Deployments checks. The production-domain live smoke test is still tracked in [issue #75](https://github.com/KyleBrian/tenvik-keyd/issues/75).

Always inspect actual GitHub Releases and verify the updater alias after publishing. A versioned desktop release alone does not prove that automatic updates are available.

## Active review and acceptance records

- [PR #108](https://github.com/KyleBrian/tenvik-keyd/pull/108) consolidates HotSpot limits, voucher security, customer portal, and RouterOS enforcement. Its head CI and Android verification passed, but it must be refreshed against current main, independently reviewed, and tested against real RouterOS/FreeRADIUS before merge.
- [Issue #75](https://github.com/KyleBrian/tenvik-keyd/issues/75): both Vercel checks are green for current main; confirm the `tenvik.co.ke` alias and run live landing/auth/dashboard smoke tests.
- [Issue #76](https://github.com/KyleBrian/tenvik-keyd/issues/76): confirm Android signing fingerprint continuity and real-device upgrade behavior.
- [Issue #98](https://github.com/KyleBrian/tenvik-keyd/issues/98): complete the Auth0-to-Supabase-Auth migration safely; do not remove Auth0 before sign-in, recovery, native login, session and RLS acceptance.
- [Issue #110](https://github.com/KyleBrian/tenvik-keyd/issues/110): enforce registered HotSpot devices at authentication time. The current MAC registry is not an authentication allowlist.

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
