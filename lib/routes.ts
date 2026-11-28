/**
 * Route registry.
 *
 * This file is the single source of truth for every page and API endpoint in
 * the platform. Three things depend on it:
 *
 *   1. The sidebar navigation is generated from it, so a page can never exist
 *      without being reachable, and can never appear twice.
 *   2. The middleware guard uses it to decide what is public.
 *   3. The link-check test asserts every registry entry has a real file and
 *      every href in the codebase resolves to a registry entry.
 *
 * That is the structural fix for "two dashboards exist and pages overlap":
 * there is exactly one place where routes are declared, and the test suite
 * fails if the code and the registry disagree.
 */

export type Access = "public" | "authenticated" | "staff";

export interface RouteDef {
  path: string;
  label: string;
  /** Which nav group this belongs to. Omit for top-level or utility routes. */
  group?: "Overview" | "Subscribers" | "Billing" | "Network" | "Support" | "System";
  access: Access;
  /** Roles permitted. Undefined means any authenticated staff. */
  roles?: StaffRole[];
  description?: string;
  /** Hide from the sidebar without removing the route. */
  hidden?: boolean;
  /** Set on dynamic routes so the file-existence check can resolve them. */
  dynamic?: boolean;
}

export type StaffRole = "admin" | "manager" | "technician" | "accountant" | "viewer";

export const STAFF_ROLES: StaffRole[] = [
  "admin",
  "manager",
  "technician",
  "accountant",
  "viewer",
];

/**
 * Permission matrix. Read as "role -> capabilities".
 *
 * Billing and network changes are separated deliberately: a technician should
 * be able to re-provision a router without being able to alter what a
 * customer is charged, and an accountant should be able to correct a ledger
 * entry without being able to touch router credentials.
 */
export const PERMISSIONS: Record<
  StaffRole,
  {
    viewDashboard: boolean;
    manageSubscribers: boolean;
    managePlans: boolean;
    changePlan: boolean;
    viewBilling: boolean;
    manageBilling: boolean;
    issueRefund: boolean;
    viewNetwork: boolean;
    manageNetwork: boolean;
    manageTickets: boolean;
    manageSettings: boolean;
    manageStaff: boolean;
  }
> = {
  admin: {
    viewDashboard: true,
    manageSubscribers: true,
    managePlans: true,
    changePlan: true,
    viewBilling: true,
    manageBilling: true,
    issueRefund: true,
    viewNetwork: true,
    manageNetwork: true,
    manageTickets: true,
    manageSettings: true,
    manageStaff: true,
  },
  manager: {
    viewDashboard: true,
    manageSubscribers: true,
    managePlans: true,
    changePlan: true,
    viewBilling: true,
    manageBilling: true,
    issueRefund: true,
    viewNetwork: true,
    manageNetwork: true,
    manageTickets: true,
    manageSettings: true,
    manageStaff: false,
  },
  technician: {
    viewDashboard: true,
    manageSubscribers: true,
    managePlans: false,
    changePlan: false,
    viewBilling: false,
    manageBilling: false,
    issueRefund: false,
    viewNetwork: true,
    manageNetwork: true,
    manageTickets: true,
    manageSettings: false,
    manageStaff: false,
  },
  accountant: {
    viewDashboard: true,
    manageSubscribers: false,
    managePlans: false,
    changePlan: false,
    viewBilling: true,
    manageBilling: true,
    issueRefund: true,
    viewNetwork: false,
    manageNetwork: false,
    manageTickets: true,
    manageSettings: false,
    manageStaff: false,
  },
  viewer: {
    viewDashboard: true,
    manageSubscribers: false,
    managePlans: false,
    changePlan: false,
    viewBilling: false,
    manageBilling: false,
    issueRefund: false,
    viewNetwork: false,
    manageNetwork: false,
    manageTickets: false,
    manageSettings: false,
    manageStaff: false,
  },
};

export function can(role: StaffRole, action: keyof (typeof PERMISSIONS)["admin"]): boolean {
  return PERMISSIONS[role]?.[action] ?? false;
}

/** Every page route, in sidebar order. */
export const ROUTES: RouteDef[] = [
  {
    path: "/",
    label: "Home",
    access: "public",
    hidden: true,
    description: "Public landing page",
  },
  // The marketing site. These are public and hidden from the staff sidebar:
  // they belong to the website's own navigation, not to the operator console.
  {
    path: "/about",
    label: "About",
    access: "public",
    hidden: true,
    description: "Who builds Tenvik, and what is still unfinished",
  },
  {
    path: "/platform",
    label: "Platform",
    access: "public",
    hidden: true,
    description: "The billing, collection and provisioning layers, and what goes wrong in each",
  },
  {
    path: "/security",
    label: "Security",
    access: "public",
    hidden: true,
    description: "Tenant isolation, ledger integrity and revocable sessions — plus the gaps, named",
  },
  {
    path: "/integrations",
    label: "Integrations",
    access: "public",
    hidden: true,
    description: "What Tenvik connects to, and what breaks when it is misconfigured",
  },
  {
    path: "/pricing",
    label: "Pricing",
    access: "public",
    hidden: true,
    description: "Three plans, and a list of what is not in them",
  },
  {
    path: "/docs",
    label: "Documentation",
    access: "public",
    hidden: true,
    description: "Five steps to a billing ISP",
  },
  {
    path: "/contact",
    label: "Contact",
    access: "public",
    hidden: true,
    description: "Enquiry form, written to the platform database",
  },
  {
    path: "/forgot-password",
    label: "Forgot password",
    access: "public",
    hidden: true,
    description: "Request a password reset link",
  },
  {
    path: "/reset-password",
    label: "Reset password",
    access: "public",
    hidden: true,
    description: "Set a new password with a reset token",
  },
  {
    path: "/sign-in",
    label: "Account sign-in",
    access: "public",
    hidden: true,
    description: "Website account sign-in",
  },
  {
    path: "/sign-up",
    label: "Create account",
    access: "public",
    hidden: true,
    description: "Website account registration",
  },
  {
    path: "/account",
    label: "Account",
    access: "public",
    hidden: true,
    description: "Website account profile",
  },
  {
    // Reached straight after sign-up, by an account that has no tenant and
    // no staff session yet. It creates both, so it cannot require either.
    path: "/operator/onboarding",
    label: "Operator setup",
    access: "public",
    hidden: true,
    description: "First-run setup for a new operator account",
  },
  {
    path: "/login",
    label: "Sign in",
    access: "public",
    hidden: true,
  },
  {
    path: "/hotspot",
    label: "Hotspot portal",
    access: "public",
    hidden: true,
    description: "The customer's own page on the wifi",
  },
  {
    path: "/hotspot/[tenant]",
    label: "Operator hotspot portal",
    access: "public",
    hidden: true,
    dynamic: true,
    description: "The customer's own page on the wifi",
  },
  {
    path: "/portal/login",
    label: "Customer portal",
    access: "public",
    hidden: true,
    description: "Subscriber self-service sign-in",
  },
  {
    path: "/portal/verify",
    label: "Customer PIN",
    access: "public",
    hidden: true,
    description: "Subscriber PIN entry",
  },
  {
    path: "/portal",
    label: "Portal overview",
    access: "public",
    hidden: true,
    description: "Subscriber balance, plan and recent activity",
  },
  {
    path: "/portal/invoices",
    label: "Portal invoices",
    access: "public",
    hidden: true,
    description: "Subscriber invoice history",
  },
  {
    path: "/portal/usage",
    label: "Portal usage",
    access: "public",
    hidden: true,
    description: "Subscriber data usage",
  },
  {
    path: "/portal/plan",
    label: "Portal plan",
    access: "public",
    hidden: true,
    description: "Subscriber plan details",
  },
  {
    path: "/portal/pay",
    label: "Portal pay",
    access: "public",
    hidden: true,
    description: "Subscriber M-Pesa payment",
  },
  {
    path: "/portal/topup",
    label: "Portal top up",
    access: "public",
    hidden: true,
    description: "Subscriber top-up and bundle purchase",
  },
  {
    path: "/portal/tickets",
    label: "Portal support",
    access: "public",
    hidden: true,
    description: "Subscriber support requests",
  },

  // Overview
  {
    path: "/dashboard/setup",
    label: "Setup guide",
    group: "Overview",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "Configure Tenvik, connect MikroTik and add your first subscriber",
  },
  {
    path: "/dashboard",
    label: "Dashboard",
    group: "Overview",
    access: "authenticated",
    description: "Revenue, subscriber and network health at a glance",
  },
  {
    path: "/dashboard/attention",
    label: "Action centre",
    group: "Overview",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    description: "Everything that needs a decision, worst first",
  },
  {
    path: "/dashboard/reports",
    label: "Reports",
    group: "Overview",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    description: "MRR, churn, ARPU and collections analysis",
  },
  {
    path: "/dashboard/analytics",
    label: "Platform analytics",
    group: "Overview",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    description: "What the system did, whether it worked, and who used it",
  },
  {
    path: "/dashboard/capabilities",
    label: "Capabilities",
    group: "Overview",
    access: "authenticated",
    description: "What is live, what is being connected, and where Tenvik is headed",
  },

  // Subscribers
  {
    path: "/dashboard/subscribers",
    label: "Subscribers",
    group: "Subscribers",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "All customers on this platform",
  },
  {
    path: "/dashboard/subscribers/new",
    label: "Add subscriber",
    group: "Subscribers",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    hidden: true,
  },
  {
    path: "/dashboard/subscribers/[id]",
    label: "Subscriber detail",
    group: "Subscribers",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    dynamic: true,
    hidden: true,
  },
  {
    path: "/dashboard/plans",
    label: "Plans",
    group: "Subscribers",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Packages, pricing and RADIUS profiles",
  },
  {
    path: "/dashboard/subscriptions",
    label: "Subscriptions",
    group: "Subscribers",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    description: "Active services, trials and expiries",
  },

  // Billing
  {
    path: "/dashboard/invoices",
    label: "Invoices",
    group: "Billing",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
  },
  {
    path: "/dashboard/payments",
    label: "Payments",
    group: "Billing",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    description: "M-Pesa transactions and reconciliation state",
  },
  {
    path: "/dashboard/arrears",
    label: "Arrears",
    group: "Billing",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    description: "What is owed, how old it is, and what was done about it",
  },
  {
    path: "/dashboard/profitability",
    label: "Plan economics",
    group: "Billing",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    description: "What each plan brings in, and what it is not collecting",
  },

  // Network
  {
    path: "/dashboard/networking",
    label: "Networking",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description:
      "The network desk — RADIUS, addressing, failover, the router estate and the traffic policy",
  },
  {
    path: "/dashboard/network",
    label: "MikroTik & RADIUS",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "Routers, live sessions and connectivity tests",
  },
  {
    path: "/dashboard/provisioning",
    label: "Provisioning",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "Which subscribers can connect, and which cannot",
  },
  {
    path: "/dashboard/hotspot",
    label: "Hotspot portal",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "The page your customers see on their phone",
  },
  {
    path: "/dashboard/access",
    label: "Router accounts",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "What is on the routers, compared with the platform",
  },
  {
    path: "/dashboard/accounts",
    label: "Access accounts",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description:
      "The username and password every subscriber dials in with, and what each one has been doing",
  },
  {
    path: "/dashboard/usage",
    label: "Usage & FUP",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
  },
  {
    path: "/dashboard/equipment",
    label: "Equipment",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
  },
  {
    path: "/dashboard/ipam",
    label: "IP pools",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
  },
  {
    path: "/dashboard/sites",
    label: "Sites",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    description:
      "Every location, its routers, its subscribers and its revenue",
  },
  {
    path: "/dashboard/sites/[id]/subscribers",
    label: "The subscribers at a site",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    dynamic: true,
    hidden: true,
  },
  {
    path: "/dashboard/sites/manage",
    label: "Manage sites",
    group: "Network",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Create a location and attach routers to it",
  },

  // Support
  {
    path: "/dashboard/tickets",
    label: "Tickets",
    group: "Support",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
  },
  {
    path: "/dashboard/vouchers",
    label: "Hotspot vouchers",
    group: "Support",
    access: "authenticated",
    roles: ["admin", "manager"],
  },

  // System
  {
    path: "/dashboard/settings",
    label: "Settings",
    group: "System",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "M-Pesa, RADIUS, trial policy and staff",
  },
];

/** API endpoints. Listed so the link-check can assert each one exists. */
export const API_ROUTES: RouteDef[] = [
  { path: "/api/health", label: "Health check", access: "public" },
  { path: "/api/contact", label: "Contact enquiry", access: "public" },
  { path: "/api/auth/login", label: "Login", access: "public" },
  { path: "/api/auth/logout", label: "Logout", access: "public" },
  { path: "/api/auth/register", label: "Create operator account", access: "public" },
  { path: "/api/auth/forgot-password", label: "Request password reset", access: "public" },
  { path: "/api/auth/reset-password", label: "Set new password", access: "public" },
  { path: "/api/auth/me", label: "Current user", access: "authenticated" },
  { path: "/api/subscribers", label: "Subscribers collection", access: "authenticated" },
  { path: "/api/subscribers/[id]", label: "Subscriber item", access: "authenticated", dynamic: true },
  { path: "/api/plans", label: "Plans collection", access: "authenticated" },
  { path: "/api/subscriptions", label: "Subscriptions collection", access: "authenticated" },
  { path: "/api/subscriptions/[id]/plan", label: "Change plan", access: "authenticated", dynamic: true },
  { path: "/api/payments/stk/initiate", label: "STK push", access: "authenticated" },
  { path: "/api/payments/stk/callback", label: "STK callback", access: "public" },
  { path: "/api/payments/c2b/validate", label: "C2B validation", access: "public" },
  { path: "/api/payments/c2b/confirm", label: "C2B confirmation", access: "public" },
  { path: "/api/network/sessions", label: "Live sessions", access: "authenticated" },
  { path: "/api/network/probe", label: "Scan an unregistered router", access: "authenticated" },
  { path: "/api/network/discover", label: "Find routers on the network", access: "authenticated" },
  { path: "/api/network/connect", label: "Connect and wire a router", access: "authenticated" },
  { path: "/api/network/hotspot-portal", label: "Point a router at the hotspot portal", access: "authenticated" },
  { path: "/api/network/devices", label: "Routers collection", access: "authenticated" },
  { path: "/api/network/apply", label: "Wire a router to RADIUS", access: "authenticated" },
  { path: "/api/network/radius", label: "RADIUS server address", access: "authenticated" },
  { path: "/api/network/queues", label: "Hotspot speed shaping", access: "authenticated" },
  { path: "/api/network/dhcp", label: "IP plan and DHCP", access: "authenticated" },
  { path: "/api/network/walled-garden", label: "Hotspot walled garden", access: "authenticated" },
  { path: "/api/network/health", label: "Router health", access: "authenticated" },
  { path: "/api/network/radius-nas", label: "FreeRADIUS NAS registration", access: "authenticated" },
  { path: "/api/network/radius-groups", label: "RADIUS groups", access: "authenticated" },
  { path: "/api/network/resources", label: "IP pools, equipment and tickets", access: "authenticated" },
  { path: "/api/sites", label: "Sites and the estate", access: "authenticated" },
  { path: "/api/sites/bind", label: "Attach a router to a site", access: "authenticated" },
  { path: "/api/auth/organisations", label: "The operator's organisations", access: "authenticated" },
  { path: "/api/auth/switch-organisation", label: "Switch organisation", access: "authenticated" },
  { path: "/api/subscriptions/renew", label: "Renew a subscription", access: "authenticated" },
  { path: "/api/network/test", label: "Equipment connectivity test", access: "authenticated" },
  { path: "/api/settings/mpesa", label: "M-Pesa credentials", access: "authenticated" },
  { path: "/api/settings", label: "Operator settings", access: "authenticated" },
  { path: "/api/settings/backup", label: "Backup and export", access: "authenticated" },
  { path: "/api/trial/check", label: "Trial expiry check", access: "authenticated" },
  { path: "/api/jobs/run", label: "Worker tick", access: "authenticated" },
  { path: "/api/analytics/overview", label: "Overview analytics", access: "authenticated" },
  { path: "/api/attention", label: "Action centre summary", access: "authenticated" },
  { path: "/api/arrears", label: "Invoice ageing", access: "authenticated" },
  { path: "/api/profitability", label: "Plan economics", access: "authenticated" },
  { path: "/api/provisioning", label: "Provisioning health", access: "authenticated" },
  { path: "/api/reconciliation", label: "Payment reconciliation", access: "authenticated" },
  { path: "/api/vouchers", label: "Voucher batch", access: "authenticated" },
  { path: "/api/vouchers/redeem", label: "Redeem a voucher", access: "public" },
  { path: "/api/vouchers/stats", label: "Voucher sales", access: "authenticated" },
  { path: "/api/vouchers/print", label: "Voucher sheet", access: "authenticated" },
  { path: "/api/network/accounts", label: "Router access accounts", access: "authenticated" },
  { path: "/api/access-accounts", label: "Create an access account", access: "authenticated" },
  { path: "/api/access-accounts/[id]", label: "Access account actions", access: "authenticated", dynamic: true },
  { path: "/api/portal/request-otp", label: "Portal PIN request", access: "public" },
  { path: "/api/portal/verify", label: "Portal PIN verification", access: "public" },
  { path: "/api/portal/pay", label: "Portal M-Pesa payment", access: "public" },
  { path: "/api/portal/topup", label: "Portal top-up", access: "public" },
  { path: "/api/portal/tickets", label: "Portal support request", access: "public" },
  { path: "/api/portal/receipt", label: "Portal receipt", access: "public" },
  { path: "/api/portal/logout", label: "Portal sign out", access: "public" },
  { path: "/api/analytics/advanced", label: "Board analytics", access: "authenticated" },

  /*
   * The published API.
   *
   * These are "public" in the registry's vocabulary, which means only that
   * they do not require a console session. They are not open: every one of
   * them checks an API key itself, before it reads anything. The alternative —
   * registering them as authenticated — would make the middleware demand an
   * `isp_session` cookie for a request that arrives from a script, and no
   * API key would ever work.
   */
  { path: "/api/v1/me", label: "API: who am I", access: "public" },
  { path: "/api/v1/subscribers", label: "API: subscribers", access: "public" },
  { path: "/api/v1/invoices", label: "API: invoices", access: "public" },

  { path: "/api/settings/api-keys", label: "API keys", access: "authenticated" },
  { path: "/api/settings/webhooks", label: "Webhook endpoints", access: "authenticated" },
];

export const ALL_ROUTES = [...ROUTES, ...API_ROUTES];

export const NAV_GROUPS = [
  "Overview",
  "Subscribers",
  "Billing",
  "Network",
  "Support",
  "System",
] as const;

/** Resolve a concrete URL against a dynamic route pattern. */
export function matchRoute(
  pathname: string,
  routes: RouteDef[] = ALL_ROUTES,
): RouteDef | undefined {
  return routes.find((r) => {
    if (!r.dynamic) return r.path === pathname;
    const pattern = new RegExp(
      `^${r.path.replace(/\[\w+\]/g, "[^/]+")}$`,
    );
    return pattern.test(pathname);
  });
}

/** True when the path requires an authenticated staff session. */
export function isProtected(pathname: string): boolean {
  const route = matchRoute(pathname);
  if (!route) return pathname.startsWith("/dashboard");
  return route.access !== "public";
}

/** Nav items visible to a given role, grouped for the sidebar. */
export function navFor(role: StaffRole): Array<{
  group: string;
  items: Array<{ path: string; label: string; description?: string }>;
}> {
  const visible = ROUTES.filter(
    (r) =>
      !r.hidden &&
      r.group &&
      r.access !== "public" &&
      (!r.roles || r.roles.includes(role)),
  );

  return NAV_GROUPS.map((group) => ({
    group,
    items: visible
      .filter((r) => r.group === group)
      .map((r) => ({
        path: r.path,
        label: r.label,
        description: r.description,
      })),
  })).filter((g) => g.items.length > 0);
}
