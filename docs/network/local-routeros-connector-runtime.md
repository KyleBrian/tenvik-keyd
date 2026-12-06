# Private RouterOS Connector — Runtime API Contract

**Protocol:** 1  
**Status:** Windows heartbeat, read-only polling, fenced result submission and the two fixed local RouterOS read handlers are implemented. Physical MikroTik acceptance and API-SSL support remain outstanding.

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

The protocol-v1 read-only operation allowlist is:

- `router.system.resource.read`
- `router.system.identity.read`
- `router.pppoe.active.read`
- `router.hotspot.active.read`

The cloud poll endpoint now queues all four fixed read operations. The Windows runtime executes the active-session handlers locally and returns bounded snapshots. Usage-ingest integration remains a separate dependent change. Each session snapshot is capped at 100 rows. If a router exceeds that bound, the connector returns `response_limit_exceeded` and never submits a partial session list.

The input must be the empty JSON object. Hostnames, IP addresses, RouterOS credentials, RouterOS command paths and arbitrary command words are never returned to the connector.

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
- Executes only `/system/resource/print` and `/system/identity/print` through a dedicated client that exposes no arbitrary command method.
- Normalizes the resource response to the protocol's fixed attribute allowlist and bounded string lengths.
- Submits the lease token and fencing generation with the result; the cloud validates the active lease and strips the token before persistence.
- Uses bounded HTTP and RouterOS timeouts. Revoked credentials stop the polling service; temporary cloud failures back off.

### Local router provisioning

Run the packaged worker executable as an elevated administrator with `--provision-router`. It interactively requests the NAS device UUID, private LAN address or `.local` hostname, RouterOS API port, username and hidden password. The operator must type `TRUSTED-LAN` to approve plaintext RouterOS API transport for that private network. The complete router allowlist is stored as one DPAPI LocalMachine-protected envelope under the protected ProgramData directory.

The runtime rejects public IP targets and port 8729. API-SSL and certificate validation are not implemented in this first vertical slice. Do not use plaintext API across untrusted networks or expose it publicly. Provisioning or changing a local router mapping requires an explicit administrator action and service restart.

## Usage snapshot reconciliation

For routers with a management connector, the recurring `ingest_usage` worker queues one PPPoE and one hotspot active-session read every 15-minute bucket. It reconciles a pair only after both operations succeed and validates the lease-stripped stored results before converting them into the same normalized session/counter-sample pipeline used by direct RouterOS collection.

Each access type retains its own connector completion timestamp. The router's usage-poll watermark advances only after the complete pair has been stored. Reprocessing an already applied pair is idempotent; a partial or failed pair never closes sessions or replaces the last complete snapshot. Offline/stale connectors set an explicit usage-poll error, which causes local fair-use enforcement to pause rather than treating missing data as zero.

Connector-bound routers are excluded from cloud-side direct RouterOS sync sockets. Their reachability is reported as unknown until a recent remote session snapshot proves the local RouterOS API is reachable.

## Fair-use write boundary

Connector-managed local-auth fair-use enforcement uses the typed `router.queue.simple.reconcile` operation. The worker sends the complete desired queue set for one tenant/subscriber/router, then waits for the connector's bounded RouterOS read-back before marking enforcement applied. The connector updates only queues carrying the exact tenant/subscriber ownership comment, verifies every desired queue, and removes obsolete owned queues only after the full desired set is confirmed. An empty desired set restores only that subscriber's Tenvik-owned queues. A separate tenant-scoped orphan-cleanup operation removes queues only when their decoded owner is absent from the cloud-supplied active subscriber set, then verifies that no orphan markers remain.

The cloud never falls back to a direct RouterOS socket for a connector-bound router. Offline or stale connectors, stale usage, mixed connector/direct sessions, conflicts, expired leases and read-back mismatches remain degraded; an enqueued operation is not a successful throttle. Queue reconciliation requires Windows connector v1.2.0 or later. Unbound routers retain the existing direct RouterOS path.

## Current safety boundary

The cloud endpoints enqueue, lease and validate typed operations; the Windows service performs fixed read operations and the narrowly scoped, ownership-checked simple-queue reconciliation locally. Neither side supports arbitrary RouterOS commands. This milestone does not create subscribers, alter firewall rules, disconnect sessions, or invoke RADIUS CoA. The Windows runner still requires physical lab acceptance against the target RouterOS versions, and its initial transport supports explicitly approved plaintext API only on trusted private LANs.
