# Package System — Architecture and Implementation Plan

**Status:** implementation in progress  
**Branch:** `feat/package-system-simplification`  
**Decisions:** recurring + prepaid; automatic RADIUS mapping; ISP-owned fair-use enforcement.

## 1. Product contract

A package is the ISP's reusable service offer. It is not a subscriber, subscription, voucher, login credential, RADIUS group, or router profile.

One package may be offered through both commercial paths:
- **Recurring:** a subscriber receives a monthly billed service relationship with renewal and invoice lifecycle.
- **Prepaid:** an operator sells a voucher/batch or a one-off access purchase with activation and expiry semantics. Prepaid pricing can differ from the monthly recurring price; legacy offers without an override continue using the original price.

Commercial availability is independent from access technology:
- **PPPoE** and **HotSpot** are access methods.
- **HotSpot portal visibility** is a publication/channel setting, not a synonym for prepaid.
- A package may support either or both access methods, independently of whether it is recurring, prepaid, or both.

## 2. Ownership boundaries

| Concern | Owner | Package stores |
|---|---|---|
| Name, description, recurring price, prepaid price | Package | Yes; prepaid price falls back to recurring price for legacy offers |
| Download/upload contract | Package | Yes |
| Fair-use allowance | Package | Yes; zero means unlimited |
| Recurring/prepaid availability | Package | Yes |
| Supported access methods | Package | Yes |
| Portal publication | Package | Existing portal flag |
| Billing period and renewal | Subscription lifecycle | Subscription snapshot/period |
| Voucher redemption and expiry | Voucher lifecycle | Voucher and batch |
| Enforcement action and throttle policy | ISP tenant settings | No per-package policy override |
| RADIUS identity | Tenvik provisioning | Generated and persisted |
| Router profile write | Network deployment action | Never a manual form field |

## 3. RADIUS identity contract

- The database plan UUID is the immutable internal identity.
- `radiusGroup` is a generated, persisted network-facing identifier.
- Generate it once when a plan is created.
- A display-name or description edit must not silently rename the RADIUS group or router profile.
- Normal package create/edit forms never accept a RADIUS group or vendor attribute.
- Saving a package and applying its profile to routers remain separate operations. A failed router write must be visible and must not be reported as a successful deployment.
- Existing groups and profile names are preserved during migration.

## 4. Fair-use contract

- The package owns its allowance (`dataCapBytes`); zero means unlimited.
- The ISP owns whether fair-use enforcement is enabled, which access methods it applies to, the action after the cap, and the throttle policy.
- Usage is measured over the subscription's billing period.
- Usage resets only when that subscription period advances at renewal.
- A stale or incomplete accounting measurement must not be interpreted as zero usage. Existing reconciliation and safe-enforcement pause behaviour is preserved.
- A fair-use throttle is a speed reduction, not a hard disconnect. The separate HotSpot hard data limit remains a distinct advanced prepaid control.

## 5. Operator experience

The package form should ask only for:
1. Identity: name and description.
2. Sales channels: recurring, prepaid, or both.
3. Pricing: monthly recurring price when recurring is enabled; prepaid price when prepaid-only; and an optional prepaid override when both paths are enabled (blank inherits the recurring price). Prepaid HotSpot service validity is separate from voucher redeem-by expiry.
4. Service: supported access methods, download/upload speeds, allowance, simultaneous devices.
5. Portal publication: whether this offer is shown on the HotSpot portal.

ISP fair-use policy, RADIUS group, vendor attributes, session timeout, cumulative online time, hard HotSpot quota and router implementation details are not ordinary package-creation decisions. Advanced operational controls may remain available separately where their current runtime use requires them.

The catalogue should summarise the product (sales paths, access methods, price, speeds, allowance, subscribers/vouchers, active/withdrawn state) rather than expose implementation attributes.

## 6. Compatibility and migration rules

- Additive migrations only; no destructive rename or drop in the first pass.
- Existing plans retain their current portal visibility and current access-method behaviour through explicit backfills.
- Sales-channel and access-method flags govern new sales only. Existing subscriptions continue to provision on their recorded access method, and already-issued vouchers remain redeemable even if an offer is later withdrawn. Turning off recurring sales or editing a prepaid-only price does not overwrite the recurring/base price used by existing subscriptions.
- Existing subscriptions, vouchers, invoice history, price history and usage rollups retain their original records and period boundaries.
- Existing `radiusGroup` values are not rewritten.
- Legacy per-plan fair-use columns remain readable during a compatibility window. The tenant-level policy is opt-in: existing per-package behaviour remains authoritative until the ISP explicitly saves its shared policy. Saving it makes the tenant policy authoritative without rewriting package allowances or historical usage.
- Do not infer recurring/prepaid availability from `isHotspot`. It is an independent flag.

## 7. Implementation workstreams and gates

### A. Audit and data contract — implemented
Traced subscriber creation, customer plan changes, top-ups, HotSpot purchase, voucher generation/redemption, renewal, RADIUS projection, router profile writes, fair-use workers and reporting.

### B. Schema and API — implemented; validation pending
Added sales availability, access-method capabilities and optional prepaid pricing. Creation paths validate new sales against those fields; migration backfills preserve existing use.

### C. RADIUS identity — implemented; validation pending
Removed manual group editing. New groups derive from tenant-unique slugs and persist across package renames. Router profile writes retain methods still used by existing subscribers.

### D. ISP fair-use policy — implemented; validation pending
Added tenant-owned settings with an explicit opt-in transition. Central RADIUS, local RouterOS enforcement, the fair-use board and HotSpot usage reporting use the same policy resolver. Package allowances and renewal-boundary reset semantics remain intact.

### E. UI — implemented; validation pending
Rebuilt package create/edit and catalogue around product identity, sales channels, separate prices, access methods and portal publication. Operational-only controls are removed from the normal form but retained in the data model.

### F. Verification — in progress
Latest CI must complete schema validation/client generation, migration checks, typecheck, lint and focused/full regression tests. A pre-existing session-continuity assertion currently blocks later CI steps; the login page is unchanged by this work. Physical RouterOS acceptance remains separate from code CI.

## 8. Non-goals

- No changes to subscriber identity or account-number semantics.
- No changes to authentication, payment providers, billing ledger, or connector transport.
- No automatic production deployment or release.
- No destructive removal of legacy plan fields until all consumers and existing data have been proven safe.
