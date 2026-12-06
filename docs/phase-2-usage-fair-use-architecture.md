# Phase 2 — Usage Accuracy and Fair-Use Enforcement Architecture

**Status:** implementation baseline with remaining source-transition, late-correction and remote-enforcement gaps  
**Repository:** `KyleBrian/tenvik-keyd`  
**Base:** `main` at `9cdd47cb58fb23605a38bfb3d07bbf544cbd5ff6`

## Objective

Make usage measurement, billing-period allocation and fair-use enforcement reliable enough to operate on a live ISP network. A usage estimate must never be silently presented as an exact measurement, and a failed or ambiguous measurement must never be converted into an enforcement decision.

This phase covers both central FreeRADIUS and RouterOS-local authentication. It must preserve the per-subscription authority introduced in PR #150.

## Current architecture (verified in source)

```mermaid
flowchart TD
  A[RouterOS active-session counters] --> B[usage_counter_samples]
  C[FreeRADIUS radacct] --> D[usage_counter_samples]
  B --> E[Counter delta and reset detection]
  D --> E
  E --> F[Billing-period allocation]
  F --> G[usage_rollups]
  G --> H[Fair-use policy evaluation]
  H --> I{Authentication authority}
  I -->|Central FreeRADIUS| J[RFC 5176 CoA]
  I -->|Local MikroTik| K[Owned RouterOS simple queues]
  J --> L[Applied enforcement state]
  K --> L
```

### Measurement pipeline

- RouterOS and FreeRADIUS counters are cumulative observations, not interval usage.
- `usage_counter_samples` stores source, session identity, observation time, octets, duration, baseline, incomplete and freshness metadata.
- `counter-samples.ts` computes deltas, detects counter resets and allocates intervals across half-open billing windows.
- Boundary allocations, resets, incomplete observations and partial coverage are marked estimated. Terminal sessions without a final counter snapshot additionally mark the affected rollup periods incomplete; the fair-use worker fails closed for those periods.
- `usage_rollups` is written as absolute totals through upsert, so reprocessing does not increment totals.
- PR #150 selects an accounting source per subscription during ingestion.

### Existing enforcement mechanisms

- Central RADIUS enforcement uses RFC 5176 CoA and the configured NAS shared secret.
- RouterOS-local enforcement creates tenant/subscriber-owned simple queues for each live session IP.
- Local queue ownership is recorded in the queue comment; unrelated operator queues must never be removed.
- FastTrack is detected because FastTracked traffic can bypass simple queues. The worker records a degraded result rather than claiming success.
- `fair_use_enforcement_states` currently stores desired/applied attributes, state, timestamp, attempts and last error.

## Per-subscription authority — implemented

The earlier tenant-wide source-selection defect is resolved in the current implementation. `fupEnforce` and `loadFupState` resolve the persisted accounting source per subscription, partition central-RADIUS and RouterOS-local cohorts, and dispatch them through their respective enforcement paths. Mixed-authority regression tests cover source isolation and independent throttle rates.

The remaining enforcement gap is transport: RouterOS-local enforcement still contains direct cloud-to-router calls. Those calls must be moved behind the local management connector before remote management can be considered complete.

## Additional design risks requiring resolution

1. **Throttle rates are currently scalar and symmetric.** The current calculation derives a single rate from download speed and applies it to both directions. A plan with asymmetric upload/download limits can therefore receive a throttle that is higher than its purchased rate in one direction. Explicit overrides can also exceed the plan rate. The policy must calculate bounded upload and download rates independently.
2. **Threshold behaviour has no explicit hysteresis.** A strict `used > cap` comparison is correct for the initial entitlement boundary, but late accounting corrections or reset observations can move usage back and forth around the cap. Define a stable transition policy and do not oscillate queues/CoA on small corrections.
3. **Enforcement state is subscription-level.** A subscriber can have multiple simultaneous sessions or multiple local IP targets. The state model does not record per-session/per-router acknowledgement. Partial success must remain visible and retries must reconcile all targets without claiming the whole subscriber is enforced.
4. **Accounting-source changes are not time-versioned.** Ingestion currently selects one source for the entire subscription window from the subscription's current authority. If authority changes mid-period, samples from the previous source can be omitted, and an existing rollup can remain or be overwritten without a traceable source transition. The current `usage_rollups` row has no source provenance or effective interval. Introduce an append-only authority/source timeline and allocate samples against the effective source interval; preserve pre-switch usage and never merge overlapping duplicate sources.
5. **Late accounting corrections are bounded by the current window loader.** The usage worker loads the current and at most one previous billing period, and the previous period is included only when its end falls inside the configured lookback. A late RADIUS Stop or delayed RouterOS observation that arrives after that bound can no longer correct the earlier billing period. The reconciliation horizon must be explicit and based on source retention/session duration, not a fixed 62-day assumption.
6. **Rollup provenance and deletion/reconciliation are incomplete.** `usage_rollups` stores absolute totals per subscription/period but not the source or source interval that produced them. The writer upserts only periods with newly planned writes; it does not have a completeness watermark or a safe tombstone/rebuild protocol. Source changes and late corrections can therefore leave stale or ambiguous totals. Add source-segment provenance and a completeness-aware rebuild path before changing or deleting existing totals.
7. **Local enforcement scans all active routers per subscriber.** Prefer the assigned NAS/session ownership and only broaden cleanup when reconciling previously Tenvik-owned queues. Keep cross-tenant and operator-created queue protection.
8. **Accounting confidence must be explicit at the policy boundary.** Terminal RouterOS sessions that disappear between polls now create an explicit incomplete billing-period marker; incomplete current periods are shown as unmeasured and fair-use enforcement pauses while a live session exists. Other estimates, counter resets, long gaps and source health still need a complete enforcement eligibility rule and operator-visible reason.
9. **Recovery is a first-class operation.** Plan changes, cap resets, authority changes, subscriber suspension/deletion, NAS reassignment and worker retries must remove or restore only Tenvik-owned enforcement and must verify readback.
10. **RADIUS and RouterOS are not interchangeable.** CoA support and attributes vary by NAS/vendor and RouterOS version. Unsupported attributes or missing session identifiers must degrade safely; no success should be inferred from sending a packet or writing a queue.
11. **Operational observability is incomplete.** The operator needs last measured time, source, estimate/confidence, threshold, desired action, actual action, target NAS/session, acknowledgement/readback, retry count and a clear degraded reason.
12. **Concurrency needs explicit reconciliation.** Ingestion and enforcement can overlap or be retried. Enforcement must be serialized per subscription/NAS or use optimistic state/version checks so an older worker cannot overwrite a newer plan or allowance state.
13. **Fair-use policy semantics need to be explicit.** Define whether the cap is per subscription, per customer, per device or shared across concurrent sessions; define reset timing, grace, monitor-only, exemptions and manual overrides. Do not infer policy from a UI label.
14. **Resolved authentication authority is not persisted on legacy provisioning records.** `automatic` is resolved from current RADIUS availability each time provisioning, ingestion or fair-use evaluation runs unless a last-successfully-applied source has been recorded. Adding/removing the deployment-wide RADIUS URL can therefore change the selected accounting/enforcement source without proving that the subscriber was re-provisioned or that existing sessions moved. PR #154 begins persisting the last successful source; legacy rows still require explicit reconciliation.
15. **Authority transitions do not yet have an effective-time/session boundary.** Persisting only the latest source does not preserve historical source intervals. A local-auth session can remain online after a central-RADIUS switch, or a RADIUS session can remain online after a local switch. Usage may then be read from the new source while the old session continues to carry traffic. A complete transition must disconnect/close the old-authority sessions, verify the transition, record an effective timestamp and keep an append-only source timeline so pre-switch usage is retained.

## Target architecture

### 1. One source-of-truth policy resolver

A pure resolver returns, per subscription:

- authentication authority (`freeradius` or `router_local`);
- accounting source (`radius` or `routeros`);
- owning NAS and site;
- supported enforcement adapter;
- a failure code when the authority, source or NAS cannot be resolved.

Provisioning, usage ingestion, fair-use evaluation, suspension, disconnect and restoration must consume the same resolution result. Do not duplicate automatic-authority rules in separate workers.

### 2. Measurement contract

Each measurement supplied to policy evaluation must include:

- subscription and source identity;
- session identity and NAS identity;
- interval start/end and raw cumulative observations;
- computed input/output deltas;
- whether the interval is complete, estimated, reset or incomplete;
- latest actual observation timestamp and source poll health.

A missing observation is **unknown**, not zero. An old observation is **stale**, not zero. A reset is a new counter epoch, not negative usage. Estimates remain labelled through rollup, dashboard and enforcement.

### 3. Billing allocation contract

- Use half-open windows `[periodStart, periodEnd)` and UTC instants.
- Preserve the subscription's billing anchor; do not approximate calendar months by fixed milliseconds.
- Allocate a delta across a boundary only as an estimate, and conserve integer remainders only when the entire interval is covered by the supplied periods.
- Reconcile late Stop/interim records into the original period using absolute upserts.
- Never allocate one session's counters to two subscriptions or combine the same subscriber's RADIUS and RouterOS samples.
- Expose data completeness and estimate status to billing and fair-use policy.

### 4. Fair-use policy lifecycle

The desired lifecycle is:

```text
monitoring
  -> eligible
  -> over_limit
  -> throttle_pending
  -> throttled
  -> restore_pending
  -> restored

Any state may move to degraded when measurement or enforcement is uncertain.
Degraded is not equivalent to restored, and must retain the last verified network state.
```

Policy decisions are pure and deterministic. The enforcement adapter performs the side effect, verifies the result, and records a per-target outcome. Retries are idempotent. A plan reset or policy change must explicitly restore the paid plan rate.

### 5. Rate calculation

Calculate upload and download independently. The effective throttle must never exceed the corresponding purchased rate. An operator override is a ceiling request, not permission to raise a subscriber's contracted speed. Validate minimum supported rates and reject invalid/zero/negative values. Preserve RouterOS queue direction semantics and RADIUS vendor attribute direction semantics in one tested conversion layer.

### 6. Enforcement adapters

**RouterOS-local**
- Resolve each live session to the correct tenant-owned NAS and IP address.
- Detect FastTrack and queue-order conflicts.
- Manage only queues carrying the exact Tenvik ownership marker.
- Apply and read back the target, upload/download max-limit and ownership marker.
- Handle multiple IPs and routers without dropping existing restrictions on partial discovery.
- Restore only Tenvik-managed queues.

**Central FreeRADIUS**
- Identify every live session and its owning NAS using stable NAS/session identifiers.
- Send authenticated CoA to the correct NAS.
- Treat ACK as protocol acceptance, then verify effective state where the NAS exposes it.
- Track each session result; a partial success is not a subscriber-level success.
- Preserve Access-Accept-only quota attributes for the next login; do not send unsupported mutable attributes.

## Implementation sequence and PR boundaries

| PR | Scope | Required evidence |
|---|---|---|
| C1 | Per-subscription accounting-source resolution in fair-use state loading and dispatch; bounded asymmetric throttle calculation; regression tests | Mixed RADIUS/local tenant tests; no throttle rate above plan in either direction |
| C2 | Measurement confidence, billing-boundary reconciliation and late accounting correction | Reset/gap/late-Stop/billing-boundary tests; estimate status preserved |
| C3 | Fair-use lifecycle and per-target enforcement state/reconciliation | Idempotent transition/retry tests; partial target failure tests |
| C4 | RouterOS queue hardening and verification | FastTrack, queue collision/order, multi-IP, multi-NAS and restoration tests |
| C5 | RADIUS CoA lifecycle and mixed-authority integration | Multiple sessions/NAS, ACK/NAK, stale session and restore tests |
| C6 | Operator observability, documentation and acceptance harness | Clear degraded-state UI/API and controlled RouterOS/FreeRADIUS acceptance report |

The PRs can be consolidated for final release only after their independent checks and review findings are resolved. Source-transition history and late-arriving accounting corrections must be addressed before treating billing-period usage as production-grade. They should not be merged merely because unit tests pass.

## Non-negotiable safety gates

- Never throttle on missing, stale or source-ambiguous measurements.
- Never infer zero usage from an unavailable accounting source.
- Never raise either direction above the subscriber's purchased rate.
- Never remove operator-created queues or mutate an unrelated subscriber's session.
- Never mark a multi-target operation successful after only partial success.
- Never disconnect a subscriber as a substitute for a failed throttle unless an explicit, separately approved policy requires it.
- Keep production-router acceptance separate from mocks and unit tests.
- Record all known limitations and do not advertise unsupported NAS vendors, DHCP/IPoE, static-IP or IPv6 provisioning as complete.
