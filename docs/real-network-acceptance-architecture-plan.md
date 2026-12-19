# Tenvik — Real Network Acceptance, Architecture and Algorithm Verification Plan

**Repository:** `KyleBrian/tenvik-keyd`  
**Target branch:** `main`  
**Programme:** Production-to-RouterOS acceptance  
**Status:** Execution plan — architecture and algorithm audit precede hardware connection  
**Production application:** `https://v0-tenvikisup.vercel.app/`  
**Production origin:** `https://v0-tenvikisup.vercel.app/` (Vercel deployment)  
**Android release baseline:** 1.0.6

---

## 1. Programme objective

Prove that Tenvik can safely operate as an ISP network-management platform against production infrastructure and real MikroTik RouterOS hardware.

This programme is not a general feature-development cycle. The merged implementation is the baseline. We first audit and test what already exists, identify only reproducible defects or unproven safety properties, and make focused corrections where necessary.

The programme must prove the complete subscriber lifecycle:

1. Register and identify a real RouterOS device.
2. Assign the device to the correct tenant and network/site.
3. Provision a subscriber and package.
4. Authenticate independently through RouterOS-local authentication and FreeRADIUS.
5. collect, interpret and persist usage measurements correctly.
6. Evaluate fair-use policy from reliable measurements.
7. Apply and verify upload and download enforcement on the correct router/session.
8. Disconnect a subscriber and reconcile the resulting state.
9. Recover safely from RADIUS, router, worker and network failures.

A successful API request, database write, unit test, or queue command is not proof of live enforcement. Acceptance requires evidence from the system that owns the behaviour.

## 2. Current baseline and known evidence

The following is the programme starting point, not a claim that all acceptance requirements have already passed.

### 2.1 Production and worker checkpoint

The production worker execution completed successfully:

- GitHub Actions run: [47504116299](https://github.com/KyleBrian/tenvik-keyd/actions/runs/47504116299)
- Endpoint called: `POST https://v0-tenvikisup.vercel.app/api/jobs/run`
- Claimed: 10 jobs
- Failed: 0
- Scheduled: 14 tenants / 126 jobs
- Handled job types included router probes, network-device sync, router-health pruning, trial expiry, fair-use enforcement, subscription renewal and discovered-device pruning.

The workflow checked the response contract and failed the job if the returned `failed` array was non-empty. The captured response contained `"failed":[]`.

**Checkpoint conclusion:** this is a successful production worker tick. It does not prove every future scheduled job, every tenant-specific operation, database migration completeness beyond the exercised paths, or live MikroTik enforcement.

Production migration success was separately reported by the operator. Preserve the deployment and migration evidence in the release record; do not infer production schema state from CI alone.

### 2.2 Merged implementation baseline

The programme builds on merged work covering:

- Per-subscription network authority and accounting-source selection.
- RouterOS polling decoupled from RADIUS secret resolution.
- Persisted last-successfully-applied network authority.
- RADIUS dynamic authorization/disconnect corrections.
- Counter-delta usage measurement and invalid RouterOS counter rejection.
- Fair-use measurement-state handling and directional enforcement improvements.
- Prisma-folder migration discovery and idempotency corrections.
- Voucher composite-key correction required by the customer-device foreign key.
- Worker routing to the active Vercel deployment.
- Android/desktop release metadata alignment at 1.0.6.

Relevant reference:
- [Phase 2 usage and fair-use architecture](phase-2-usage-fair-use-architecture.md)
- [Network access policy](network-access-policy.md)
- [Release management](release-management.md)

These merged changes are the starting point for verification. Historical findings in earlier design documents must be rechecked against current `main` before being called open defects.

## 3. Acceptance principles and non-negotiable safety rules

1. **No inferred success.** A sent command is not an applied configuration; an ACK is not always proof of effective traffic behaviour.
2. **Unknown is not zero.** Missing, stale, reset, incomplete or source-ambiguous measurements must not become zero usage.
3. **No unsafe throttle.** Effective upload and download limits must each be independently validated and must not exceed the subscriber's purchased entitlement.
4. **No cross-tenant action.** Every router, subscriber, session, queue, accounting sample and enforcement state must be scoped to its owning tenant.
5. **No operator configuration destruction.** Only Tenvik-owned resources with verified ownership markers may be modified or removed.
6. **No partial-success masking.** If one of several sessions, IP targets or routers fails, the aggregate state must remain partial/degraded—not successful.
7. **No destructive lab setup.** Do not factory-reset the physical router or overwrite its existing configuration as a shortcut.
8. **No production subscriber experiments.** Use a dedicated test subscriber, package, address range and controlled traffic.
9. **No unapproved disconnect.** Do not disconnect users as a substitute for failed throttling unless a separately defined policy explicitly authorizes it.
10. **No release claim without evidence.** Automated, staging, production and physical-hardware results must be reported separately.

## 4. System architecture

### 4.1 Logical architecture

```mermaid
flowchart TB
  OP[ISP operator] --> UI[Tenvik web / mobile interface]
  UI --> API[Authenticated application APIs]
  API --> TEN[Tenant and ownership policy]
  API --> PROV[Provisioning orchestration]
  API --> USAGE[Usage and accounting services]
  API --> POLICY[Fair-use policy engine]
  API --> SESSION[Session lifecycle service]

  TEN --> DB[(Supabase / PostgreSQL)]
  PROV --> DB
  USAGE --> DB
  POLICY --> DB
  SESSION --> DB

  WORKER[Background worker] --> PROV
  WORKER --> USAGE
  WORKER --> POLICY
  WORKER --> SESSION

  PROV --> RESOLVE[Per-subscription authority resolver]
  USAGE --> SOURCE[Per-subscription accounting-source resolver]
  POLICY --> RESOLVE
  SESSION --> RESOLVE

  RESOLVE --> ROS[RouterOS adapter]
  RESOLVE --> RAD[FreeRADIUS adapter]
  SOURCE --> ROS
  SOURCE --> RAD

  ROS <--> MT[MikroTik RouterOS NAS]
  RAD <--> FR[FreeRADIUS]
  FR <--> MT
  MT --> CLIENT[Subscriber devices]
```

The diagram is logical. The audit must map each box to actual modules, functions, database tables and worker handlers in the current repository. Do not create duplicate services merely to match the diagram.

### 4.2 Architectural responsibilities

| Component | Responsibility | Required invariant |
|---|---|---|
| Operator interface | Initiate and inspect ISP operations | Tenant-scoped access and honest operation state |
| Application API | Validate requests and enforce authorization | No trust in client-supplied tenant or ownership identifiers |
| Tenant/ownership policy | Resolve tenant ownership and permitted scope | No cross-tenant reads or mutations |
| Provisioning orchestration | Translate subscriber/package intent into network configuration | Idempotent, ordered, observable side effects |
| Authority resolver | Determine applied authentication authority per subscription | Requested configuration is not confused with successfully applied authority |
| RouterOS adapter | Router API operations, local users, queues and session observations | Verify readback and preserve unrelated router configuration |
| FreeRADIUS adapter | Authentication/accounting and dynamic authorization | Correct NAS/session identity and protocol-aware outcomes |
| Accounting ingestion | Accept RouterOS and RADIUS observations | Correct source per subscription; deduplicate and validate |
| Counter-delta engine | Convert cumulative observations into interval usage | Reset, gap, direction and freshness handling |
| Billing allocator | Allocate measured intervals into billing periods | Half-open time windows and conserved usage |
| Fair-use policy engine | Decide whether policy thresholds and eligibility are met | Deterministic decision; uncertain measurements do not trigger unsafe action |
| Enforcement adapters | Apply queue or RADIUS changes | Per-target acknowledgement, readback and idempotent retry |
| Worker | Execute scheduled/retryable work | Bounded, observable, concurrency-safe execution |
| PostgreSQL/Supabase | Persist configuration, measurement and state | Tenant isolation, migration integrity and auditable state transitions |

### 4.3 Authority and adapter boundary

Authentication authority, accounting source and enforcement mechanism are related but distinct concepts. The implementation must not assume that a deployment-wide RADIUS URL proves that every subscriber authenticates through RADIUS.

The per-subscription resolution result should make the following explicit:

- Authentication authority: `router_local` or `freeradius`.
- Accounting source: `routeros` or `radius`.
- Owning tenant, NAS/router and site.
- Relevant subscriber/session identifiers.
- Applicable enforcement adapter.
- Resolution status and a stable failure/degraded reason.

Provisioning, usage ingestion, fair-use evaluation, suspension, disconnect and restoration must use consistent authority-resolution semantics. Do not duplicate subtly different `automatic` authority rules across workers.

Persisted last-successfully-applied authority takes precedence over an uncommitted requested change. A transition is not complete merely because the desired setting was saved.

### 4.4 State ownership

Separate these concepts in persistence and API responses:

- **Desired state:** what the operator or policy requests.
- **Applied state:** what the adapter successfully changed.
- **Verified state:** what readback or protocol/device evidence confirms.
- **Observed state:** what the router/RADIUS accounting currently reports.
- **Degraded state:** where intent and verified/observed state cannot be reconciled.

Never overwrite verified applied state with an unverified desired value. Preserve last known verified state and record the failure.

---

## 5. Core algorithms and correctness contracts

This section defines the algorithmic properties to verify. It is not permission to replace current implementations without a demonstrated gap.

### 5.1 Per-subscription authority resolution

**Inputs:** subscription, tenant, requested authority, persisted last-applied authority, RADIUS configuration/health, assigned NAS and session context.

**Expected algorithm:**

1. Load the subscription and its tenant-owned provisioning/network records.
2. Validate that the assigned NAS belongs to the same tenant and is usable.
3. If a last-successfully-applied authority is persisted, use it as the current applied authority.
4. Resolve a requested authority change as a transition requiring provisioning and verification; do not silently treat it as already applied.
5. Resolve accounting source and enforcement adapter from the effective authority and actual session/source availability.
6. Return an explicit resolution result or stable failure reason. Do not guess a source from missing configuration.
7. Record transition outcomes and effective time when the authority actually changes.

**Required invariants:**

- RADIUS becoming globally available does not silently convert existing local subscribers to RADIUS.
- RADIUS becoming unavailable does not silently convert active RADIUS subscribers to local authentication.
- Provisioning failure does not advance the last-applied authority.
- Tenant/NAS mismatch is a hard failure.
- Usage and enforcement use compatible source/authority resolution.

**Tests:** mixed-authority tenant; persisted local while RADIUS is available; persisted RADIUS while endpoint is unavailable; requested authority differs from applied authority; NAS belongs to another tenant; provisioning fails halfway; retry after partial failure.

### 5.2 Counter-delta algorithm

RouterOS and RADIUS commonly expose cumulative counters. Cumulative totals are observations, not interval usage.

For two valid observations in the same counter epoch:

[
Delta_{in} = C_{in,new} - C_{in,old}
]

[
Delta_{out} = C_{out,new} - C_{out,old}
]

Use the repository's documented upload/download mapping consistently. Do not silently swap interface input/output and subscriber upload/download semantics.

**Algorithm contract:**

1. Identify the tenant, subscription, source, NAS and session/counter identity.
2. Validate observation timestamps, integer range, source identity and monotonicity.
3. Match a previous observation from the same counter epoch/session identity.
4. If counters are monotonic, compute non-negative deltas.
5. If a counter decreases, classify a reset/new epoch; do not emit a negative delta or count the new total as an ordinary delta without a defined baseline rule.
6. If the previous sample is missing, record a baseline/unknown interval rather than inventing historical usage.
7. If the observation gap exceeds the completeness threshold, mark the interval incomplete/estimated according to the explicit policy.
8. Persist raw observations and provenance so calculations can be replayed.
9. Make reprocessing idempotent.

**Required properties:**

- No negative usage.
- No duplicate counting on worker retry.
- No combining of overlapping RouterOS and RADIUS observations for the same traffic interval.
- Counter reset is not treated as zero usage.
- Missing samples remain unknown/incomplete.
- Upload and download directions are tested independently.

### 5.3 Billing-period allocation

Use half-open intervals:

[
[periodStart, periodEnd)
]

All instants must be normalized consistently (UTC for persisted instants), while subscription billing anchors and local display rules remain explicit.

For a measured session interval ([t_0,t_1)), determine its overlap with each billing period. A fully contained observation can be allocated directly. An interval crossing a boundary requires a documented estimation method; it must be labelled estimated, not exact.

**Required algorithm properties:**

- Respect the subscription's actual billing anchor; do not approximate a calendar month as a fixed number of milliseconds.
- Preserve integer octet totals and handle allocation remainders deterministically.
- Never allocate usage outside the measured interval.
- Reconcile late interim/Stop records into the original period.
- Reprocessing uses absolute/upserted totals, not additive increments.
- Keep source/session provenance and completeness information.
- Do not silently combine duplicate source coverage.
- Make the reconciliation horizon explicit and justified by accounting retention and maximum expected session duration.

**Test cases:** interval wholly inside a period; interval crossing midnight; month-end; leap day; billing anchor on 29th/30th/31st; late Stop; duplicate Stop; missing previous sample; router restart; delayed observation outside the normal worker lookback.

### 5.4 Usage rollups and provenance

A rollup is a derived view of source observations. It must be reproducible and explainable.

The audit must verify whether current persistence captures:

- Subscription, tenant and billing period.
- Input/output totals and units.
- Source identity and source segments/effective intervals.
- Measurement confidence/completeness.
- Last observation and reconciliation watermark.
- Whether late corrections or rebuilds occurred.

A source/authority change mid-period must not erase pre-transition usage or double-count overlapping observations. If current schema cannot express source segments and effective times, document a focused schema/algorithm proposal before implementation.

Do not delete or replace existing production rollups until a safe backfill/rebuild and reconciliation strategy is reviewed.

### 5.5 Fair-use eligibility and threshold evaluation

Fair-use is a policy decision, not a side effect of a counter query.

The policy input must identify:

- Subscriber and tenant.
- Policy/package and cap.
- Billing period and reset boundary.
- Usage total, measurement source and source provenance.
- Measurement freshness and confidence.
- Exemptions, grace and manual overrides if supported.
- Current desired/applied/verified enforcement state.

**Eligibility rule:** missing, stale, source-ambiguous, reset-uncertain or otherwise insufficient measurements must not trigger a new restrictive action. Return a degraded/unknown reason and preserve the last verified network state.

Threshold comparison must have explicitly defined semantics (for example, whether the cap activates at `used >= cap` or `used > cap`). Define hysteresis or a stable transition policy to prevent repeated queue/CoA changes when late corrections move usage around the threshold.

The policy engine should be deterministic and side-effect free. It returns a desired action and reason; an adapter performs the action separately.

### 5.6 Directional throttle calculation

Upload and download are separate contracted rates. Never derive both from one scalar unless the plan explicitly defines symmetric rates.

For each direction independently:

- Validate the purchased plan rate.
- Validate the configured fair-use rate/override.
- Reject zero, negative, malformed or unsupported rates.
- Apply the policy's intended cap without exceeding the purchased rate.
- Convert units and RouterOS/RADIUS direction semantics in one tested conversion layer.

Conceptually:

[
effectiveDown = min(requestedDown, purchasedDown)
]

[
effectiveUp = min(requestedUp, purchasedUp)
]

The actual policy may use a lower configured throttle, but it must not exceed either purchased entitlement. The implementation must also verify units (bps/kbps/Mbps), rounding and RouterOS max-limit ordering.

**Tests:** asymmetric package; symmetric package; override above plan; override below plan; missing upload; missing download; zero/negative values; unit conversion; boundary rounding.

### 5.7 Fair-use lifecycle and reconciliation

Target lifecycle:

```text
monitoring
  -> eligible
  -> over_limit
  -> throttle_pending
  -> throttled
  -> restore_pending
  -> restored

Any state may become degraded when measurement or enforcement is uncertain.
```

The audit must verify that current state persistence supports desired/applied state, timestamps, attempts, errors and target-level outcomes. If state is only subscription-level while there are multiple active sessions/IPs/routers, identify how partial target success is represented.

Retries must be idempotent. A newer plan, cap reset, suspension, deletion, NAS reassignment or authority transition must reconcile the old restriction safely. An older worker must not overwrite a newer policy decision.

### 5.8 RouterOS-local queue enforcement

For local-auth subscribers, verify the actual queue mechanism used by the current adapter (including simple queues where applicable).

**Expected workflow:**

1. Resolve the exact tenant-owned NAS and live subscriber session/IP.
2. Validate IP/session identity and avoid ambiguous targets.
3. Check RouterOS version and required API capabilities.
4. Detect FastTrack and queue-order/parent interactions that can bypass or alter simple-queue behaviour.
5. Identify an existing queue by an exact Tenvik ownership marker and stable subscriber/session identity.
6. Never adopt or delete an operator-created queue merely because its name or target IP looks similar.
7. Apply independent upload/download max-limit values.
8. Read the queue back and validate target, rates, ordering and ownership marker.
9. Record per-router/per-session result and verification time.
10. On retry, reconcile the same owned resource rather than creating duplicates.
11. On restoration, remove or restore only the Tenvik-owned restriction and verify the paid plan policy.

**Multi-target behaviour:** if a subscriber has several live sessions/IPs or multiple NAS targets, record every result. Partial success remains partial/degraded. Do not claim subscriber-level success until all required targets have passed.

### 5.9 FreeRADIUS and dynamic authorization

For central-RADIUS subscribers, verify the current RADIUS integration and RFC 5176 dynamic authorization/disconnect flow.

Check:

- Stable NAS identity and shared-secret selection.
- Correct session identifiers and target NAS.
- CoA/Disconnect packet construction and response validation.
- ACK versus NAK/timeout/unsupported attribute handling.
- Vendor and RouterOS attribute semantics, especially upload/download direction.
- Multiple sessions and multiple NAS devices.
- Stale session records and session closure.
- Whether the NAS exposes a way to verify the effective policy after CoA.
- Safe fallback behaviour when a NAS does not support the requested operation.

An ACK indicates protocol acceptance, not necessarily end-to-end traffic shaping. Where readback is available, verify the effective state. Unsupported attributes must degrade explicitly; do not silently claim enforcement.

### 5.10 Session disconnect

A disconnect request must identify the exact session and NAS. It must not be a broad username-only action if that could affect unrelated sessions.

Verify:

1. Target session belongs to the subscriber and tenant.
2. Correct adapter is selected from effective authority.
3. Disconnect operation is sent to the owning NAS or RouterOS session API.
4. Device/protocol response is checked.
5. Session disappearance/Stop event is observed or a timeout/degraded state is recorded.
6. Usage is finalized/reconciled without duplicate accounting.
7. Tenvik session state converges to the observed network state.

### 5.11 RADIUS outage and recovery

Test local and RADIUS subscriber cohorts separately.

- Local-auth subscribers must continue using their local RouterOS path if that is the applied authority and the router is healthy.
- RADIUS-dependent authentication must fail safely when RADIUS is unavailable; do not silently change authority.
- Existing RADIUS sessions must not be misrepresented as local sessions.
- Accounting-source health must be visible; unavailable is not zero.
- On recovery, reconnect/reconciliation must not duplicate sessions, samples, queues or enforcement actions.
- Authority changes require an explicit transition, old-session handling, effective time and accounting continuity.

---

## 6. Test strategy and environments

### 6.1 Environment tiers

| Tier | Environment | What it proves | What it cannot prove |
|---|---|---|---|
| T0 | Pure unit tests | Algorithms, validation, state transitions | External service/device behaviour |
| T1 | Integration tests with PostgreSQL and protocol fakes | Persistence, transactions, retries and adapter contracts | Actual RouterOS semantics |
| T2 | Production SaaS/worker | Deployment, authentication, tenant-scoped jobs and real DB operations | Physical router enforcement |
| T3 | Isolated RouterOS lab | Actual API, provisioning, counters, queues, sessions and failure behaviour | Broad vendor compatibility beyond tested hardware/version |

Do not conflate results across tiers.

### 6.2 Software-readiness audit

Before connecting the lab router:

1. Inspect current `main` implementation and map architecture components to concrete files/functions.
2. Inspect the current database schema and migration history relevant to NAS, provisioning, sessions, usage samples, rollups and fair-use states.
3. Inspect worker handlers, retry/idempotency controls and concurrency guards.
4. Inspect RouterOS API adapter command construction, timeout, TLS/transport and readback behaviour.
5. Inspect FreeRADIUS packet/attribute and session identity handling.
6. Inspect tenant isolation around every router/subscriber/session/queue/accounting lookup.
7. Run existing targeted tests and record commands/results.
8. Add tests only for uncovered acceptance properties or reproducible defects.
9. Produce a capability matrix with PASS / FAIL / BLOCKED / NOT TESTED and links to evidence.

### 6.3 Required automated test matrix

| Domain | Required scenarios |
|---|---|
| Tenant isolation | Foreign tenant NAS, subscriber, session, queue and sample identifiers |
| Authority | Mixed local/RADIUS tenant; persisted source; availability changes; failed transition |
| Provisioning | Create/update/suspend/restore/delete; duplicate retry; partial router failure |
| Counters | Monotonic, reset, wrap/invalid, missing baseline, stale, duplicate and out-of-order sample |
| Billing | Half-open windows, anchor, month end, leap year, late record and replay |
| Source transition | Mid-period switch, old session remains online, delayed Stop and no double count |
| Fair-use | At/below/above threshold, stale/estimated usage, correction/hysteresis and exemption |
| Rates | Asymmetric plan, overrides, missing/invalid values, units and rounding |
| RouterOS queue | Ownership marker, existing operator queue, FastTrack, queue ordering, multi-IP, retry and restore |
| RADIUS | ACK, NAK, timeout, unsupported attribute, wrong NAS secret, multiple sessions and disconnect |
| Concurrency | Overlapping worker, stale version, duplicate job and newer plan superseding old action |
| Recovery | Router offline/online, RADIUS outage/recovery, worker retry and partial enforcement |

---

## 7. Physical MikroTik lab plan

The operator has a physical MikroTik available and is connected to it over Ethernet. The device will be used only after software readiness and architecture review.

### 7.1 Lab safety and prerequisites

Before making changes, collect a read-only baseline:

- Exact MikroTik model and architecture.
- RouterOS version and firmware.
- Interface list and link state.
- Existing management IP and routes.
- Bridge, VLAN and interface relationships.
- DHCP server/network and address pools.
- Firewall filter/NAT rules relevant to management and subscriber traffic.
- Existing queues and queue tree.
- FastTrack configuration.
- Local users and relevant PPP/Hotspot configuration (redact secrets).
- RADIUS configuration and NAS identity, if present.
- Current CPU, memory and uptime.

Do not publish credentials, shared secrets, private keys or customer information in logs or screenshots.

### 7.2 Dedicated test topology

Final addresses and interfaces are selected only after inspecting the current configuration.

```mermaid
flowchart LR
  APP[Tenvik SaaS / worker] -->|Authenticated API over secured path| MGMT[Router management interface]
  MGMT --> MT[MikroTik test router]
  MT --> TEST[Test subscriber IP range]
  TEST --> CLIENT[Test client]
  MT <--> RAD[FreeRADIUS test path]
```

Separate these logical roles:

- **Management path:** Tenvik-to-router API access.
- **Subscriber test path:** dedicated IP range and test client(s).
- **RADIUS path:** test authentication/accounting where applicable.
- **Existing network:** protected from lab changes.

The router may be behind NAT or have a private management address. Do not expose RouterOS API ports directly to the public internet. Prefer a secured private path/VPN or a tightly controlled outbound connectivity design compatible with the current deployment. Use a dedicated least-privilege RouterOS API account and restrict its source address where feasible.

### 7.3 Hardware acceptance sequence

| Step | Action | Pass evidence |
|---|---|---|
| H0 | Read-only inventory and backup/export | Baseline captured; secrets redacted; recovery path known |
| H1 | Establish secured management connectivity | Tenvik authenticates and identifies the expected router |
| H2 | Register NAS/device in correct tenant | Ownership and NAS identity verified |
| H3 | Provision dedicated test subscriber/package | Router configuration matches Tenvik intent |
| H4 | Local authentication | Test client authenticates locally; session is visible |
| H5 | RADIUS authentication | Test client authenticates through RADIUS; accounting identity matches |
| H6 | Generate controlled traffic | Router counter deltas and Tenvik usage reconcile within declared tolerance |
| H7 | Apply fair-use throttle | Readback confirms upload/download rates; traffic test confirms effective shaping |
| H8 | Disconnect | Exact session ends; state and accounting reconcile |
| H9 | RADIUS outage | Local cohort remains healthy; RADIUS cohort fails safely |
| H10 | RADIUS recovery | Authentication/accounting/enforcement recover without duplicates or stale restrictions |
| H11 | Cleanup | Test subscriber and Tenvik-owned resources removed/restored; unrelated config unchanged |

### 7.4 Traffic and measurement methodology

Use a controlled client and repeatable traffic source. Record:

- Start/end timestamps.
- Router interface/session counters before and after.
- Tenvik sample IDs and computed deltas.
- Expected test bytes and tool measurement, where available.
- Upload/download mapping.
- Polling interval and observation gap.
- Any retransmission/overhead or protocol differences.

Define an acceptance tolerance before running the test. Do not require exact equality between application payload bytes and interface-level octets; they measure different layers. The comparison must use like-for-like counters and explain expected overhead.

For throttling, test upload and download independently with a rate substantially below the normal package speed. Verify both router configuration/readback and sustained observed throughput. A configured max-limit alone is not enough.

### 7.5 Safe test subscriber policy

- Use a clearly named lab subscriber and dedicated package.
- No real customer credentials or traffic.
- No production payment or M-Pesa transaction.
- Use an explicitly low-risk traffic profile.
- Confirm a rollback/cleanup procedure before applying queues or profiles.
- Keep a record of every changed RouterOS resource.
- Never remove resources lacking a verified Tenvik ownership marker.

---

## 8. Execution programme and work boundaries

This programme is ordered to minimize churn and prevent premature hardware testing.

### Gate 0 — Production checkpoint

**Status:** worker execution passed.

Evidence: run 47504116299, 10 claimed, 0 failed, 126 scheduled. Keep production migration/deployment evidence with the acceptance report.

Exit criteria:
- Production deployment corresponds to intended main commit.
- Migration application is evidenced from production deployment/ledger, not inferred from CI.
- Worker returns valid response and `failed: []`.

### Gate 1 — Repository software-readiness audit

Tasks:
- Map current implementation to sections 4 and 5.
- Reconcile the old Phase 2 audit findings with merged #152/#154 and current code.
- Inspect actual tests, schemas, worker handlers and adapters.
- Produce a PASS / FAIL / BLOCKED / NOT TESTED matrix.
- Do not create a PR merely to document already-completed behaviour.

Deliverable: **Software Readiness and Gap Report**.

### Gate 2 — Algorithm and architecture verification

Prioritize:

1. Per-subscription authority and accounting-source consistency.
2. Source transition timeline/effective-time handling.
3. Counter reset, gap and late accounting correctness.
4. Billing-period boundary and rollup provenance.
5. Fair-use eligibility/confidence and threshold stability.
6. Independent upload/download throttle calculations.
7. Per-session/per-router enforcement state and partial success.
8. RouterOS queue ownership, FastTrack and readback.
9. RADIUS CoA/Disconnect semantics and verification.
10. Concurrency, idempotency and recovery.

Deliverable: **Algorithm Verification Report** and only the necessary focused defect specifications.

### Gate 3 — Automated integration acceptance

Run existing and targeted tests against PostgreSQL and protocol fakes. Test tenant isolation and failure injection. No hardware claims at this gate.

Exit criteria:
- All mandatory automated tests pass.
- No unresolved critical/high-severity correctness or isolation defects.
- Every known limitation is recorded.
- Focused fixes are merged and deployed before lab use.

### Gate 4 — Physical lab preparation

- Inventory and backup the router configuration.
- Agree the management path and test subnet.
- Create/restrict a least-privilege API account.
- Verify tenant/NAS mapping.
- Prepare a dedicated test client and traffic plan.
- Confirm rollback and cleanup.

Exit criteria: lab is isolated and safe to test.

### Gate 5 — Real RouterOS acceptance

Execute H0–H11 in order. Capture raw evidence and label every result PASS / FAIL / BLOCKED / NOT TESTED.

### Gate 6 — Defect remediation and regression

Only defects demonstrated by evidence receive code changes. Each fix must include:
- Reproduction and impact.
- Root cause.
- Tenant/security/safety impact.
- Focused implementation.
- Regression tests.
- Independent review.
- CI and deployment verification.
- Re-run of affected hardware acceptance cases.

Do not hold unrelated completed work hostage to a minor isolated issue. Do not bypass critical security, data-integrity or subscriber-impacting failures.

### Gate 7 — Final readiness decision

Produce a signed-off engineering report covering:
- Verified production baseline.
- Router model and RouterOS version tested.
- Supported authentication modes actually tested.
- Usage and billing accuracy results/tolerances.
- Fair-use upload/download enforcement results.
- Disconnect and outage/recovery results.
- Tenant isolation and safety results.
- Known limitations and unsupported configurations.
- Release/rollback recommendation.

Only verified capabilities may be described as production-ready.

---

## 9. Acceptance evidence format

Every test record should use this structure:

| Field | Description |
|---|---|
| Test ID | Stable identifier, e.g. `H7-DOWNLOAD` |
| Requirement | Behaviour being proven |
| Environment | T0/T1/T2/T3 |
| Build/commit | Exact Tenvik commit and deployment |
| Device | Router model, RouterOS version, NAS identity (non-secret) |
| Preconditions | Subscriber, package, session and test topology |
| Procedure | Exact repeatable steps |
| Expected | Defined result and tolerance |
| Observed | Actual result, readback and traffic/counter evidence |
| Outcome | PASS / FAIL / BLOCKED / NOT TESTED |
| Artifacts | Redacted logs, screenshots, sample IDs and timestamps |
| Follow-up | Defect, owner and retest requirement |

Do not include secrets, customer personal data or unredacted network credentials in the report.

## 10. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Production router accidentally modified | Dedicated lab subscriber/range; inventory and backup first |
| Public exposure of RouterOS API | Secured private connectivity; no public API port exposure |
| Cross-tenant NAS/session reference | Tenant-scoped lookup and negative tests |
| False usage from reset/gap | Counter epochs, explicit confidence and reconciliation |
| Wrong billing period | Half-open UTC intervals, billing anchor tests and late-record replay |
| Over-throttling | Independent directional bounds and real throughput tests |
| Queue collision with operator config | Exact ownership markers and readback |
| FastTrack bypass | Detect and report degraded enforcement; test actual traffic |
| CoA ACK mistaken for shaping | Verify effective NAS state and traffic |
| RADIUS outage changes authority silently | Persisted applied authority and explicit transition |
| Partial multi-session operation hidden | Per-target state and aggregate degraded result |
| Worker race overwrites newer plan | Version/fencing/idempotency controls |
| Stale source after authority switch | Effective-time source timeline and session closure/reconciliation |
| False production-readiness claim | Separate T0–T3 evidence and explicit unsupported list |

## 11. Out of scope unless a verified gap requires it

- Replacing the existing Supabase/Vercel architecture.
- Reintroducing Kubernetes.
- Rewriting the worker or provisioning system without evidence.
- Adding a second source-of-truth for authority or accounting.
- Connecting the physical router before software-readiness gates pass.
- Broad UI redesign during network acceptance.
- Declaring all RouterOS versions, NAS vendors, IPv6, DHCP/IPoE, PPPoE or Hotspot modes supported without explicit testing.
- Publishing a new Android/desktop release solely because this acceptance plan exists.

## 12. Final definition of done

The programme is complete only when all of the following are true:

- [ ] Production deployment and migration state are evidenced.
- [ ] Production worker completes cleanly with no failed jobs.
- [ ] Current code is mapped to the documented architecture.
- [ ] Per-subscription authority and accounting source are verified.
- [ ] Counter delta, reset, gap and late-record algorithms pass.
- [ ] Billing-period allocation and reconciliation pass.
- [ ] Fair-use eligibility and directional rate calculations pass.
- [ ] Per-target RouterOS/RADIUS enforcement and recovery pass.
- [ ] Tenant isolation and ownership protections pass.
- [ ] Physical MikroTik is registered and managed by Tenvik.
- [ ] Local and RADIUS authentication are independently verified.
- [ ] Actual usage measurements reconcile within documented tolerance.
- [ ] Actual upload and download throttling are demonstrated.
- [ ] Session disconnect and RADIUS outage/recovery are demonstrated.
- [ ] Cleanup leaves unrelated router configuration unchanged.
- [ ] Known limitations are documented and release decision is recorded.

**Programme success means Tenvik has demonstrated the subscriber lifecycle on a real RouterOS device—not merely that the code compiles, tests pass or API commands return successfully.**
