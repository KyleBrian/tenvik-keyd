# Tenvik engineering handover

**Last reconciled:** 2026-12-05
**Repository:** `KyleBrian/tenvik-keyd`
**Source of truth:** live `main` and current GitHub workflow state. Verify before relying on any release, deployment, PR or workflow status.
**Active application URL:** `https://tenvik-keyd.vercel.app/`

## Project boundaries

- Tenvik is a hosted ISP management platform. Vercel is the application deployment target; the current public origin is the Vercel URL above.
- PostgreSQL/Prisma and versioned SQL migrations are the persistence layer. Tenant isolation and database RLS are release-critical.
- Current operator identity is Auth0, bridged into Tenvik's own revocable database-backed sessions. The Supabase Auth migration in issue #98 is not complete; do not remove Auth0 prematurely.
- Supabase may provide database and object-storage services; Supabase Storage does not mean Supabase Auth is active.
- Android is a Capacitor application with package ID `ke.co.tenvik.app`; desktop is an Electron application with app ID `ke.co.tenvik.desktop`.
- MikroTik RouterOS is integrated directly. FreeRADIUS is available for shared RADIUS authentication/accounting.
- Kubernetes is not maintained. Vercel is the hosted production path; Docker Compose remains for local integration and optional self-hosting.

## Canonical origin

Use `https://tenvik-keyd.vercel.app/` for production defaults, metadata, native shells, offline retry links, worker calls and release smoke tests. No custom domain is configured. Keep environment variables such as `APP_URL`, `APP_BASE_URL` and `NEXT_PUBLIC_SITE_URL` aligned with this origin.

## Verified release and merge state

- Android **v1.0.5** and **v1.0.7** are published with APK, AAB and SHA-256 checksums. Android v1.0.7 is the latest published native baseline (release workflow run `47549301730`). Issue #76 tracks signing identity continuity and real-device upgrade acceptance.
- Android **v1.0.8** is the next planned native release. It must preserve package ID `ke.co.tenvik.app`, use the configured Vercel origin, increase `versionCode`, and match the published v1.0.5 and v1.0.7 signing certificates before publication.
- Desktop **v1.0.6** is published. Windows, Linux and macOS package jobs and the dedicated `desktop-latest` update-feed job succeeded in release run `47549266210`.
- Windows and Linux desktop updates use the dedicated Electron update feed. macOS automatic updates remain disabled until signing and notarization are configured.
- PR #172 (local Tenvik sign-out) merged on 2026-12-05 as `ebc70181862dbfe0250fa7546d8e21cd48bc8fa9`. Its CI and Android verification passed; its Android publish job was skipped.
- PR #173 is open for native origin consistency and Android in-place update safety. Always recheck the repository and workflow state before merging.

## Current workstream: safe native release and authentication continuity

- Audit Auth0, Tenvik session lifecycle, Android native PKCE handoff, Electron session restoration, account switching and recovery callbacks.
- Correct all application-origin defaults to `https://tenvik-keyd.vercel.app/`; native Android login and exchange must use the same configured origin as Capacitor.
- Prepare one coordinated Android v1.0.8 update only after the native origin correction and the server-side authentication continuity milestone are complete. Do not make users download repeated APKs for web-only changes; the web application is served remotely.
- Desktop installers should only be rebuilt when desktop-native code or packaging changes. Web application changes deploy through Vercel and do not require a new desktop installer.

## Active acceptance records

- Issue #75: verify the live Vercel deployment and smoke-test landing, authentication, sign-out, dashboard and core ISP workflows.
- Issue #76: verify Android signing certificate continuity and in-place upgrade behaviour against the published v1.0.5 and v1.0.7 packages.
- Issue #115: prepare and validate Android v1.0.8 after the origin correction is merged.
- Issue #98: complete the Auth0-to-Supabase-Auth migration only through a staged, identity-preserving migration.
- Issue #110: enforce registered HotSpot devices at authentication time; a MAC registry alone is not an authentication allowlist.

## Data-preservation and engineering guardrails

1. Never seed, reset, truncate or replace production customer data as part of an application release.
2. Do not run `prisma db push` against a populated production database. Production schema changes use reviewed, versioned SQL migrations.
3. Before any production database migration, take a verified backup, inspect the migration ledger and rehearse restoration into a separate throwaway database.
4. Do not change Android application ID or signing key during an in-place update. Never ask users to uninstall or clear app storage to update.
5. Preserve tenant isolation, RLS and database roles; do not widen permissions to silence a failing check.
6. Do not claim RouterOS or RADIUS enforcement succeeded until real hardware/server confirms the intended state.
7. Keep workflow runs useful; do not dispatch release workflows for unrelated web-only changes.
8. Treat green CI, successful Vercel deployment, published release assets and real-device acceptance as separate checks.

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

Live RouterOS and FreeRADIUS verification requires explicitly configured test infrastructure and an approved maintenance/test window.

## Release acceptance checklist

- [ ] All intended code is merged to `main` and the main CI workflow is green.
- [ ] Vercel deployment is successful for the exact merged commit.
- [ ] Production migration ledger and schema checks pass; no destructive database operation was introduced.
- [ ] Android signing fingerprint, package ID and increasing version code match the installed baseline.
- [ ] Android APK and AAB signatures verify; release assets and checksums are published.
- [ ] Real-device in-place Android update passes without uninstalling or clearing app storage.
- [ ] Desktop update feed is changed only when a new desktop binary is required and is verified after publication.
- [ ] Release notes tell users whether to update or simply restart; do not instruct a reinstall unless technically unavoidable and explicitly approved.