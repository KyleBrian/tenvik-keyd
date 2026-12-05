# Subscriber access policy and accounting

## Authentication authority

Each subscription stores `authAuthority`:

- `automatic`: use central FreeRADIUS when it is configured, except a HotSpot package with a cumulative online-time limit, which is provisioned locally because RouterOS owns that HotSpot user's cumulative `limit-uptime` state.
- `freeradius`: require the configured central FreeRADIUS database. This choice is rejected for a HotSpot package with a cumulative online-time limit.
- `router_local`: provision the account directly on the assigned MikroTik. Local authentication is currently implemented for MikroTik only.

The authority is resolved for every provisioning and suspension operation. Merely assigning a NAS no longer changes a subscriber's authentication authority. When moving to FreeRADIUS, Tenvik removes a stale local RouterOS account first because RouterOS checks local users before RADIUS. When moving to local RouterOS, Tenvik suspends the previous FreeRADIUS password row before writing the local account. If either side cannot be reconciled, provisioning reports failure instead of claiming that the authority switch completed.

The requested `authAuthority` is not the same as the authority currently applied to the network. After a successful provisioning operation, Tenvik records the resolved authority and accounting source on the provisioning state. Usage ingestion and fair-use enforcement prefer that last successfully applied source. A failed reprovision leaves the previous source, NAS and applied profile intact; it must not silently switch accounting because a deployment-wide RADIUS URL was added, removed or became temporarily unavailable. Existing provisioning rows without a recorded source are legacy/unverified and continue through the compatibility resolver until explicitly reconciled.

## NAS selection

1. An explicit `nasDeviceId` is authoritative and must identify an active NAS owned by the tenant.
2. Without an explicit NAS, a subscriber with a site must resolve to exactly one active NAS at that site.
3. Without a site, the tenant must have exactly one active NAS.
4. Zero or multiple candidates fail closed. The platform does not select the first router alphabetically.

An explicitly assigned NAS takes precedence over a site association. Site inference does not silently cross sites.

## RouterOS RADIUS wiring

Tenvik requests only PPP and/or HotSpot services according to the subscriber access types assigned to the NAS. The RouterOS RADIUS entry's `service` property is read back.

For PPP, the wiring enables `/ppp/aaa use-radius=yes accounting=yes interim-update=300s`.

For HotSpot, Tenvik reads the active HotSpot servers, follows each server's referenced profile, and enables `use-radius=yes`, `radius-accounting=yes`, and `radius-interim-update=received` on those profiles. It does not assume that the `default` profile is in use.

FreeRADIUS subscriber replies include `Acct-Interim-Interval=300`. The HotSpot profile's `received` mode depends on that attribute being returned by the RADIUS server.

## Usage source selection

The usage worker selects one authoritative source per subscription:

- `freeradius` and compatible `automatic` subscriptions use `radacct`.
- `router_local` and HotSpot cumulative-time subscriptions use RouterOS session snapshots.

Samples from the other source are ignored for that subscription, preventing duplicate usage. Existing cumulative-counter, session restart, freshness and billing-period allocation logic remains in place.

## Supported and unverified boundaries

- Current managed NAS vendor: MikroTik RouterOS. Other vendor names can be stored, but provisioning and enforcement are rejected until a vendor-specific adapter exists.
- Current account access methods: PPPoE and HotSpot.
- DHCP/IPoE, static-IP subscriber lifecycle, and IPv6 access are not implemented by this policy resolver.
- RouterOS 6 and 7 API/readback compatibility must be tested on controlled hardware.
- Actual Interim-Update delivery, upload/download counter direction, custom HotSpot profile behaviour, and live disconnect/throttle acceptance remain real-router gates.
- Unit tests and successful RouterOS API writes do not count as real-network acceptance.

## Operator workflow

1. Register the MikroTik and associate it with the site it serves.
2. Assign the subscriber to a specific NAS when the site has more than one active router.
3. Select the authentication authority on the subscriber. Use Automatic unless the topology or policy requires a deliberate override.
4. Apply RADIUS wiring after central-RADIUS subscribers are assigned. The wiring report must show the required service selector and accounting settings as read back from the router.
5. Confirm that the provisioning job completed for the selected authority. A successful API write alone is not evidence that a subscriber authenticated or received the intended rate.

Changing a subscriber's site, username or authentication authority queues provisioning again. If the target becomes ambiguous or inactive, the operation is recorded as failed rather than silently moved to another router. A new NAS association is persisted only after provisioning succeeds, so a failed move does not erase the previous ownership record.
