# Platform administrator bootstrap

Platform-level audit records (`audit_logs.tenant_id IS NULL`) are separate from
organisation activity. They are readable only through `withPlatformAdmin()` and
the `/api/platform/audit` endpoint.

## Provision the first platform administrator

There is deliberately no tenant-facing API for granting this role. A database
owner must identify the existing Tenvik identity and insert its UUID into the
allow-list. Do not grant this role to an ISP tenant administrator merely because
they administer their own organisation.

First, resolve the identity UUID using a trusted database session:

```sql
SELECT id, email, full_name
FROM identities
WHERE lower(email) = lower('CONFIRMED_OPERATOR_EMAIL');
```

After independently confirming the identity, grant access:

```sql
INSERT INTO platform_admins (identity_id)
VALUES ('CONFIRMED_IDENTITY_UUID')
ON CONFLICT (identity_id) DO NOTHING;
```

To revoke platform-level access:

```sql
DELETE FROM platform_admins
WHERE identity_id = 'CONFIRMED_IDENTITY_UUID';
```

The `platform_admins` table has RLS enabled but is deliberately not forced: only its trusted owner/runtime principal can perform the allow-list check. The allow-list stores only the identity UUID. It is removed automatically when
the identity is deleted (`ON DELETE CASCADE`). The tenant application role
(`app_user`) has no privileges on this table and is not a member of
`platform_audit_reader`. The trusted runtime database principal checks the
authenticated identity against the allow-list before switching into the
separate `platform_audit_reader` role. That role can read only the approved
audit metadata columns; it cannot read before/after payloads, IP addresses,
user-agent strings or tenant-scoped records.

## Access

An authenticated platform administrator can request `GET /api/platform/audit`.
The endpoint returns the newest 100 null-tenant events and omits raw before/after
payloads, identity relations and contact details. Organisation users receive
HTTP 403. The runtime database principal must be the same trusted principal
that applied this migration: it owns the allow-list table and receives
membership in `platform_audit_reader` and `login_attempt_retention`. It must
also be able to `SET LOCAL ROLE app_user` for normal scoped work. Migrations
must not run as `app_user`, and `app_user` must never be granted membership in
either privileged role.

## Operational requirements

- Use a separate, tightly controlled database-owner session for grants.
- Keep the number of platform administrators minimal.
- Review the allow-list periodically and revoke access immediately when it is
  no longer required.
- Never expose this endpoint through an organisation dashboard or export.
- Audit evidence remains immutable. The only permitted update is clearing actor identifiers and request metadata for the identity being deleted.

## Account deletion and retention

When an identity is deleted:

- Its actor identity and staff identifiers are cleared from historical audit rows.
- Its staff authorisation records are deleted, including legacy orphan rows that no longer point at an identity.
- IP address, user-agent and request correlation metadata are cleared from those rows.
- The event itself, its action, target, role-at-the-time and timestamp remain as audit evidence.
- Email addresses are removed from the audit schema entirely; account-change payloads no longer record the new address.
- Sign-in attempt emails are anonymised. Login-attempt rows are retained for at most 90 days. The scheduled worker enters the separate `login_attempt_retention` role, which can inspect only expiry timestamps and delete only expired rows; `app_user` cannot assume that role.
- Invitations addressed to the deleted identity receive the non-routable `deleted-account@invalid.invalid` tombstone. Pending invitations are revoked; accepted/revoked history remains.

The audit-log update trigger permits only actor-metadata clearing. It rejects changes to the event, target, timestamp, role and before/after evidence. This is a narrow anonymisation exception, not a general audit-log edit permission.

Tenant-scoped audit rows are visible only within their own organisation. Null-tenant platform events are visible only through the platform-admin allow-list. Organisation analytics is not a platform-wide user directory.

For site entities, the migration also removes the entity identifier and before/after snapshot from audit rows whose site no longer exists. The event action and timestamp remain as a minimal historical record; the deleted site's identifying snapshot is not kept in analytics.
