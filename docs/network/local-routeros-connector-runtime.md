# Private RouterOS Connector — Runtime API Contract

**Protocol:** 1  
**Status:** Heartbeat and read-only polling endpoints implemented; result submission and local runner are not yet enabled.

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

Only these operations are eligible:

- `router.system.resource.read`
- `router.system.identity.read`

The input must be the empty JSON object. Hostnames, IP addresses, RouterOS credentials, RouterOS command paths and arbitrary command words are never returned to the connector.

An idle poll returns `operation: null` and a five-second recommended poll interval. A claimed operation returns the strict protocol-v1 envelope and a one-second recommended interval.

## Lease behavior

- Expired leases are returned to pending only while attempts remain and the operation itself has not expired.
- Exhausted or expired operations are marked failed.
- Every new claim increments `fencingGeneration`; a later result endpoint must verify operation, connector, lease ID, lease-token hash, generation and lease expiry before accepting a result.
- This increment does not yet include result submission, so no connector should execute or acknowledge work based solely on this endpoint until the result path and local runner are delivered.

## Current safety boundary

These endpoints do not execute RouterOS commands. They do not configure the router, create subscribers, alter queues, disconnect sessions, or invoke RADIUS CoA. No Windows service/package or local credential store is included in this increment.
