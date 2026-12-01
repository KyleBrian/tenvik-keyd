/**
 * The feature catalogue.
 *
 * One list, in one file, so that the console and the documentation cannot
 * disagree about what the product does. Every entry names a route it lives
 * at, or says plainly that it does not exist yet.
 *
 * WHY IT IS A MODULE AND NOT A PAGE
 *
 * Because the same list is needed in two places: the networking desk in the
 * console, which shows the operator where they are, and the roadmap in the
 * repository, which shows the builders what is left. A list written twice is
 * a list that is wrong in one of the two places within a month.
 *
 * THE STATUS VOCABULARY
 *
 *   live      it works, it is wired to the database, and an operator can do
 *             it today without a workaround.
 *   partial   the machinery is there and something real works, but the
 *             honest answer is "some of it". Calling it "live" would be the
 *             kind of small lie that makes a roadmap useless.
 *   planned   named, scoped, and not built. Not a wish — a specification.
 *
 * "planned" is not a placeholder for uncertainty. Every planned entry says
 * what it has to do, because a feature nobody can describe is a feature
 * nobody can build.
 */

export type FeatureStatus = "live" | "partial" | "planned";

export type FeatureCategory =
  | "Network"
  | "Subscribers"
  | "Billing"
  | "Support"
  | "System";

export interface Feature {
  /** Stable, so the roadmap and the code can refer to it. */
  id: string;
  name: string;
  category: FeatureCategory;
  status: FeatureStatus;
  /** One sentence: what it does for the operator. */
  summary: string;
  /** Where it lives, when it lives somewhere. */
  href?: string;
  /**
   * The protocol or mechanic behind it, for the features where that is the
   * interesting part. This is the networking knowledge the console does not
   * show but the builder needs.
   */
  mechanics?: string;
  /**
   * What has to be true before it can be called live.
   */
  toLive?: string;
  /**
   * A caveat that changes how the feature should be used — the thing that
   * is true of the protocol and surprises people who have not read it.
   */
  caveat?: string;
}

/**
 * The network desk, in the order an operator would think about it: first the
 * thing that authenticates a subscriber, then the address it gets, then the
 * router it plugs into, then the traffic it carries, then the radio it
 * travels over.
 */
export const NETWORK_FEATURES: Feature[] = [
  {
    id: "radius",
    name: "RADIUS authentication",
    category: "Network",
    status: "partial",
    summary:
      "Subscriber names, the secrets they dial in with, and the attributes that come back on an Access-Accept.",
    href: "/dashboard/network",
    mechanics:
      "RFC 2865 Access-Request/Access-Accept over UDP 1812, shared-secret authenticated. Tenvik writes the radcheck row, the radgroupcheck and radgroupreply rows that carry the plan's attributes, and the NAS registration in the FreeRADIUS nas table. Precedence is the operator's choice, not the table order: '=' sets only if absent, ':=' replaces. The MikroTik client sends NAS-Port-Type=Ethernet for PPPoE (not Virtual), Called-Station-Id as the PPPoE service name, and Calling-Station-Id as the client MAC in upper case — the server's reply tree has to agree with those or the attributes are dropped. MikroTik signs its requests by default, so the reply has to carry a Message-Authenticator.",
    toLive:
      "The reply tree is written, but it is not read back and verified. A plan's attributes are assumed to have landed on the router rather than proved to have landed.",
    caveat:
      "RADIUS hides nothing but the password, and that hiding is a one-time pad, not encryption (RFC 2865 §5.2). The MS-MPPE and Tunnel-Password hiding is RFC 2868 §3.5. Real confidentiality over the wire is RadSec (RFC 6614) or IPsec — neither is configured, so the shared secret and every attribute cross the network in the clear.",
  },
  {
    id: "radius-in-router",
    name: "RADIUS inside the router",
    category: "Network",
    status: "live",
    summary:
      "A MikroTik that answers for its own subscribers, and the accounts the platform writes into it.",
    href: "/dashboard/network",
    mechanics:
      "RouterOS has carried a RADIUS server since v6, and the /radius menu is the server side: a service, a called-id, a domain, an address, a secret and a status. A router with a service covering ppp or hotspot is authenticating against its own user tables — /ppp secret for the fixed side, /ip hotspot user for the hotspot side — and the platform writes the subscriber's account there directly. The topology is chosen by what the operator has: a FreeRADIUS database when there is one, because that is where the routers are pointed, and the router's own tables when there is not.",
    caveat:
      "The platform used to know only the FreeRADIUS shape. An operator whose MikroTik ran its own RADIUS service was told 'No FreeRADIUS database is configured for this operator' while their subscribers sat in the platform and could not dial in — the account was on the router all along, and nothing said so.",
  },
  {
    id: "radius-accounting",
    name: "RADIUS accounting",
    category: "Network",
    status: "partial",
    summary:
      "Bytes and seconds off the wire, so a subscriber can be billed for what they actually used.",
    href: "/dashboard/usage",
    mechanics:
      "RFC 2866 Accounting-Request with Acct-Start, Acct-Interim-Update and Acct-Stop, aggregated by Acct-Session-Id into the usage_rollups table. Interim updates have to be switched on at the router (/ppp/aaa interim-update) or a session killed upstream is lost silently; the interval is then carried in the Acct-Interim-Interval attribute on the Access-Accept, where the router's own value overrides the server's. All interim counters are cumulative since the session started, so the last value per session is the value — never the sum of the interims and the Stop.",
    toLive:
      "Interim accounting is not requested from the router, so a session killed upstream is lost silently. There is no reconciliation between the router's own counters and the platform's, and the accounting rows are not de-duplicated idempotently the way RFC 2866 requires.",
    caveat:
      "MikroTik's own manual contradicts itself on which way the octets run. The attribute table says Acct-Output-Octets is the bytes sent TO the client (the customer's download); the warning below it says output is traffic from the client's point of view (the customer's upload). Until that is settled by measurement, no bill may depend on which counter is which. The fix is a test, not an argument: push a known number of bytes up and the same number down against a real router, read the accounting row, and record which counter moved.",
  },
  {
    id: "radius-failover",
    name: "RADIUS failover",
    category: "Network",
    status: "planned",
    summary:
      "Two servers, one secret per NAS, and a way to change a live session's policy without dropping it.",
    mechanics:
      "RADIUS has no native server redundancy — it is the NAS that fails over, by listing two servers and letting the backup carry the accounting when the primary does not answer. The second server therefore needs the same shared secret and the same NAS registrations. Policy changes reach a connected subscriber through CoA (Change of Authorize, RFC 5176; MikroTik cites RFC 3576) carrying the Acct-Session-Id — the same path Tenvik's FUP throttle already uses. Disconnect is accepted there too; POD is not.",
    toLive:
      "No second server, no health check, and no failover test. The CoA path exists for throttling but has never been exercised against a live session.",
    caveat:
      "RouterOS accepts CoA on /radius incoming, but its DEFAULT PORT IS 1700 — not the 3799 that RFC 5176 specifies. It has to be set explicitly on both sides, or the CoA is sent into a socket nobody is listening on. That is exactly the kind of failure that looks like the throttle simply did not work.",
  },
  {
    id: "ipv4",
    name: "IPv4 addressing and IPAM",
    category: "Network",
    status: "partial",
    summary:
      "Pools, allocation, overlap checking, and the address a subscriber is handed.",
    href: "/dashboard/ipam",
    mechanics:
      "Pools are held as a CIDR with a gateway and a DNS, and addresses are allocated as a 32-bit integer offset into that range. Allocation checks for overlap before it writes, so two pools cannot claim the same address.",
    toLive:
      "Allocation is IPv4 only and is counted by offset, which cannot describe a subnet. There is no import from, or export to, the router's own address list — the two are reconciled by hand.",
  },
  {
    id: "ipv6",
    name: "IPv6 addressing",
    category: "Network",
    status: "planned",
    summary:
      "A delegated prefix per site, a /64 per subscriber, and the accounting that stops a v6 customer being a free ride.",
    mechanics:
      "RFC 3162 Framed-IPv6-Prefix (97) hands the subscriber a prefix in an Access-Accept; RFC 4818 Delegated-IPv6-Prefix (123) is the mechanism that lends the router a prefix to hand out in the first place — RFC 6603, which is often cited here, is actually the DHCPv6 PD Exclude Option. MikroTik also honours Delegated-IPv6-Prefix-Pool and the vendor attribute Mikrotik-Delegated-IPv6-Pool. Both prefix attributes use the same encoding, Reserved then Prefix-Length then the prefix, and both may appear more than once in an Access-Accept.",
    toLive:
      "Nothing. The discovery sweep explicitly does not touch IPv6, the address model is 32-bit, and no v6 attribute is sent.",
  },
  {
    id: "mikrotik-api",
    name: "MikroTik API",
    category: "Network",
    status: "partial",
    summary:
      "Reading and writing the router: register it, wire it to RADIUS, push an address, pull a counter.",
    href: "/dashboard/network",
    mechanics:
      "RouterOS v7's REST API (/rest/...) for inventory and CRUD — GET prints, PUT adds, PATCH sets, DELETE removes, and every value comes back as a string — and the binary API on ports 8728/8729 for the streaming work (/interface/listen) and long jobs that REST's 60-second session limit cannot hold. Credentials are stored encrypted, and the API never talks to a link-local address. Long jobs go through /system/script or /system/scheduler with /tool fetch pulling a configuration file down.",
    toLive:
      "Reads are proven; writes are one-way and partial. There is no change log of what was pushed to which router, and no way to replay a failed push.",
  },
  {
    id: "cpe",
    name: "CPE management",
    category: "Network",
    status: "planned",
    summary:
      "The router in the customer's house — its firmware, its Wi-Fi, its LAN, and its state when it stops answering.",
    href: "/dashboard/equipment",
    mechanics:
      "Broadband Forum TR-069 (CWMP) with an ACS, or USP for the newer controllers: a CPE with a management server, a parameter set for Wi-Fi and IPv6, and a firmware policy. MikroTik's own devices are managed by the RouterOS API instead; TR-069 is for the third-party CPE.",
    toLive:
      "The equipment inventory records what the CPE is. Nothing talks to it, and there is no ACS.",
  },
  {
    id: "fup",
    name: "Fair Use Policy",
    category: "Network",
    status: "partial",
    summary:
      "The cap on a plan, the throttle when it is passed, and the decision written down.",
    href: "/dashboard/usage",
    mechanics:
      "Usage is rolled up per subscription per period. A volume cap is pushed as Mikrotik-Recv-Limit and Mikrotik-Xmit-Limit (bytes, with a -Gigawords companion for the top 32 bits); a time cap as Session-Timeout; a rate cap as Mikrotik-Rate-Limit, whose value is the rate string rx-rate[/tx-rate] with burst-rate, burst-threshold, burst-time and priority, read from the ROUTER's point of view — so rx is the customer's upload and tx is the customer's download. The fairness underneath is PCQ on the router: pcq-rate 0 splits equally, and the classifier is what makes it per-subscriber rather than per-interface. When the cap is crossed the decision is recorded as CoA attributes against the Acct-Session-Id.",
    toLive:
      "The decision logic is tested and the CoA is built, but the CoA is not sent over the wire to a live router, so the throttle has never been seen working on a real session.",
    caveat:
      "Burst is three numbers, not one: burst-limit is the peak while the burst is on, burst-threshold is the average rate at which the burst switches OFF, and burst-time is the averaging WINDOW, not the length of the burst. Read burst-time as \"how long the average is measured over\" and the shaping behaves the way the operator expected; read it as \"how long the burst lasts\" and the line rate drops unexpectedly every few minutes.",
  },
  {
    id: "netflow",
    name: "NetFlow accounting",
    category: "Network",
    status: "planned",
    summary:
      "Flow records from the router, so the platform can say who used which megabyte — not only what the subscriber's own session claims.",
    mechanics:
      "NetFlow v9 or IPFIX exported by the router to a collector. In RouterOS v7 the exporter is /ip traffic-flow (it was /tool ip-netflow in v6, and /ip/accounting was removed in v7); the target takes the version, the port and the template refresh. Each flow carries source and destination addresses, ports, protocol, packets and octets, and the collector attributes the flow to a subscriber by address and reconciles it against the RADIUS session that address belonged to.",
    toLive:
      "No collector, no exporter configuration, and no reconciliation path. Everything the platform knows about traffic today comes from the subscriber's own accounting.",
    caveat:
      "NetFlow counts CPU-path traffic only — frames that were hardware-offloaded never appear in it — and RouterOS reports output from the client's point of view, which is the same direction question RADIUS accounting has. So NetFlow is for per-host forensics, and RADIUS accounting stays the authoritative source for what a subscriber is billed. The two agreeing is the point: a flow record that contradicts the accounting row is the signal that one of them is wrong.",
  },
  {
    id: "ip-hosts",
    name: "IP host categories",
    category: "Network",
    status: "planned",
    summary:
      "Named groups of addresses — the staff range, the CCTV range, the customer servers — and the policy that applies to each.",
    mechanics:
      "A category is a named set of addresses or a CIDR, with the policy attached to it: which pool it draws from, which queue it lands in, and whether it is reachable from the internet.",
    toLive:
      "The IP pool has a purpose field (pppoe, hotspot, static, management), which is the first half of this. The second half — the category as an object, with policy and membership — does not exist.",
  },
  {
    id: "hardware",
    name: "Hardware estate",
    category: "Network",
    status: "partial",
    summary:
      "What is in the racks and on the poles: routers, OLTs, switches, CPE, antennas and power.",
    href: "/dashboard/equipment",
    mechanics:
      "An inventory keyed on the device's board type and serial — /system/routerboard gives the model, revision, serial and firmware, and /system/resource the CPU, memory and uptime — with the movement history of each unit: what it was, where it was, who it was assigned to, and whether it is in service or on the shelf. The model also says what the unit can carry, because that decides which job it can be given: hAP, hEX, cAP and Audience pass under a gigabit and are CPE or a small POP; RB5009 and RB4011 take 1–10 Gbps as an edge BRAS; CCR2116 is a 10–40 Gbps core; CRS3xx switches at 100 G and above.",
    toLive:
      "The inventory and the movements are recorded. There is no discovery from the network itself, so a device that was swapped in the field and not entered is invisible.",
  },
  {
    id: "nas-types",
    name: "NAS types",
    category: "Network",
    status: "partial",
    summary:
      "The kind of router on the other end of the RADIUS conversation, and the attributes it needs.",
    href: "/dashboard/network",
    mechanics:
      "Each NAS device carries a vendor and a type, which decides the vendor-specific attributes sent with its sessions. The shared secret is generated per NAS and stored encrypted; the NAS name is derived from the site so the FreeRADIUS nas table can be reconciled against the platform.",
    toLive:
      "The vendor type is recorded but the attribute sets per vendor are not modelled, so every router is treated as a MikroTik.",
  },
  {
    id: "network-sites",
    name: "Network sites",
    category: "Network",
    status: "live",
    summary:
      "The estate: every location, its routers, its subscribers and its revenue, in one place.",
    href: "/dashboard/sites",
    mechanics:
      "A site owns routers and subscribers and is the unit that revenue is reported against, so the same place can be a town, an estate and a company's own campus.",
  },
  {
    id: "psk",
    name: "Pre-shared keys",
    category: "Network",
    status: "planned",
    summary:
      "A separate key per site, per tenant and per customer link — for the point-to-point links that do not go through RADIUS at all.",
    mechanics:
      "IPsec and L2TP on the router's own secret rather than the platform's, and WireGuard keys for the links that use it. The key is generated per peer, stored encrypted, and rotated on a schedule — the key is the only thing standing between a leaked peer and a routed network.",
    toLive:
      "Nothing. There is no peer, no key store and no rotation.",
  },
  {
    id: "traffic-class",
    name: "Traffic classes",
    category: "Network",
    status: "planned",
    summary:
      "Voice, video, bulk and management as named classes, with a promise attached to each.",
    mechanics:
      "DiffServ marking at the edge — EF for voice, AF for video, BE for bulk — with the class mapped onto the router's queue tree, so the queue is a policy rather than a number. A plan's class decides its queue, its priority and its minimum bandwidth. The router's own model has eight levels: one interface queue and seven in the simple and tree queues, where a simple queue is matched in order and the first match wins, and a tree queue hangs off an interface and is not ordered.",
    toLive:
      "The plan can carry a speed, and the hotspot queues are shaped on the router, but there is no class object and nothing is marked.",
  },
  {
    id: "coverage",
    name: "Coverage maps",
    category: "Network",
    status: "planned",
    summary:
      "Where the signal actually reaches — the towers, their radius, and the households inside it.",
    href: "/dashboard/sites",
    mechanics:
      "Each tower a point with a height and a radio type; the coverage area is computed from a propagation model (Hata, with terrain and clutter corrections) and drawn over a map, so a site that cannot reach a subscriber is visible before the subscriber complains.",
    toLive:
      "Sites have names and addresses and no geometry, so there is nothing to draw a map from.",
  },
];

export const FEATURES: Feature[] = [
  ...NETWORK_FEATURES,
  {
    id: "subscribers",
    name: "Subscriber record",
    category: "Subscribers",
    status: "live",
    summary: "The customer, their plan, their site, their access account and their money.",
    href: "/dashboard/subscribers",
  },
  {
    id: "plans",
    name: "Plans and pricing",
    category: "Subscribers",
    status: "live",
    summary: "The package, its price, its speed, its cap and the RADIUS group it maps to.",
    href: "/dashboard/plans",
  },
  {
    id: "subscriptions",
    name: "Subscriptions and trials",
    category: "Subscribers",
    status: "live",
    summary: "What is active, what is on trial, what is about to expire.",
    href: "/dashboard/subscriptions",
  },
  {
    id: "invoices",
    name: "Invoicing",
    category: "Billing",
    status: "live",
    summary: "Invoices raised from the ledger, with the balance carried forward.",
    href: "/dashboard/invoices",
  },
  {
    id: "payments",
    name: "M-Pesa collection",
    category: "Billing",
    status: "live",
    summary: "STK push, the callback, and the reconciliation against the bank.",
    href: "/dashboard/payments",
  },
  {
    id: "arrears",
    name: "Arrears and dunning",
    category: "Billing",
    status: "live",
    summary: "What is owed, how old it is, and what was done about it.",
    href: "/dashboard/arrears",
  },
  {
    id: "plan-economics",
    name: "Plan economics",
    category: "Billing",
    status: "live",
    summary: "What each plan brings in and what it is not collecting.",
    href: "/dashboard/profitability",
  },
  {
    id: "ledger",
    name: "Double-entry ledger",
    category: "Billing",
    status: "live",
    summary: "Every shilling, on both sides, with the trial balance proved.",
  },
  {
    id: "tickets",
    name: "Tickets",
    category: "Support",
    status: "live",
    summary: "A support request, its state, and the subscriber it belongs to.",
    href: "/dashboard/tickets",
  },
  {
    id: "vouchers",
    name: "Hotspot vouchers",
    category: "Support",
    status: "live",
    summary: "Codes made, sold, redeemed and expired, with the sheet to print.",
    href: "/dashboard/vouchers",
  },
  {
    id: "customer-portal",
    name: "Customer portal",
    category: "Support",
    status: "live",
    summary: "The customer's own page: balance, plan, usage, top-up and a way to ask for help.",
    href: "/portal/login",
  },
  {
    id: "hotspot-portal",
    name: "Hotspot portal",
    category: "Support",
    status: "live",
    summary: "The page a customer sees on the wifi before they have an account.",
    href: "/dashboard/hotspot",
  },
  {
    id: "staff",
    name: "Staff and roles",
    category: "System",
    status: "live",
    summary: "Who can sign in, what they can do, and which organisation they are in.",
    href: "/dashboard/settings",
  },
  {
    id: "audit",
    name: "Audit trail",
    category: "System",
    status: "live",
    summary: "Every change, who made it, and when. Including every sign-in attempt.",
  },
  {
    id: "api-keys",
    name: "API keys and webhooks",
    category: "System",
    status: "live",
    summary: "Scoped keys for the published API, and signed webhook deliveries.",
    href: "/dashboard/integrations",
  },
  {
    id: "field-ops",
    name: "Field work orders",
    category: "System",
    status: "live",
    summary:
      "An installation or repair assigned to a technician, worked on a phone, and closed against the subscriber record.",
    href: "/dashboard/work-orders",
  },
  {
    id: "inventory",
    name: "Stock and movements",
    category: "System",
    status: "live",
    summary:
      "What equipment exists, what has been issued, and what has come back.",
    href: "/dashboard/inventory",
  },
  {
    id: "crm-timeline",
    name: "Customer history",
    category: "Subscribers",
    status: "live",
    summary:
      "One customer's contacts, service changes, tickets, payments, network events and notes, in the order they happened.",
    href: "/dashboard/customers",
  },
  {
    id: "automation",
    name: "Background work",
    category: "System",
    status: "live",
    summary:
      "The job queue: what is pending, what failed, what to re-queue and what to run now.",
    href: "/dashboard/automation",
  },
  {
    id: "reports",
    name: "Reporting and exports",
    category: "Billing",
    status: "live",
    summary:
      "Cohorts, retention, plan economics, network use, a forecast, and the same figures as a spreadsheet.",
    href: "/dashboard/reports",
  },
];

/** The features in one category. */
export function featuresIn(category: FeatureCategory): Feature[] {
  return FEATURES.filter((f) => f.category === category);
}

/** The features that are not live yet, worst news first. */
export function unfinishedFeatures(): Feature[] {
  return FEATURES.filter((f) => f.status !== "live");
}
