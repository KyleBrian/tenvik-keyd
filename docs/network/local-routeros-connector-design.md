# Local RouterOS Connector — Read-Only Design

**Status:** Security and acceptance contract; management schema, enrollment, heartbeat, polling and result APIs are implemented, while the Windows local execution loop and end-to-end router transport remain incomplete.  
**Current repository baseline:** See [the cloud-managed network architecture and delivery programme](../tenvik-cloud-network-architecture-roadmap.md).  
**Initial physical target:** Windows connector + hosted Tenvik on Vercel + physical hAP lite running RouterOS 6.47.9.

## 1. Objective and non-goals

Allow hosted Tenvik to request a narrowly authorized RouterOS read from a router reachable only on a site's private LAN. The connector initiates all cloud communication over HTTPS and opens RouterOS TCP connections locally.

The first vertical slice supports only:

- `router.system.resource.read` → fixed RouterOS `/system/resource/print`
- `router.system.identity.read` → fixed RouterOS `/system/identity/print`

It does not support arbitrary RouterOS commands, configuration changes, subscriber operations, queue enforcement, session disconnection, or RADIUS CoA/Disconnect.

## 2. Trust boundaries and routing

1. A staff-authenticated Tenvik request identifies a router by its existing NAS device ID. Tenant identity comes from the authenticated server session, never from a browser-supplied tenant ID.
2. The server resolves the NAS row inside `withTenant(tenantId, ...)` and checks an explicit router-to-connector binding.
3. The cloud creates an operation containing only an operation ID, router ID, fixed operation name, validated non-secret input, expiry, and idempotency metadata. It does not accept a host, port, username, password, RouterOS path, or command words from the client.
4. The connector authenticates using its own revocable credential, polls over HTTPS, and receives only operations assigned to that connector.
5. The connector resolves the router ID against a locally provisioned router allowlist. The host and RouterOS credentials come from local protected configuration, never from the job payload. Unknown router IDs fail closed.
6. The connector calls the existing `RouterOsClient` locally using the fixed operation handler, then submits a bounded, schema-validated result.
7. Existing direct RouterOS connectivity remains available for routers not explicitly bound to a connector. If a router is connector-bound and its connector is unavailable, the request fails as unavailable; it must not silently fall back to a direct cloud connection.

### Credential handling

- RouterOS credentials are never included in operation payloads or results.
- Connector credentials are stored server-side as hashes, shown once, revocable and rotatable.
- The Windows connector's local router credential store must be protected using Windows DPAPI (or an equivalent OS-backed secret store on other supported platforms); plaintext credentials must not be written to logs or ordinary config files.
- Local provisioning must bind a router ID to a local host/port/username/password record. The connector must reject arbitrary host overrides from cloud jobs.
- The exact first-run provisioning UX and DPAPI implementation must be finalized before the Windows package is declared production-ready. The lab prototype may use a clearly documented local-only provisioning command, but must not put credentials in a Git-tracked file.

## 3. Identity, enrollment and revocation

Create a management connector identity separate from `SiteCollector`.

Proposed `NetworkConnector` fields:

- UUID primary key and tenant ID
- name and optional site ID
- unique SHA-256 token hash and non-secret display prefix
- status: pending / online / offline / revoked
- token expiry, last-seen timestamp, last version, last error, revoked timestamp
- created/updated timestamps

Token authentication must use the existing `withToken()` transaction context and the `app.token_hash` setting. The management connector table must have FORCE RLS with a narrowly scoped policy that permits either the presented token hash during pre-tenant authentication or the matching tenant after authentication. Do NOT copy the discovery collector's NO FORCE exception: that exception leaves the table owner outside policy enforcement. Add an explicit `app.token_hash` context assertion to the RLS verifier for this table.

Enrollment returns a high-entropy token once. Store only its hash. Support explicit revocation and rotation; a revoked or expired token cannot heartbeat, poll, lease or submit results. Do not reuse a discovery collector token or silently upgrade its permissions.

## 4. Router binding

Add an explicit tenant-owned binding between a NAS device and one management connector for the initial release. Enforce that the connector and NAS device share the same tenant. A single active connector per router is the initial policy; failover/multiple connectors are deferred until their ownership and fencing semantics are designed.

The connector's local allowlist must independently contain the same NAS device ID. The cloud does not supply the router address in a job.

## 5. Operation queue and lease protocol

Use a dedicated management-operation table, not `discovery_jobs` and not the general worker queue.

Proposed fields:

- UUID operation ID, tenant ID, connector ID, NAS device ID
- fixed operation name and JSON input (validated against the operation schema)
- status: pending / leased / succeeded / failed / cancelled
- idempotency key, attempt count, maximum attempts, available-at time
- lease token hash, lease expiry and monotonically increasing fencing generation
- bounded result JSON, non-secret error code, created/started/completed timestamps

### Claim

Claim work atomically in a short database transaction using `FOR UPDATE SKIP LOCKED` (or a proven equivalent), changing pending/expired-lease work to leased and incrementing the fencing generation. Never implement claim as find-then-update. The claim must bind the operation to the authenticated connector and tenant.

A lease token is random, returned only to the owning connector and stored hashed. A result is accepted only when operation ID, connector ID, tenant ID, lease token hash and current fencing generation all match and the lease has not expired. Stale, duplicate, replayed or cross-connector results are rejected. Lease expiry permits safe retry; only read-only operations are enabled initially.

Use bounded operation lifetime, maximum attempts, retry backoff, payload/result size limits and explicit cancellation. A connector heartbeat must not extend an operation lease without presenting the lease identity.

### Polling

Use outbound HTTPS polling with bounded request timeouts and backoff. Start with ordinary short polling; do not depend on persistent inbound WebSockets or an unverified Vercel long-lived connection. Polling and heartbeat endpoints are dynamic and rate-limited.

## 6. Typed operation boundary

The connector protocol must not expose `RouterOsClient.command(words)`.

The cloud operation name maps to a local, closed handler registry. Each handler has a strict input schema, fixed RouterOS path, output schema and read-only classification. Unknown operation names, unexpected fields, excessive payloads, or invalid router bindings fail closed.

Initial registry:

| Operation | Fixed RouterOS request | Output |
|---|---|---|
| `router.system.resource.read` | `/system/resource/print` | version, board name (if present), uptime, CPU load, memory and disk values |
| `router.system.identity.read` | `/system/identity/print` | identity name |

Do not return full unfiltered RouterOS replies. Normalize to explicit fields and cap string lengths. Treat missing RouterOS attributes as null, not fabricated values.

## 7. Audit and observability

Every operation records operation ID, tenant ID, connector ID, NAS device ID, operation name, requester/system actor, timestamps, attempt/fencing generation and outcome. Never log bearer tokens, lease tokens, RouterOS passwords, RADIUS secrets or raw credential configuration. Avoid logging raw RouterOS replies if they could contain secrets.

Distinguish at least: connector offline, revoked/expired, router unreachable, RouterOS authentication failure, unsupported operation, lease lost, timeout and malformed result. These are not interchangeable health states.

## 8. RLS and migration requirements

- Both new tables carry `tenant_id` and tenant foreign keys.
- Enable and FORCE RLS with the standard tenant policy for tenant-scoped reads/writes.
- Connector token lookup happens before tenant context, but the new connector table remains FORCE RLS. Use `withToken()` and a policy that exposes only the row whose token hash is in `app.token_hash`; after authentication, tenant-scoped access uses `app.tenant_id`. Add the table to the RLS verifier's token-context checks. Do not copy the `site_collectors` NO FORCE exception.
- Add tables to the RLS verification expectations and relevant backup/restore handling.
- Grant only the required application-role privileges.
- Add unique constraints and indexes for token hash, tenant/status, connector/status/available time, lease expiry and router binding.
- Validate migration drift and live RLS before any production migration.

## 9. Direct transport compatibility

Introduce a server-side RouterOS transport resolver only after the read-only connector path is proven. It chooses:

- direct transport for routers not connector-bound; or
- connector operation transport for routers explicitly bound to a connector.

The selection is server-side and tenant-scoped. There is no client-controlled transport flag. A connector-bound router never falls back to direct access on failure. Migrate read-only call sites first, then separately review every write-capable call site and worker.

The RFC 5176 UDP CoA/Disconnect path remains separate. It needs its own reachability design and must not be represented as covered by RouterOS TCP transport.

## 10. Acceptance tests

### Automated
- Valid connector can heartbeat, poll and submit a result.
- Invalid, expired and revoked tokens fail closed.
- Connector A cannot poll or complete connector B's operation.
- Tenant A cannot bind or address tenant B's NAS device.
- Two concurrent polls cannot lease the same operation.
- Expired lease can be reclaimed with a higher fencing generation.
- Old lease token/generation cannot submit after reclaim.
- Duplicate result submission is idempotently rejected or returns the already-recorded terminal result without changing it.
- Unknown operation, host override, command words, invalid fields and oversized result are rejected.
- Connector offline and timeout do not trigger direct transport fallback.
- Existing direct-router transport tests remain unchanged and pass.

### Physical lab
- Bind the lab NAS device to the Windows connector.
- Hosted Tenvik requests both fixed reads.
- Connector reaches `192.168.50.1:8728` over Ethernet and returns the real hAP lite identity/resource fields over HTTPS.
- Confirm no inbound listener, port-forward, or public RouterOS API exposure was added.
- Revoke the connector and prove subsequent polls/results are rejected.
- Disconnect Wi-Fi, restart the connector and restore connectivity to prove offline/reconnect behavior.
- Confirm the router configuration is unchanged by the read-only acceptance test.

## 11. Delivery order

1. Complete this protocol and data-model review.
2. Add persistence, migration, RLS verification and unit tests.
3. Add connector enrollment/revocation and atomic operation leasing.
4. Add the two fixed read-only operation handlers and bounded result reporting.
5. Build the Windows local runner and protected local credential provisioning.
6. Prove hosted-to-physical-router reads.
7. Only after acceptance, introduce the transport resolver and migrate read-only production call sites.
8. Review write operations individually; do not enable them by default.
