# Multi-tenancy and the account model

**Read this before changing anything under `lib/auth.ts`, `lib/identity.ts`,
`lib/organisations.ts`, `lib/invitations.ts`, or anything that writes a
membership.**

This is the shape of the platform's account layer, and why it is that shape.
Most of it exists because the previous shape had a hole in it.

---

## The model

```
Identity  ──┬── Membership ──>  Tenant (organisation)
            │                       │
            │                       └── StaffUser (role + status)
            │                             │
            │                             └── Sites, Routers, Subscribers
            │
            └── the credential — ONE password, stored once
```

| Thing | What it is | Where it lives |
|---|---|---|
| **Identity** | The person. Platform-level. Owns the credential. | `identities` |
| **TenantMembership** | The access grant. The ONLY thing that gives access to an organisation. | `tenant_memberships` |
| **StaffUser** | The authorisation record *inside* an organisation: role and status. | `staff_users` |
| **Invitation** | A token granting access to one organisation. | `invitations` |
| **Session** | Who is signed in, and which organisation they are in. Either may be empty. | `sessions` |

The credential is on the **Identity** and nowhere else. `staff_users` has no
password column, and there is no code path that grants access by comparing
an email address.

---

## The five rules

### 1. Email identifies. It never authorises.

The email is how a person signs in and where their mail goes. It is **not** a
key.

The forbidden shape is: *find person by email → give them access*. It does not
exist, and `lib/tenancy.test.ts` fails the build if it comes back.

What sign-in does is:

1. resolve **one** Identity by the address,
2. verify **one** password hash, against that Identity,
3. read the Identity's **memberships**, and land them in one of them.

The email picks the person. The membership decides what they may see.

An invitation is the same idea: the address on the invitation is *where the
link is sent*, and the person who accepts is *whoever is signed in when they
accept*. The two are never compared. Somebody else may accept an invitation
that was sent to you — that is allowed, and it is why the token is treated as
a bearer credential: hashed at rest, single use, expiring, revocable,
rate-limited.

### 2. There are exactly two writers of a membership.

`addToOrganisation()` in `lib/identity.ts` is the only function that writes a
`TenantMembership`. Its callers are:

1. **Creating an organisation** — `lib/organisations.ts`
2. **Accepting an invitation** — `lib/invitations.ts`

There is no third. If you need a fourth, you have found a third way in, and
that is the bug.

`lib/tenancy.test.ts` scans the application for `tenantMembership.create`,
`.upsert` and `.createMany` and fails if anything other than
`lib/identity.ts` appears in the results.

The membership and the staff row are always written **together, in one
transaction**. A membership with no staff row is a membership the console
cannot authorise against; a staff row with no membership is an organisation
the sign-in flow does not know about.

### 3. A session may have no organisation.

`Session.tenantId` is nullable, and `Session.staffUserId` is nullable, and
`Session.identityId` is not.

A **tenant-less session** is a real session. It is what a person who has
signed up and has not joined an organisation has — and that is the state
every new signup is in.

A tenant-less session may:

- list the caller's own organisations (`GET /api/organisations`),
- create an organisation (`POST /api/organisations`),
- accept an invitation (`POST /api/invites/accept`),
- read and change its own account (`/account` and its endpoints).

It may **not** read any tenant-scoped data. The console refuses it exactly as
it refuses a missing session: `getStaffSession()` returns null without a
tenant, `requireStaff()` redirects to `/organisations`, and every console API
calls `apiStaff()`, which requires one.

**Do not add a bypass.** The console's strictness is the point.

### 4. There is no back office.
There is no `/admin`. There is no `/operator`. There is no platform superuser.

This is worth stating as a rule rather than a coincidence, because the shape of
the platform invites the question. The `Identity` table has no admin flag, no
`isSuper` column and no global role — there is nothing to set. The only role
vocabulary is the one that lives *inside* an organisation: `admin`, `manager`,
`technician`, `accountant`, `viewer`. An `admin` is an administrator **of one
organisation**, granted by one membership, and they are nobody at all in
another.

What a person may see comes from their memberships and from nothing else. Not
from the shape of the URL they typed, and not from a role that outranks a
tenant.

Two vestigial URLs were removed to make this literally true:

| Removed | Was | Now |
|---|---|---|
| `/operator/onboarding` | a page that redirected to `/organisations` | nothing — `/organisations` |
| `/api/operator/onboarding` | a second way to create an organisation | nothing — `POST /api/organisations` |

The endpoint was not dangerous. It checked the session and called the same
`createOrganisation()` the surviving endpoint calls. But it was a **second way
in** to the most important write on the platform, sitting behind a URL that
sounded privileged and had no privilege behind it.

`lib/routes.test.ts` now fails the build if any URL segment anywhere in the
application is `admin`, `administrator`, `superuser`, `superadmin`,
`backoffice`, `operator` or `root` — and it asserts that the platform scope it
checks is not empty, so the check cannot pass by looking at nothing.

### 5. One address is one person, and the database says so.

`Identity.email` carries a UNIQUE constraint. In PostgreSQL a unique
constraint on TEXT compares byte for byte, so it is **case sensitive** on its
own:

    'aisha@example.co.ke' <> 'AISHA@EXAMPLE.CO.KE'

and the two can sit in the table together.

Every write path in the application normalises first — `normaliseEmail()` is
`trim().toLowerCase()` — and the sign-in lookup normalises the address it is
given. So on a healthy database this never happens.

That is exactly why it matters. The duplicate is not untidy; it is
**invisible**. The sign-in lookup normalises, and the duplicate row is stored
in a different case, so the lookup never matches it. The person signs in
against the row the application wrote, and the duplicate sits there holding a
second membership, a second set of sessions and a second audit trail — none
of which they can ever reach, and all of which the platform thinks belongs to
somebody else.

So the guarantee is in the database. Migration `0033_identity_email_case_insensitive.sql`
adds a unique index on `lower(email)`. It refuses to merge existing
duplicates and does not pick a winner: which of two identities is the real
person is a decision about data, and deciding it automatically would silently
move memberships and sessions onto a row that may be the wrong one. It names
them and stops.

---

## Revocation

Deleting a staff row and hoping the session dies is not revocation.

So every session resolution re-reads the staff row and the membership and
refuses the session if either has gone (`lib/auth.ts`, `getSession()`). A
revoked member's existing session stops working at the **next request**, not
at the next expiry.

Removing somebody from an organisation deletes the membership and the staff
row **and** revokes their sessions in that organisation. Their sessions in
their *other* organisations are untouched — a person removed from one ISP has
not been signed out of the platform.

Changing a password revokes **every** session for that person, everywhere,
because the credential is global to the person.

---

## The two ways in

```
POST /api/auth/register      creates the PERSON (an identity + a password)
POST /api/organisations      creates an ORGANISATION for the signed-in person
POST /api/invites/accept     accepts a token, and writes a membership
```

Registration does **not** create an organisation. The signup form creates
the person; the person then creates their first organisation at
`/organisations`. That split is deliberate: an organisation can only be
created by one code path, and a person can run as many as they like without
a second credential.

---

## The last administrator

`admin` is the owner role. The platform does not have a separate "owner"
role, because a second role vocabulary would mean a second permission matrix
and the console's matrix would have to be redrawn.

An organisation with no administrator is an organisation nobody can
administer. So the last administrator cannot be:

- demoted,
- removed,
- walked out of,
- deleted along with their account.

The check lives in the API, not in the caller, because a check that lives in
one caller is a check the next caller forgets. Ownership transfer is
`PATCH /api/organisations/[slug]/members/[identityId]` with
`{ "action": "transfer", "toIdentityId": "…" }`.

---

## Archiving is a soft delete

`POST /api/organisations/[slug]/archive` with `{"action": "archive"}` marks
the organisation archived and stops the work. It **does not** delete
anything: the sites, the subscribers, the invoices, the payments and the
ledger all stay exactly where they are.

An ISP's ledger is what it is audited against — by the tax authority, by its
own directors, by the people who need to know what was owed in March.
Destroying it because somebody archived the organisation would be a decision
no platform should make on a person's behalf. Unarchiving is one column.

---

## The row-level security

| Table | Forced? | Scoped by |
|---|---|---|
| `tenant_memberships` | no — app-filtered | `app.tenant_id` on writes; reads are filtered by the application |
| `identities` | no — app-filtered | read before the identity is known (sign-in) |
| `staff_users` | no — app-filtered | read before the tenant is known (sign-in) |
| `sessions` | no — app-filtered | read by token, before the tenant is known |
| `identity_tokens` | **yes** | `app.token_hash` or `app.identity_id` |
| `invitations` | **yes** | `app.invite_token` or `app.tenant_id` |
| everything tenant-scoped | **yes** | `app.tenant_id` |

The context settings are set transaction-locally by the helpers in
`lib/db.ts` — `withTenant()`, `withIdentity()`, `withToken()` and
`withInvite()` — so a setting cannot leak onto a pooled connection.

**Cross-organisation counts are computed by iterating the caller's own
memberships and calling `withTenant()` per organisation.** There is no
platform-wide count and no table read that crosses an organisation boundary.
`lib/organisations.ts` is the only place that does this, and it does it that
way on purpose.

Do not add a `SECURITY DEFINER` function, and do not widen an existing
tenant policy, to make a platform-level page work. The platform-level tables
have policies of their own.

---

## The third-party account layer is gone

Clerk was removed, not disabled. There is no feature flag, no "if Clerk is
configured", and no fallback path.

What replaced it:

| Was | Is now |
|---|---|
| `Identity.clerkUserId` | still there, **nulled by the password claim flow**, never read for authentication or authorisation. It is migration bookkeeping. |
| `linkClerkIdentity()` | deleted |
| `identityForClerk()` | deleted |
| `staffRowsForEmail()` | deleted |
| `verifyPasswordAcrossOrganisations()` | deleted — one credential, one comparison |
| `clerkEnabled()` / `lib/clerk-config.ts` | deleted |
| `@clerk/nextjs` | removed from `package.json` |

The remaining mentions of Clerk are historical: the migration files, the
annotated legacy column, and the comments explaining what was removed and
why. `lib/tenancy.test.ts` fails if any of them come back to life as code.

---

## The legacy cohorts

Migration `0029` moves the data. The script `npm run db:backfill-clerk`
reports on it and issues the claim links for the people who still need one.

| Bucket | Who | What happens |
|---|---|---|
| 1 | An identity that already has a password | The per-organisation hashes are consolidated onto the identity. One credential. |
| 2 | An identity with no password | A claim link is emailed to the address on file. The person sets their first password; the claim flow nulls the legacy id. |
| 3 | A staff row with no identity, or an identity with no membership | The identity is created from the staff row's own address, and the membership that makes the staff row reachable is written. |

The script is idempotent and re-runnable, and it reports the count for each
bucket. It never invents a hash — a generated hash would invalidate the
password the operator already knows.

---

## Where things are

| File | What lives there |
|---|---|
| `lib/identity.ts` | The person. `normaliseEmail`, `credentialForEmail`, `addToOrganisation` (the only membership writer), `removeFromOrganisation`. |
| `lib/organisations.ts` | The organisation. `createOrganisation`, `organisationSummaries`, `membershipForSlug`, `archiveOrganisation`. |
| `lib/invitations.ts` | The token. `createInvitation`, `acceptInvitation`. |
| `lib/auth.ts` | The session. `createSession`, `getSession`, `getStaffSession`, `requireStaff`, `requireIdentity`. |
| `lib/auth/tokens.ts` | The token primitives. One table, one set of rules, four purposes. |
| `lib/auth/password-reset.ts` | The reset and the claim. Same machinery, two purposes. |
| `lib/routes.ts` | The route registry. The sidebar, the middleware and the link check all read it. |
| `lib/audit.ts` | The record. `platformAudit` and `organisationAudit` write the rows, including the ones that happen before an organisation exists. |
| `lib/rate-limit.ts` | The budgets. Creating organisations, creating invitations and accepting them are all capped. |
| `app/organisations/**` | The platform home, the organisation summary, and the members and invitations screens. |
| `app/account/**` | The person's own credential: password, address, sessions, leaving an organisation, deleting the account. |
| `app/invitations/[token]/` | The invitation itself. The only page in the platform area that is public, because it handles the signed-out case itself. |
| `lib/tenancy.test.ts` | The invariants of the model, asserted against the source. |
| `lib/negative-cases.test.ts` | The attacks that must fail. |
| `lib/routes.test.ts` | The registry against the filesystem, in both directions. |
| `lib/app-url.test.ts` | The production defaults — a missing `APP_URL` is an error, not a fallback. |
| `lib/network/routeros.test.ts` | The RouterOS wire format: the length prefix, and the transport. |
| `scripts/backfill-clerk-cohort.ts` | The three legacy cohorts, counted and reported. |
| `scripts/check-deployment-artifact.mjs` | The image ships the product, not the repository. |
| `scripts/verify-rls.mjs` | The row-level security, checked against the live database. |
| `scripts/verify-radius-live.ts` | The RADIUS projection, checked against a real FreeRADIUS database. |
| `docs/splynx-comparison.md` | The comparison with the field, feature by feature. |
| `docs/multi-tenancy.md` | This file. |
