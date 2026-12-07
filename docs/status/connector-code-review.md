# Review — connector-mediated access-account writes (PR #218 work)

Scope: `router.access-account.reconcile` across the cloud contract, the poll
endpoint, the provisioning paths, and the Windows connector.

## Fixed during review

**A suspension could be blocked by a missing password.**
The poll endpoint hydrated the subscriber password and failed the lease when it
was unavailable, for every state except `absent`. That meant a `disabled`
(suspend) operation — which never needs the secret — would fail on an account
whose stored credential could not be read, exactly when the operator needs the
switch-off to work. Hydration and its failure path now apply to `present` only.

**Hotspot `shared-users` read-back was stricter than RouterOS.**
RouterOS omits properties left at their default, so a profile at one shared user
returned no `shared-users` property and the read-back failed. A missing value is
now treated as 1; a present but unparseable value is still a failure.

## Accepted risks, with reasons

**The provisioning path waits up to 8 seconds for the connector.**
`reconcileAccessAccountThroughConnector` polls the operation row every 400 ms up
to 8 s. The connector polls at least every few seconds, so most writes confirm
inside the window. When it does not, the outcome is `pending` and the
provisioning record is marked failed with a sentence saying the write was queued
and unconfirmed. This is deliberately not reported as success, but it does mean
a slow connector produces a "failed" provisioning row for a write that later
lands. The fix, when it is worth doing, is a follow-up job that re-checks queued
operations rather than a longer wait in a request.

**Each reconcile costs several RouterOS logins.**
The client opens one TCP connection and logs in per API sentence. A full
reconcile is two profile reads, one profile write, two account reads and one
account write. That is correct but chatty; a session-scoped client would cut it
to one login, and should be done before this is used at scale.

**Read-back compares RouterOS's own formatting.**
Rate limits are compared as the exact string RouterOS echoes. Timeouts are
parsed from `w/d/h/m/s`. If a RouterOS version normalises a rate differently,
the result is a read-back failure, never a silent mismatch. That is the intended
trade: a false negative is visible, a false positive is not.

## Open items

1. `RouterOsReadOperationSchema` is an alias of the full operation enum and now
   includes a write operation. Naming debt, no behaviour change.
2. No retry/reconciliation job for operations left `pending`; today a later
   provisioning run is what picks them up.
3. The connector worker re-validates only identifiers and shape; deep field
   validation lives in `RouterOsReadClient`. Acceptable, but it means the worker
   alone is not a validation boundary.
4. No end-to-end test: CI compiles the solution and runs the unit tests, but
   nothing exercises cloud → connector → RouterOS.
5. Physical MikroTik acceptance is still outstanding (see
   `connector-access-account-write-contract.md`).
