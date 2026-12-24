# Connector-mediated local access accounts

Status: future write-operation contract only. It is not enabled in the current
read-only connector rollout. Issue #160 requires physical read-only MikroTik
acceptance before subscriber writes are enabled.

## Why this exists

A subscriber whose policy resolves to `router_local` needs an account in the
router's own tables — `/ppp secret` for PPPoE and `/ip hotspot user` for
HotSpot. Before this operation, that write went through the cloud-side
RouterOS client, which a Vercel worker cannot use against a router on a private
LAN. A connector-bound router therefore could not be provisioned at all.

This is the proposed later write milestone that may close that gap after the
read-only acceptance gate. It follows the same shape as
[the fair-use queue contract](./connector-fair-use-write-contract.md): one
typed operation, strict input, connector-side ownership checks, and a result
that is only accepted after RouterOS read-back.

## Typed operation

`router.access-account.reconcile`

Persisted input (stored on `network_connector_operations.input`):

```jsonc
{
  "tenantId": "uuid",
  "subscriptionId": "uuid",
  "accessType": "pppoe" | "hotspot",
  "profile": {                    // omitted only for a pure removal
    "name": "gold-10m",
    "rateLimit": "10M/10M",
    "sessionTimeoutSeconds": 3600,
    "sharedUsers": 1
  },
  "account": {
    "username": "subscriber-1",
    "state": "present" | "disabled" | "absent"
  }
}
```

No host, port, RouterOS credential, command path or arbitrary command word is
accepted. Unknown fields are rejected.

States:

- `present` — the account exists, is enabled, and points at the profile.
- `disabled` — the account exists and is switched off. Missing is not an
  error; there is nothing to switch off.
- `absent` — no Tenvik-owned account with this username remains.

## The password is never persisted

`password` is not part of the persisted input. The poll endpoint reads the
subscription row, decrypts the stored `radius_password` credential in memory,
adds it to the envelope for `present`, and sends it over the authenticated
HTTPS connector channel. If the credential is missing or unreadable the lease
is failed with `subscriber_password_unavailable` rather than sending a blank
secret.

The poll endpoint also refuses a lease whose persisted input contains a
`password` key (`invalid_operation_input`), so a writer that mistakenly stores
a secret cannot get it delivered.

## Ownership

The connector changes or removes only an account whose comment is exactly:

```
tenvik:sub:{tenantId}:{subscriptionId}
```

An existing account with the same username and a different comment is a
conflict (`access_account_conflict`); it is never overwritten or deleted. Plan
profiles are shared by every subscriber on the plan and are reconciled by name,
matching the direct path's behaviour.

## Connector execution

1. Validate identifiers, username, access type, state, password bounds and the
   profile fields.
2. Reconcile the plan profile: `/ppp profile` for PPPoE, `/ip hotspot user
   profile` for HotSpot, then read it back and compare rate limit, timeout and
   shared users.
3. Read the account table and check the ownership marker.
4. Add, update, disable or remove the account.
5. Read the account back and require the username, ownership comment, profile
   (when one was supplied) and disabled flag to match.
6. Return the profile and account read-back.

Duration read-back accepts RouterOS's `w/d/h/m/s` combinations and bare
seconds. A value the connector cannot parse is a read-back failure, not a
pass.

## Cloud orchestration

The future implementation may resolve the router's connector binding and:

- returns `unmanaged` when the router has no connector, so the caller keeps the
  direct path for routers the platform can reach itself;
- fails, without falling back to a direct socket, when the connector is
  revoked, offline, stale (no heartbeat for 120 seconds), expired, or older
  than `1.3.0`;
- queues one operation per tenant/subscription/router/desired-state
  fingerprint with a retry bucket, then waits briefly (8 seconds) for the
  read-back;
- reports `applied` only when the stored result matches the complete desired
  state exactly, `pending` while the operation is still queued, and `failed`
  with a safe diagnostic otherwise.

These paths are deliberately not wired in the current release. Connector-bound
subscriber provisioning, suspension, re-enable/reprovision, account deletion and
local cleanup remain blocked until read-only acceptance and a separate write review.

## Automated coverage

- `lib/network/connector/protocol.test.ts` — persisted input, unknown fields,
  malformed identifiers/rates/states, password requirement, ownership marker,
  persisted result evidence and kind matching.
- `connector/windows/tests/.../ConnectorWorkerTests.cs` — the worker executes
  only the typed payload, passes the hydrated password through, and reports the
  operation name.

## Lab acceptance (not performed here)

On the existing MikroTik lab, with a dedicated test subscriber:

1. Provision a PPPoE account and confirm `/ppp secret` name, profile, comment
   and enabled state.
2. Change the plan rate and confirm the profile and account follow.
3. Suspend the subscription and confirm the account is `disabled`.
4. Reactivate and confirm it is enabled with the same password.
5. Delete the account and confirm only the Tenvik-owned row is removed.
6. Create a conflicting account with a foreign comment and confirm it is left
   untouched.
7. Disconnect the connector and confirm provisioning reports failure without
   any direct cloud-side connection to the router.
8. Confirm nothing in the operation table, connector log or result payload
   contains the subscriber password.
