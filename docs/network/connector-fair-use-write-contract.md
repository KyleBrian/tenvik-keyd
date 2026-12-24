# Connector-mediated local fair-use queue reconciliation

Status: future write-operation contract only. It is not enabled in the current read-only connector rollout. Issue #160 requires physical read-only MikroTik acceptance before fair-use writes are enabled.

## Why this exists

The first connector release currently enables only system identity and resource reads. Active-session snapshots and fair-use queue writes are disabled until physical read-only acceptance is complete. A Vercel worker cannot open a socket to a router's private LAN address, so connector-bound routers must never use the direct cloud RouterOS client.

Until this contract is implemented and accepted against a lab router, `fup_enforce` must leave connector-managed queues untouched and report enforcement as degraded. It must not report a throttle as applied merely because an operation was queued.

## Scope

The first write milestone is deliberately narrow:

- Reconcile Tenvik-owned RouterOS simple queues for one tenant, one subscriber and one router.
- Support both applying/updating the complete desired queue set and restoring the subscriber by reconciling to an empty set.
- Preserve the existing RADIUS CoA path for RADIUS-managed subscribers.
- Keep direct RouterOS queue writes for routers that are not connector-bound.
- Do not implement arbitrary RouterOS commands, firewall writes, disconnects, profile changes, or general configuration writes.

The connector continues to initiate outbound HTTPS only. RouterOS credentials and private addresses remain in its local DPAPI-protected allowlist.

## Typed operation contract

Add one operation, `router.queue.simple.reconcile`, rather than exposing generic add/set/remove command words.

The input is a strict schema containing:

- `tenantId`: UUID matching the connector's tenant identity.
- `routerId`: already supplied by the fenced operation envelope and matched against the local allowlist.
- `username`: the exact subscriber username, bounded to the existing RADIUS username limit.
- `desiredQueues`: zero to ten desired queues, each containing `name`, `target`, `maxLimit`, and `comment`.

Validation requirements:

- `target` must be one host address with a /32 IPv4 or /128 IPv6 prefix.
- `maxLimit` must be two positive decimal Kbit/s values separated by one slash; no RouterOS syntax or arbitrary property names are accepted.
- Names and comments have strict length and character bounds.
- Every comment must start with the exact ownership prefix `tenvik:fup:{tenantId}:v2:{encodeURIComponent(username)}:` and end with the exact target.
- Duplicate names, comments, or targets are rejected.
- An empty `desiredQueues` array means restore: remove only queues carrying that exact tenant/subscriber ownership prefix.
- No host, port, credentials, command string, RouterOS path, or arbitrary attribute can appear in the input.

The operation result must include a bounded read-back of the final Tenvik-owned queue set for that subscriber. The cloud validates that the actual names, comments, targets and max-limits exactly match the desired state before recording enforcement as applied.

## Local connector execution algorithm

For each operation, the Windows connector:

1. Validates protocol version, issue/expiry time, lease identity and fencing generation.
2. Resolves the router UUID only through its DPAPI-protected local router allowlist.
3. Reads the RouterOS simple-queue table.
4. For every desired queue:
   - If the name exists with a different comment, fail with an ownership conflict; never overwrite it.
   - If the target is already owned by another queue outside this subscriber's exact ownership prefix, fail with a target conflict.
   - Add the queue if absent, or update only a queue whose comment matches the exact expected ownership comment.
5. Reads the queue table again and verifies every desired queue's name, comment, target and max-limit.
6. Only after every desired queue is verified, removes obsolete queues carrying the exact tenant/subscriber prefix.
7. Reads the queue table a final time and returns the exact resulting owned queue set.
8. Submits the result with the original lease token, lease ID and fencing generation. The cloud rejects stale or superseded leases.

If any desired queue fails to apply or read back, the connector does not remove obsolete queues. A retry can safely finish the desired set. Partial additions/updates remain explicitly unconfirmed until a later complete read-back succeeds.

The connector never deletes a queue based on its name alone. Ownership is proven by the exact comment marker. It never changes another tenant's queue or a manually managed queue.

## Cloud orchestration and state

The worker must treat connector writes as asynchronous state reconciliation, not as synchronous RouterOS calls:

1. Calculate the complete desired queue set from the current live sessions and the fair-use decision.
2. Require a fresh usage measurement and a recent successful connector snapshot. Missing or stale usage is not zero and must pause enforcement.
3. Persist a deterministic desired-state fingerprint and enqueue one idempotent reconcile operation per subscriber/router/fingerprint.
4. Mark enforcement pending/degraded while the operation is queued or leased. Do not set `appliedAt` or claim success yet.
5. On a successful, schema-valid result, verify the read-back exactly matches the desired state, then mark the subscriber/router state applied.
6. On conflict, offline, expiry, invalid result, or failed read-back, mark degraded/failed with a safe diagnostic. Preserve the last confirmed applied state.
7. When the subscriber is under cap, has no live session, or is otherwise eligible for restoration, enqueue the same operation with an empty desired set. Mark restored only after the connector confirms no owned queues remain.
8. If the connector is revoked or no longer bound to the router, reject pending results and do not fall back to direct cloud RouterOS access.

Operation idempotency keys must include tenant, router, subscription and desired-state fingerprint. A later desired state supersedes older queued work; fencing generations prevent an older lease from confirming stale state.

## Safety invariants

- No connector-bound router is reachable through a Vercel-side RouterOS socket.
- No remote write is described as applied until RouterOS read-back confirms it.
- No write is performed for a stale or incomplete usage snapshot.
- No existing manually managed or foreign-tenant queue is modified or deleted.
- No obsolete Tenvik queue is removed until the full new desired set has been applied and read back.
- Empty desired state removes only the exact Tenvik-owned queues for that tenant and subscriber.
- Every action is tenant-scoped, router-bound, lease-fenced and auditable.
- Failures preserve the last confirmed state and surface as degraded; they never silently become zero usage or successful enforcement.

## Required automated tests

### Contract and API
- Reject arbitrary RouterOS command words, hosts, credentials and unrecognized fields.
- Reject malformed targets, non-host CIDRs, invalid limits, overlong names/comments, duplicate targets and mismatched ownership comments.
- Reject cross-tenant router bindings and stale/replayed lease results.
- Reject result payloads that do not exactly describe the requested desired state.

### Connector
- Add a missing owned queue and verify it by read-back.
- Update an existing queue only when the exact ownership comment matches.
- Reject a same-name foreign queue and a target owned by a foreign/manual queue.
- Preserve old queues when any desired queue fails.
- Remove stale owned queues only after all desired queues pass read-back.
- Restore with an empty desired set and verify no matching owned queues remain.
- Handle retry after partial add/update without duplicating queues.
- Enforce row, response-byte, timeout and operation-expiry bounds.

### Worker
- Queue once for a stable desired-state fingerprint; do not duplicate on retries.
- Keep pending state until a valid connector result is accepted.
- Never claim applied on queue creation alone.
- Pause on stale usage, offline connector, invalid snapshot or failed operation.
- Apply restoration only after confirmed empty-state read-back.
- Ensure connector-bound routers never reach direct RouterOS queue methods.

## Lab acceptance

On the existing MikroTik lab, first perform read-only checks and record the pre-existing simple-queue table. Then test one dedicated lab subscriber:

1. Verify the connector's local router binding and current snapshot freshness.
2. Apply one known Tenvik-owned queue and confirm exact name, target, comment and max-limit on the router.
3. Change the desired rate and verify only that owned queue changes.
4. Introduce a deliberate name/target conflict and prove it is left untouched.
5. Interrupt the connector during reconciliation and prove old queues are not removed.
6. Restore the subscriber and verify only its Tenvik-owned queues are removed.
7. Disconnect the lab host from its LAN and verify the cloud reports stale/offline without claiming enforcement.
8. Reconnect and verify the queued reconciliation recovers safely.

No production subscriber or production router is part of this acceptance.