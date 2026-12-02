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

The allow-list stores only the identity UUID. It is removed automatically when
the identity is deleted (`ON DELETE CASCADE`). The application role has SELECT
access to its own allow-list row only; it cannot grant or revoke platform
administrator status.

## Access

An authenticated platform administrator can request `GET /api/platform/audit`.
The endpoint returns the newest 100 null-tenant events and omits raw before/after
payloads and contact details. Organisation users receive HTTP 403.

## Operational requirements

- Use a separate, tightly controlled database-owner session for grants.
- Keep the number of platform administrators minimal.
- Review the allow-list periodically and revoke access immediately when it is
  no longer required.
- Never expose this endpoint through an organisation dashboard or export.
- The audit table remains append-only for organisation-scoped business events.
