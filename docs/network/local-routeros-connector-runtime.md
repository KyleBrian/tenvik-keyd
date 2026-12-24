# Private RouterOS Connector — Runtime API Contract

**Protocol:** 1  
**Status:** Windows heartbeat, fenced operation polling, and the typed system identity/resource read-only vertical slice are implemented in code. Configuration writes and active-session reads remain disabled until physical MikroTik read-only acceptance is completed. API-SSL support remains outstanding.

## Authentication

The connector sends its management credential only in the HTTPS request header:

`Authorization: Bearer tnv_conn_<43-character-base64url-secret>`

The cloud hashes the full token with SHA-256, looks up the matching connector under the `app.token_hash` RLS context, verifies expiry and revocation, and then installs the connector's tenant context in the same database transaction. Discovery collector credentials are not accepted.

A missing, malformed, expired or revoked credential receives the same `401 unauthorised` response. Never put the bearer token in a URL, request body, log, or support bundle.

## Heartbeat

`POST /api/network/connectors/heartbeat`

Optional JSON body:

```json
{ "version": "1.0.0" }
```

The endpoint marks the connector online, records `lastSeenAt`, clears its previous error, and records the supplied version. It returns connector ID, online status, server time and the recommended polling interval. It does not extend an operation lease.

## Poll

`POST /api/network/connectors/poll`

No request body is required. The endpoint refreshes connector presence and atomically claims at most one operation assigned to that connector and one of its explicitly bound routers.

The claim uses `FOR UPDATE SKIP LOCKED`, increments the fencing generation, creates a short lease (maximum 30 seconds), and stores only the SHA-256 hash of the lease token. The raw lease token is returned once in the operation envelope.

The protocol-v1 fixed operation allowlist is:

- `router.system.resource.read`
- `router.system.identity.read`


- `router.queue.simple.reconcile`
- `router.queue.simple.cleanup-orphans`
- `router.access-account.reconcile`




The cloud poll endpoint queues only fixed system identity and system resource reads. Active-session snapshots and all configuration/subscriber writes are rejected by the cloud allowlist and by a second read-only guard in the Windows worker. The connector never receives RouterOS credentials or arbitrary RouterOS commands in a job.

System identity and resource read operations require an empty JSON object. No operation contains a host, port, RouterOS credential, command path or arbitrary command word.

The read-only poll path does not decrypt or hydrate subscriber passwords or RADIUS shared secrets. No router credential is sent in the operation envelope.

An idle poll returns `operation: null` and a five-second recommended poll interval. A claimed operation returns the strict protocol-v1 envelope and a one-second recommended interval.

## Lease behavior

- Expired leases are returned to pending only while attempts remain and the operation itself has not expired.
- Exhausted or expired operations are marked failed.
- Every new claim increments `fencingGeneration`; the result endpoint verifies operation, connector, lease ID, lease-token hash, generation and lease expiry before accepting a result.
- A result is accepted only once while the matching lease is still active. The operation ID, connector ID, tenant, operation type, lease ID, lease-token hash, fencing generation, operation expiry and connector revocation state must all match.
- The server strips the lease token before storing the result. Duplicate submissions and stale generations receive a conflict response.
- Result payloads are limited to 128 KiB to accommodate bounded active-session snapshots. RouterOS resource fields are allowlisted and bounded; arbitrary attributes and secret-like fields are rejected.

## Result submission

`POST /api/network/connectors/operations/{operationId}/result`

The connector sends the strict protocol-v1 result envelope with the same lease token, lease ID and fencing generation it received from polling. The response body is size-limited and validated against the closed result schema. Successful results mark the operation `succeeded`; typed connector failures mark it `failed`. The raw lease token is removed before persistence. A repeated, expired, revoked or superseded lease is rejected with `409`.

## Windows local runtime

The Windows service now:

- Sends authenticated HTTPS heartbeats and polls the existing operation queue.
- Validates protocol version, operation identity, lease identity, fencing generation and the short operation expiry before execution.
- Resolves the NAS device ID only against a locally provisioned router allowlist. Cloud jobs never carry a host, port or RouterOS credential.
- Executes only fixed system-resource and system-identity reads through a dedicated client that exposes no arbitrary command method.
- Subscriber account reconciliation is implemented in the worker but is disabled by the read-only rollout gate.
- RADIUS wiring is disabled by the read-only rollout gate.
- HotSpot portal installation is disabled by the read-only rollout gate.
- HotSpot server setup is disabled by the read-only rollout gate.
- Executes the typed `router.queue.simple.reconcile` and `router.queue.simple.cleanup-orphans` operations. Reconciliation accepts a complete tenant/subscriber desired state, changes only queues with the exact ownership comment, verifies every desired queue by read-back, and removes obsolete owned queues only after the desired set is confirmed. Orphan cleanup receives a bounded set of compact SHA-256 hashes for active subscriber owners, removes only tenant-owned queues whose decoded owner hash is absent, then verifies the remaining orphan count. The cloud does not send the full subscriber list to the local agent.
- Normalizes every result to the protocol's fixed schemas and bounded row, field and response sizes.
- Submits the lease token and fencing generation with the result; the cloud validates the active lease and strips the token before persistence.
- Uses bounded HTTP and RouterOS timeouts. Revoked credentials stop the polling service; temporary cloud failures back off.

### Local router provisioning

Open the Tenvik desktop app and use **Open setup assistant** in the local site-service panel. The assistant exchanges a short-lived, site-scoped setup code, then asks the operator to validate and save each router&apos;s private LAN address and credentials locally. The complete router allowlist is stored as one DPAPI LocalMachine-protected envelope under the protected ProgramData directory. Packaged command-line provisioning is support-only, not the normal onboarding path.

The runtime rejects public IP targets and port 8729. API-SSL and certificate validation are not implemented in this first vertical slice. Do not use plaintext API across untrusted networks or expose it publicly. Provisioning or changing a local router mapping requires an explicit administrator action and service restart.

The read-only system identity/resource operations require connector version `1.5.0` or later. The cloud and Windows worker both enforce this read-only allowlist. No write operation is enabled until physical lab acceptance is complete.

## Current safety boundary

The cloud endpoints enqueue, lease and validate only typed system identity/resource reads; the Windows service performs those reads locally. Configuration writes, subscriber changes, queue enforcement, RADIUS/HotSpot changes and session termination are deliberately unavailable until the real-router read-only acceptance test passes. Neither side supports arbitrary RouterOS commands. The Windows runner still requires physical lab acceptance against the target RouterOS versions, and its initial transport supports explicitly approved plaintext API only on trusted private LANs.
