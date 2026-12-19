# Tenvik cloud-managed network architecture and delivery programme

**Status:** Architecture baseline and sequenced implementation plan  
**Baseline:** `main` at `44f8e5ee62a22a155191d016f0dcffc9d8229ded`  
**Production application:** `https://v0-tenvikisup.vercel.app/`  
**Purpose:** Establish one verified architecture and deliver the remaining network-management and onboarding work in reviewable phases.

> This document distinguishes implemented code, partially implemented code, and proposed work. A design document or passing unit test is not evidence that a physical router has been reached or changed successfully.

## 1. Product and operating model

Tenvik is a cloud-managed, multi-tenant ISP operations platform. An authorised operator can sign in from any internet connection and use the hosted dashboard. A router does not need to be exposed to the public internet for this to work.

The first local provisioning step may require a machine on the ISP's LAN, because private RouterOS addresses are not routable from Vercel. After a site connector is enrolled and bound to a router, the connector initiates outbound HTTPS requests to Tenvik. Tenvik queues authorised work; the connector performs the permitted local operation and reports a bounded result.

The cloud remains the system of record. The local connector is a site execution point, not a second database or an independent management console.

### Core invariants

1. The dashboard, authentication, billing, configuration, reports and last-known network state are cloud-accessible.
2. Private router access is performed from a local site connector or an explicitly reachable direct route; a Vercel function must never pretend its network interfaces are the operator's LAN.
3. No inbound port-forward or public RouterOS API exposure is required for connector-based management.
4. RouterOS credentials stay local to the connector; connector bearer tokens are stored hashed in the cloud and protected locally.
5. Every operation is tenant-scoped, router-bound, typed, time-bounded, audited and idempotent where possible.
6. An offline connector produces an explicit stale/offline state. The cloud may show last-known data but must not label it live.
7. Connector failure must never silently fall back to a different network path for a connector-bound router.
8. Discovery is read-only. Adoption, provisioning, enforcement and disconnection are separate explicitly authorised operations.
9. No operation may remove or overwrite operator-owned router configuration.
10. Automated evidence, cloud deployment evidence and physical MikroTik acceptance evidence are reported separately.

## 2. Current architecture — repository evidence

### 2.1 Cloud application and data

| Area | Current implementation | Boundary / note |
|---|---|---|
| Operator interface | Next.js App Router pages and React components under `app/` and `components/` | Browser/mobile clients call authenticated application APIs. |
| Authentication and authorisation | Auth0-backed staff session and `apiPermission` / route permissions | Tenant identity comes from the server session, not a client-supplied tenant ID. |
| Database | PostgreSQL accessed through Prisma; tenant context helpers in `lib/db` | Supabase-hosted PostgreSQL is the deployment database; verify actual production migration state independently. |
| Isolation | PostgreSQL RLS, tenant context, token context and verification scripts | New tenant tables require FORCE RLS and migration-verifier coverage. |
| Hosting | Vercel-hosted Next.js application at the production URL above | Serverless routes are not a LAN agent and must not rely on long-lived inbound sockets. |
| Background work | Hosted worker/job routes and scheduled workflows | Long-running polling/execution belongs in a worker or local agent, not a request held open indefinitely. |

### 2.2 One installed Windows site service — two isolated capabilities

The customer-facing Windows deployment is one Tenvik installation and one Windows service named `Tenvik RouterOS Connector`. The service supervises two capabilities while preserving their distinct credentials, API scopes and queues.

**A. RouterOS management capability**

- Identity/table: `NetworkConnector`; router binding: `RouterConnectorBinding`; operation queue: `NetworkConnectorOperation`.
- Enrollment/revocation: `app/api/network/connectors/route.ts`, `app/api/network/connectors/[id]/route.ts`.
- Authentication: `lib/network/connector/auth.ts`.
- Heartbeat/poll/result routes: `app/api/network/connectors/heartbeat/route.ts`, `app/api/network/connectors/poll/route.ts`, `app/api/network/connectors/operations/[id]/result/route.ts`.
- Windows runtime: `connector/windows/src/Tenvik.RouterConnector.Worker/`.
- Local router credentials remain in a DPAPI-protected allowlist. The worker executes only fixed, tenant-authorised operation types.

**B. Site discovery capability**

- Identity/table: `SiteCollector`; discovery queue and result ingestion remain separate from management operations.
- Enrollment/listing: `app/api/network/collectors/route.ts`, `lib/network/discovery/collector.ts`.
- Work polling: `app/api/network/collectors/jobs/route.ts`.
- Result ingestion: `app/api/network/collectors/jobs/[id]/result/route.ts`.
- Existing runtime: `scripts/collector-agent.mjs`.
- The Windows Tenvik package bundles Node and the existing collector script. The Windows service supervises it as a child process; customers do not install Node.js, download the collector script or register a second service.
- The collector token is stored in a separate DPAPI-protected file and authorises discovery reporting only.

**The boundary is deliberate:** one installer and one service supervisor do not mean one shared credential or one enlarged permission set. Management and discovery identities, queues, endpoint authorization and revocation remain independent. The hosted dashboard remains the system of record; the site service is an outbound-only execution point.

### 2.3 Management and discovery runtime implementation status

| Capability | Current repository status |
|---|---|
| Tenant-scoped management connector enrolment and one-time bearer display | Implemented; combined site-runtime endpoint is added in this PR |
| Discovery collector enrolment and one-time token | Implemented; combined site-runtime endpoint creates both identities in one transaction |
| Token hashing, expiry and immediate management-token revocation | Implemented in API/auth |
| Router-to-connector binding | Implemented; combined onboarding restricts selected routers to the chosen site |
| FORCE RLS and connector operation persistence | Migration exists; verify live production migration and RLS independently |
| Management heartbeat, polling, leases and fenced result submission | Implemented |
| Fixed RouterOS identity/resource/session reads | Implemented in the Windows runtime |
| Typed Tenvik-owned fair-use queue reconciliation | Implemented with ownership checks and read-back; arbitrary RouterOS commands are not permitted |
| Windows management worker, LocalService registration and DPAPI storage | Implemented |
| Discovery agent and its separate token/queue | Implemented in the hosted collector runtime; this PR supervises the bundled agent from the same Windows service |
| One Tenvik Windows installer for desktop app, management worker and discovery runtime | Added in this PR; awaiting CI and clean-install acceptance |
| Operator-facing connector management and combined site onboarding | Existing management screen plus combined two-token enrolment added in this PR |
| Local router credential provisioning | Bundled administrator helper stores credentials locally; a fully native in-app router credential wizard remains future UX work |
| Read-only transport resolver for all dashboard/worker call sites | Not yet proven fully migrated |
| Physical MikroTik acceptance and remote-from-another-network test | Outstanding; no physical acceptance is claimed by CI |

The runtime contract in `docs/network/local-routeros-connector-runtime.md` is the protocol reference. The design document `docs/network/local-routeros-connector-design.md` contains security requirements and acceptance criteria; update its status as implementation progresses.

### 2.4 Discovery implementation status and the observed failure

- `app/api/network/discovery/route.ts` currently returns `localPrivateNetworks()` and generic suggested ranges.
- `localPrivateNetworks()` reads the Node process network interfaces. On Vercel, these are cloud runtime interfaces, not the operator's laptop or ISP LAN.
- The same API currently accepts a subnet discovery request and invokes the server-side discovery engine. A Vercel runtime cannot generally open TCP connections to an ISP's private `192.168.x.x` LAN.
- `scripts/collector-agent.mjs` already runs at the site, polls its own discovery queue, probes locally and reports results.
- The discovery engine already merges collector observations and cloud observations into shared discovered-device records.

**Conclusion:** the empty scan result for a valid private range is consistent with the current execution location. The correct fix is to route private-LAN sweeps through an online site collector and make the source/collector explicit—not to keep changing the range or add more generic suggestions.

### 2.5 Current setup experience

`app/dashboard/setup/page.tsx` is a static four-link page (settings, MikroTik, plans, first subscriber). It does not persist progress, verify completion, explain required versus optional configuration, or guide the operator through payments, accounting, enforcement and go-live checks.

The setup guide must become an evidence-based onboarding workflow. A step is complete only when its persisted configuration and/or real verification check passes—not when the user opens a page.

## 3. Target logical architecture

```mermaid
flowchart TB
  OP[Operator on any internet connection] --> UI[Tenvik dashboard / mobile]
  UI --> API[Authenticated Vercel application APIs]
  API --> AUTH[Session, role and tenant authorization]
  API --> DB[(Supabase PostgreSQL + RLS)]
  API --> Q[Typed operation and discovery queues]
  WORKER[Scheduled / background worker] --> DB
  WORKER --> Q

  Q -->|Outbound HTTPS polling| MGMT[Site RouterOS management connector]
  Q -->|Outbound HTTPS polling| DISC[Site discovery collector]
  MGMT -->|Local RouterOS API| MT[MikroTik router]
  DISC -->|Local probes / ARP / DHCP / RouterOS read| LAN[Site LAN and network devices]
  MT --> SUB[Subscriber devices]
  MT <--> RAD[FreeRADIUS when selected by subscription authority]
  RAD --> USAGE[Accounting records]
  MT --> USAGE
  USAGE --> DB
  DB --> UI
  MGMT -->|Validated results and heartbeat| API
  DISC -->|Discovery observations and diagnostics| API
```

The Windows Tenvik installer and service supervisor are shared; the management worker and discovery child process retain separate credentials, permissions, API contracts and queues.

## 4. Algorithms and control-plane contracts to preserve

### 4.1 Discovery

1. Authenticate the staff operator and resolve tenant/site scope server-side.
2. Select an online discovery collector belonging to the requested site.
3. Validate the requested private CIDR and enforce the existing host-count ceiling.
4. Enqueue a bounded discovery job for that collector.
5. The collector probes locally with per-probe timeouts and reports each mechanism's outcome.
6. Merge observations using the existing identity reconciliation logic.
7. Persist the job even when it partially fails; distinguish no devices found from authentication, timeout, unsupported protocol and collector-offline states.
8. Never use a Vercel interface address as the operator's LAN range.

### 4.2 Management operation lifecycle

1. Staff request is authorised; router and connector binding are resolved inside tenant context.
2. API accepts a closed operation enum and validated input only. No host, port, credentials, RouterOS path or arbitrary command words are accepted from the browser.
3. Queue row is scoped to tenant, connector and NAS device.
4. Connector authenticates using its own revocable bearer token over HTTPS.
5. Poll atomically claims one eligible operation with `FOR UPDATE SKIP LOCKED`, a short lease, hashed lease token and increasing fencing generation.
6. Connector checks freshness, resolves the router ID against its local protected allowlist and dispatches to a closed local handler registry.
7. Handler executes a fixed RouterOS request and normalises an allowlisted result.
8. Result endpoint validates operation, connector, tenant, lease, token hash, generation, expiry and result schema before persistence.
9. Audit outcome and timestamps; reject stale, replayed, cross-tenant and cross-connector results.
10. If the connector is offline or the router is unreachable, preserve that exact failure state; do not silently use direct cloud transport.

### 4.3 Usage measurement and billing allocation

The existing architecture uses cumulative RouterOS and FreeRADIUS counters. Preserve these principles while auditing the current algorithms:

- Convert cumulative counters into deltas; detect resets, wrap/invalid values and session identity changes.
- Treat missing/stale/incomplete observations as unknown or estimated, never as zero.
- Allocate measured intervals into half-open billing windows `[periodStart, periodEnd)`.
- Conserve bytes across split intervals; avoid overlap/double counting when late samples are reprocessed.
- Persist source and authority provenance per subscription and effective interval.
- Make rollups idempotent absolute totals, not additive retry writes.
- Define a bounded but evidence-based correction horizon and completeness watermark.
- Reconcile late RADIUS Stop records and RouterOS samples without silently overwriting unrelated source intervals.

### 4.4 Fair-use enforcement

- Resolve authentication and enforcement authority per subscription, not once per tenant.
- Evaluate eligibility only from sufficiently fresh, attributable measurements.
- Calculate upload and download limits independently and clamp both to the purchased plan entitlement.
- Define threshold hysteresis and deterministic transitions to avoid oscillation.
- Model every active session/router target; partial application remains partial/degraded.
- For local-auth MikroTik, manage only Tenvik-owned queue objects with verifiable ownership markers.
- For central RADIUS, use RFC 5176 CoA/Disconnect with the correct NAS/session identifiers and interpret ACK/NAK and timeouts accurately.
- Read back or otherwise verify effective state. Sending a packet or writing a queue is not proof that traffic is throttled.
- Recovery restores only Tenvik-owned state and must never remove operator-created queues or disconnect users as an unapproved fallback.

## 5. Phased delivery sequence

Each phase is a separately reviewable pull request or a small tightly related PR set. Later phases should branch from the latest merged baseline or be explicitly stacked with their dependency recorded. No PR should claim production readiness before its stated acceptance evidence exists.

### Phase 0 — Architecture baseline and documentation
- Reconcile the design/runtime docs with the code that already exists.
- Publish this architecture map, trust boundaries, status matrix and dependency sequence.
- Add a single source-of-truth inventory for API routes, database tables, workers and local agents.
- Acceptance: docs accurately distinguish discovery collector from management connector and implemented endpoints from unfinished local execution.

### Phase 1 — Setup guide and onboarding workflow
- Replace the static four-link page with a guided, resumable sequence.
- Steps: organisation/business defaults; site and network; discovery collector; router adoption and management connector; authentication authority (local MikroTik or FreeRADIUS); packages and fair-use policy; subscribers; payments and notifications; usage/accounting; go-live checks.
- Each step has required/optional status, saved state, verified state, blocking reason, owner permission and next action.
- Persist onboarding state tenant-scoped. Derive completion from real records and verification results; do not let a client mark a technical check complete.
- Do not request or store secrets in chat. Secrets are entered directly into Tenvik and encrypted using the existing secret-storage conventions.
- Acceptance: progress survives sign-out/device change; a new operator sees only relevant steps; role restrictions are respected; completed steps are rechecked when dependencies change.

### Phase 2 — Discovery execution and diagnostics
- Route private subnet sweeps through a selected online SiteCollector.
- Keep seed-router discovery where cloud direct connectivity is genuinely available, but show its transport source.
- Remove misleading cloud-interface ranges from first-run suggestions.
- Add run diagnostics: collector ID/name/version, site, interface/source if available, CIDR, host count, probes attempted, timeout counts, errors, duration and observation counts.
- Provide clear offline/no-collector instructions and a safe enrollment path.
- Reconcile duplicate discovery UI only after confirming every component consumer.
- Acceptance: a collector on the user's lab LAN finds the configured MikroTik without a public port-forward; cloud-only execution is not falsely reported as local discovery.

### Phase 3 — Management connector runtime completion
- Complete Windows connector poll/lease/result loop against the existing protocol.
- Add fixed local handlers for the two already-approved read operations.
- Implement local router allowlist and protected credential provisioning using DPAPI; ensure host/credentials never arrive in cloud jobs.
- Add bounded polling/backoff, cancellation, structured redacted logs, version reporting and service recovery.
- Add operator connector screen for create, copy-once enrollment token, bound routers, online/stale/offline status, version, last-seen, revoke and recovery guidance.
- Acceptance: Windows build/tests pass; service survives reboot/network loss; revocation blocks subsequent operations; real hAP lite identity/resource reads return through the cloud without modifying router configuration.

### Phase 4 — Read-only transport integration
- Introduce a server-side transport resolver for explicitly connector-bound routers.
- Migrate read-only health, identity and diagnostic call sites one family at a time.
- Keep direct transport for unbound routers only where its network reachability is real.
- Connector-bound failures never fall back to direct access.
- Acceptance: all migrated call sites show correct source and typed failure; direct-router regression tests pass; remote operator can read the lab router from another internet network.

### Phase 5 — Remote write-operation design and implementation
- Inventory every RouterOS write path, provisioning action, session disconnect, queue operation and RADIUS CoA path.
- Define a closed operation contract per action, including authorization, idempotency, timeout, readback, rollback/reconciliation and audit semantics.
- Implement only after the read-only channel is proven; do not expose arbitrary RouterOS commands.
- Separate RouterOS TCP management from RFC 5176 UDP CoA reachability.
- Acceptance: controlled test subscriber only; each write has ownership checks and readback; no unrelated router state changes.

### Phase 6 — Usage accuracy and billing boundaries
- Audit source selection, counter delta/reset handling, missing samples, session continuity, late events and billing-period splitting.
- Add provenance/effective-time authority history and completeness/reconciliation watermarks where missing.
- Test conservation, idempotency, retries, clock skew, DST/timezone and exact boundary timestamps.
- Acceptance: synthetic property tests plus reconciliation against controlled RouterOS and RADIUS accounting records.

### Phase 7 — Fair-use enforcement safety
- Resolve mixed local-auth and central-RADIUS enforcement per subscription.
- Correct asymmetric upload/download calculations, entitlement clamping, threshold hysteresis and multi-session partial outcomes.
- Serialize/reconcile concurrent enforcement and plan/authority changes.
- Add observable desired/applied/read-back states and safe restoration.
- Acceptance: controlled traffic test proves both directions; local queue and RADIUS CoA paths tested separately; no unrelated queue/session is touched.

### Phase 8 — Cloud hosting, operations and resilience
- Verify Vercel route execution limits, dynamic caching, rate limits and request-body limits for all connector endpoints.
- Verify Supabase connection pooling, transaction duration, RLS and indexes for operation claims and usage workers.
- Keep polling short and bounded; do not depend on long-lived Vercel WebSockets.
- Verify worker schedule, retries, idempotency, alerting, log redaction, backup/restore handling and migration ordering.
- Define stale telemetry thresholds and operator-visible last-success timestamps.
- Acceptance: cloud deployment checks, database/RLS checks, worker runs, failure injection and restore/re-enrollment drill.

### Phase 9 — Full end-to-end acceptance and releases
- Enrol a real site collector and management connector on the lab network.
- Verify initial local discovery and router registration.
- Leave the LAN and use a different internet connection to read and manage the same router through the cloud.
- Test connector offline, restart, token revocation, re-enrollment, stale telemetry and command retry.
- Test one controlled subscriber for authentication, billing, accounting, fair-use throttle, restoration and disconnect.
- Publish a signed Android update and desktop release only when native changes require them; web-only changes use the Vercel deployment.
- Acceptance report records exact commit, environment, router model/RouterOS version, test subscriber, command IDs, measured outputs and unresolved limitations.

## 6. Cloud hosting and network reachability rules

- **Vercel:** hosts the operator application and bounded HTTPS API requests. It is not the ISP LAN and must not perform arbitrary private subnet scans.
- **Supabase/PostgreSQL:** durable tenant-scoped system of record, queues, telemetry, audit and onboarding progress. RLS is mandatory; migrations are reviewed before production.
- **Background worker:** scheduled/retryable application work. Work handlers must be idempotent and observable.
- **Site discovery collector:** outbound HTTPS, local discovery only, site-scoped identity and permissions.
- **RouterOS management connector:** outbound HTTPS, local RouterOS API access, separate identity, router allowlist and typed command protocol.
- **RouterOS:** remains the enforcement authority for local-auth subscribers and a NAS for RADIUS-authenticated subscribers.
- **FreeRADIUS:** required only for deployments/subscriber cohorts using central RADIUS authority; it is not a prerequisite for every local-auth MikroTik operation.
- **Remote operation:** browser → cloud API/queue → outbound connector poll → local router → validated result → cloud database/dashboard.
- **Offline operation:** cloud remains available; last-known state remains visible with timestamp and stale marker; live action is unavailable until the connector returns.

No cloud-hosting change, database migration or router configuration change is authorised merely by this architecture document.

## 7. Verification and PR discipline

Every implementation PR must include:

1. Exact baseline commit and scope.
2. Files/modules/database tables affected.
3. Security and tenant-isolation review.
4. Algorithm and failure-mode tests.
5. Build, typecheck, lint and focused test results.
6. Migration/RLS verification where applicable.
7. Deployment impact: web, worker, database, Windows connector, Android or desktop.
8. Explicit manual acceptance still required.
9. Rollback/recovery path.
10. No claim that a physical-router test passed unless evidence from the physical router is attached.

Do not combine unrelated phases into one large PR merely to reduce the number of reviews. Do not create overlapping PRs that independently change the same schema, transport resolver or enforcement path. Stack dependent PRs only when the dependency is explicit and the merge order is documented.

## 8. Immediate next work

1. Complete the architecture documentation reconciliation.
2. Implement the guided setup experience and persistent, evidence-based completion model.
3. Fix discovery to execute private subnet sweeps through the local discovery collector and expose diagnostics.
4. Complete the management connector Windows runtime against the already-existing protocol.
5. Prove read-only remote router access from a different internet connection.
6. Only then expand remote writes, usage algorithms and fair-use enforcement.
