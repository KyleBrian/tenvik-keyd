# Private RouterOS Connector — Runtime API Contract

**Protocol:** 1  
**Status:** Windows heartbeat, fenced operation polling, typed reads, access-account and fair-use writes, RADIUS wiring, hotspot portal installation, and typed HotSpot server setup are implemented in code. Physical MikroTik acceptance and API-SSL support remain outstanding.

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
- `router.pppoe.active.read`
- `router.hotspot.active.read`
- `router.queue.simple.reconcile`
- `router.queue.simple.cleanup-orphans`
- `router.access-account.reconcile`
- `router.radius.wire`
- `router.hotspot.portal.wire`
- `router.hotspot.server.setup`

The cloud poll endpoint queues fixed system identity/resource reads, active PPPoE/hotspot snapshots, typed fair-use queue operations, access-account reconciliation, RADIUS wiring, hotspot portal installation, and HotSpot server setup. Session snapshots are validated and ingested only as complete pairs; missing or stale data pauses new fair-use decisions. Queue writes require exact Tenvik ownership, full desired-state read-back and verified cleanup. Each session snapshot is capped at 100 rows. If a router exceeds that bound, the connector returns `response_limit_exceeded` and never submits a partial session list.

System and active-session read operations require an empty JSON object. Queue reconciliation accepts only a strict tenant ID, subscriber username and at most ten desired queue records; orphan cleanup accepts only a tenant ID and unique compact hashes of active subscriber owners. Access-account reconciliation accepts a tenant and subscription ID, access type, an optional plan profile and one desired account state. No operation contains a host, port, RouterOS credential, command path or arbitrary command word.

Subscriber passwords and RADIUS shared secrets are not part of persisted operations. The poll endpoint reads the subscription or NAS row, decrypts the credential in memory and adds it to the authenticated HTTPS envelope only for the operation that needs it; a lease whose stored input already contains either secret is failed rather than executed.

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
- Executes fixed system-resource, system-identity, active PPPoE and active hotspot reads through a dedicated client that exposes no arbitrary command method.
- Executes the typed `router.access-account.reconcile` operation: it reconciles the plan profile, then adds, updates, disables or removes one subscriber account whose comment carries the exact `tenvik:sub:{tenantId}:{subscriptionId}` ownership marker. A same-name account with any other comment is a conflict and is never modified. Every write is followed by a read-back of the profile and account; a mismatch is reported as a failure. See [the access-account contract](./connector-access-account-write-contract.md).
- Executes the typed `router.radius.wire` operation, hydrates the shared secret from the encrypted NAS record only at lease time, and reads back the RADIUS client, selected PPP/HotSpot authentication and accounting settings, and CoA listener before reporting success.
- Executes the typed `router.hotspot.portal.wire` operation, installs the local login redirect page, updates active HotSpot profiles and walled-garden entries, then reads all three back before reporting success.
- Executes the typed `router.hotspot.server.setup` operation locally: validates the selected bridge and IPv4 /24 range, creates only missing gateway address, pool, DHCP network/server, HotSpot server profile and server, refuses conflicting existing settings rather than overwriting them, and verifies the final enabled server by read-back.
- Executes the typed `router.queue.simple.reconcile` and `router.queue.simple.cleanup-orphans` operations. Reconciliation accepts a complete tenant/subscriber desired state, changes only queues with the exact ownership comment, verifies every desired queue by read-back, and removes obsolete owned queues only after the desired set is confirmed. Orphan cleanup receives a bounded set of compact SHA-256 hashes for active subscriber owners, removes only tenant-owned queues whose decoded owner hash is absent, then verifies the remaining orphan count. The cloud does not send the full subscriber list to the local agent.
- Normalizes every result to the protocol's fixed schemas and bounded row, field and response sizes.
- Submits the lease token and fencing generation with the result; the cloud validates the active lease and strips the token before persistence.
- Uses bounded HTTP and RouterOS timeouts. Revoked credentials stop the polling service; temporary cloud failures back off.

### Local router provisioning

Run the packaged worker executable as an elevated administrator with `--provision-router`. It interactively requests the NAS device UUID, private LAN address or `.local` hostname, RouterOS API port, username and hidden password. The operator must type `TRUSTED-LAN` to approve plaintext RouterOS API transport for that private network. The complete router allowlist is stored as one DPAPI LocalMachine-protected envelope under the protected ProgramData directory.

The runtime rejects public IP targets and port 8729. API-SSL and certificate validation are not implemented in this first vertical slice. Do not use plaintext API across untrusted networks or expose it publicly. Provisioning or changing a local router mapping requires an explicit administrator action and service restart.

HotSpot server setup and wiring operations require connector version `1.5.0` or later. The active-session read operations require connector version `1.1.0` or later. Fair-use queue reconciliation requires connector version `1.2.0` or later. Local access-account reconciliation requires connector version `1.3.0` or later. The cloud checks the reported version before queuing these writes, so older runtimes are never sent unsupported operations.

## Current safety boundary

The cloud endpoints enqueue, lease and validate typed operations; the Windows service performs the fixed reads, ownership-checked simple-queue and access-account reconciliation, RADIUS wiring, and hotspot portal installation locally. Neither side supports arbitrary RouterOS commands. This release does not alter firewall rules, disconnect sessions, or invoke RADIUS CoA. The Windows runner still requires physical lab acceptance against the target RouterOS versions, and its initial transport supports explicitly approved plaintext API only on trusted private LANs.
