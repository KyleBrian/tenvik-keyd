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
  group?: "Dashboard" | "Users" | "Plans" | "Router Settings" | "Communication" | "Payments" | "Reports" | "System Config";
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
  {
    path: "/desktop",
    label: "Desktop welcome",
    access: "public",
    hidden: true,
    description: "Installed desktop application entry and account choices",
  },
  // The marketing site. These are public and hidden from the staff sidebar:
  // they belong to the website's own navigation, not to the operator console.
  {
    path: "/platform",
    label: "Platform",
    access: "public",
    hidden: true,
    description:
      "The billing, collection, network, hotspot and people layers — the security model, and what goes wrong in each",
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
    path: "/privacy",
    label: "Privacy notice",
    access: "public",
    hidden: true,
    description:
      "What Tenvik keeps, and every outside company that receives data from it",
  },
  {
    path: "/terms",
    label: "Terms of service",
    access: "public",
    hidden: true,
    description: "The terms for using the Tenvik platform and desktop app",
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
    // The platform home.
    //
    // It is NOT in the console sidebar, and it is not in the console
    // shell: the console is scoped to one organisation, and this page is
    // about the person — which organisations they are in, what their
    // account says, whether they have joined anything yet.
    //
    // It is reachable with a session that has no organisation in it,
    // which is the state a new signup is in. The switcher links here,
    // and the switcher is no longer the only way to see your
    // organisations.
    path: "/workspaces",
    label: "Your workspace",
    access: "authenticated",
    hidden: true,
    description: "Sends you straight into your workspace",
  },
  {
    path: "/workspaces/[slug]",
    label: "Workspace",
    access: "authenticated",
    dynamic: true,
    hidden: true,
    description: "One workspace: its members, its sites and its activity",
  },
  {
    path: "/workspaces/[slug]/members",
    label: "Members",
    access: "authenticated",
    dynamic: true,
    hidden: true,
    description: "Who is in this workspace, and who has been invited",
  },
  {
    // The invitation link.
    //
    // Public, because the page itself handles the person who is not
    // signed in — it asks them to sign in and keeps the token in the
    // URL. Bouncing it to the login page from the middleware would
    // work too, but the page can say what the invitation is FOR, which
    // a bare login form cannot.
    path: "/invitations/[token]",
    label: "Accept an invitation",
    access: "public",
    dynamic: true,
    hidden: true,
    description: "Join a workspace with an invitation token",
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
  //
  // The dashboard is the first row. It is the page an operator opens the
  // console on, so it belongs at the top of the list, not at the bottom
  // under System.
  {
    path: "/dashboard",
    label: "Dashboard",
    group: "Dashboard",
    access: "authenticated",
    description: "Revenue, subscriber and network health at a glance",
  },
  {
    path: "/dashboard/reports",
    label: "Reports Dashboard",
    group: "Reports",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    description:
      "MRR, churn, cohorts, plan economics, network use and exports",
  },
  {
    path: "/dashboard/analytics",
    label: "Analytics",
    group: "Reports",
    access: "authenticated",
    roles: ["admin"],
  },
  {
    path: "/dashboard/reports/revenue",
    label: "Revenue Report",
    group: "Reports",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Revenue breakdown by plan, site and period",
  },
  {
    path: "/dashboard/reports/usage",
    label: "Usage Report",
    group: "Reports",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Bandwidth and data consumption across subscribers",
  },
  {
    path: "/dashboard/reports/network",
    label: "Network Report",
    group: "Reports",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Network performance, uptime and capacity by site",
  },

  // PPPoE users
  {
    path: "/dashboard/pppoe-users",
    label: "Legacy PPPoE users route",
    group: "Users",
    hidden: true,
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "All customers on this platform",
  },
  {
    path: "/dashboard/subscribers",
    label: "PPPoE Users",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
  },
  {
    path: "/dashboard/subscribers/new",
    label: "Add user",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    hidden: true,
  },
  {
    path: "/dashboard/subscribers/[id]",
    label: "User detail",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    dynamic: true,
    hidden: true,
  },
  {
    path: "/dashboard/pppoe-users/new",
    label: "Legacy PPPoE creation",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    hidden: true,
  },
  {
    path: "/dashboard/pppoe-users/[id]",
    label: "Legacy PPPoE detail",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    dynamic: true,
    hidden: true,
  },
  {
    path: "/dashboard/plans",
    label: "Billing Plans",
    group: "Plans",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Packages, pricing and RADIUS profiles",
  },
  {
    path: "/dashboard/plans/new",
    label: "New Plan",
    group: "Plans",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Create a new service plan",
  },
  {
    path: "/dashboard/plans/[id]",
    label: "Edit Plan",
    group: "Plans",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    dynamic: true,
    description: "Edit one service package",
  },
  {
    path: "/dashboard/plans/pricing",
    label: "Plan Pricing",
    group: "Plans",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Manage plan pricing across channels",
  },
  {
    path: "/dashboard/subscriptions",
    label: "Legacy subscriptions route",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Redirects to Users; service periods are managed on each user",
  },
  {
    path: "/dashboard/user-import",
    label: "Import Users",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Bulk import subscribers from a spreadsheet",
  },
  {
    path: "/dashboard/user-groups",
    label: "User Groups",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Organise subscribers into groups for targeting",
  },
  {
    path: "/dashboard/user-activity",
    label: "User Activity",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Log of actions taken on subscriber accounts",
  },

  // Billing
  {
    path: "/dashboard/billing",
    label: "Customer Invoices",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    description: "Invoices, collections, reconciliation and arrears",
  },
  {
    path: "/dashboard/invoices",
    label: "Legacy invoice register",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Redirects to the Billing workspace",
  },
  {
    path: "/dashboard/payments",
    label: "Legacy payment history",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Redirects to the Billing workspace",
  },
  {
    path: "/dashboard/payments/collect",
    label: "Record Payment",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Payment collection action inside the Billing workspace",
  },
  {
    path: "/dashboard/arrears",
    label: "Legacy arrears view",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Redirects to the Billing workspace",
  },
  {
    path: "/dashboard/profitability",
    label: "Legacy plan economics route",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Redirects to Plan economics in the Billing workspace",
  },
  {
    path: "/dashboard/payment-methods",
    label: "Payment Methods",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Configure M-Pesa, bank and cash collection channels",
  },
  {
    path: "/dashboard/refunds",
    label: "Refunds",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Process and track refunds issued to subscribers",
  },
  {
    path: "/dashboard/reconciliation",
    label: "Reconciliation",
    group: "Payments",
    access: "authenticated",
    roles: ["admin", "manager", "accountant"],
    hidden: true,
    description: "Match collected payments against bank statements",
  },
  // Network
  {
    path: "/dashboard/network-operations",
    label: "IP Pools",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "IP pools, router account reconciliation and provisioning health",
  },
  {
    path: "/dashboard/network",
    label: "Manage Routers",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "Routers, live sessions and connectivity tests",
  },
  {
    path: "/dashboard/provisioning",
    label: "Legacy provisioning route",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    hidden: true,
    description: "Redirects to Addressing & provisioning",
  },
  {
    path: "/dashboard/hotspot",
    label: "Hotspot portal",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "The page your customers see on their phone",
  },
  {
    path: "/dashboard/access",
    label: "Legacy router accounts route",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    hidden: true,
    description: "Redirects to Addressing & provisioning",
  },
  {
    path: "/dashboard/accounts",
    label: "Access accounts",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    hidden: true,
    description:
      "Legacy account route retained for compatibility",
  },
  {
    path: "/dashboard/usage",
    label: "Usage & FUP",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
  },
  {
    path: "/dashboard/equipment",
    label: "Equipment & stock",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "Equipment register, stock and movement history",
  },
  {
    path: "/dashboard/inventory",
    label: "Legacy warehouse route",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    hidden: true,
    description: "Redirects to the combined equipment and stock workspace",
  },
  {
    path: "/dashboard/customers",
    label: "Customer timeline",
    group: "Users",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    description: "One customer's contacts, service changes, payments and notes",
  },
  {
    path: "/dashboard/work-orders",
    label: "Work orders",
    group: "Communication",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "Installations and repairs, assigned and tracked",
  },
  {
    path: "/dashboard/integrations",
    label: "API & webhooks",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Scoped API keys, webhook destinations and delivery attempts",
  },
  {
    path: "/dashboard/ipam",
    label: "Legacy IP pools route",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    hidden: true,
    description: "Redirects to Addressing & provisioning",
  },
  {
    path: "/dashboard/sites",
    label: "Sites",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    description:
      "Every location, its routers, its subscribers and its revenue",
  },
  {
    path: "/dashboard/sites/[id]/subscribers",
    label: "The subscribers at a site",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
    dynamic: true,
    hidden: true,
  },
  {
    path: "/dashboard/sites/manage",
    label: "Manage sites",
    group: "Router Settings",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Create a location and attach routers to it",
  },

  // Support
  {
    path: "/dashboard/tickets",
    label: "Tickets",
    group: "Communication",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
  },
  {
    path: "/dashboard/messages",
    label: "Chat Inbox",
    group: "Communication",
    access: "authenticated",
    roles: ["admin", "manager", "technician", "accountant"],
  },
  {
    path: "/dashboard/vouchers",
    label: "Prepaid vouchers",
    group: "Communication",
    access: "authenticated",
    roles: ["admin", "manager"],
  },
  {
    path: "/dashboard/announcements",
    label: "Announcements",
    group: "Communication",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Broadcast messages to subscribers by site or plan",
  },
  {
    path: "/dashboard/email-templates",
    label: "Email Templates",
    group: "Communication",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Reusable email messages for invoices and notifications",
  },
  {
    path: "/dashboard/sms-templates",
    label: "SMS Templates",
    group: "Communication",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Reusable SMS messages for alerts and voucher delivery",
  },

  // System Config
  {
    path: "/dashboard/permission-groups",
    label: "Permission Groups",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Named sets of capabilities for staff accounts",
  },
  {
    path: "/dashboard/system-users",
    label: "User Management",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Staff accounts in this workspace",
  },
  {
    path: "/dashboard/system-users/new",
    label: "New System User",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager"],
    hidden: true,
    description: "Add a staff account",
  },
  {
    path: "/dashboard/notification-settings",
    label: "Notification Settings",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Which events notify the operator, and how",
  },
  {
    path: "/dashboard/stk-protection",
    label: "STK Protection",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Guard the M-Pesa STK push path",
  },
  {
    path: "/dashboard/advertisements",
    label: "Advertisements",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Promotional content on the hotspot portal",
  },
  {
    path: "/dashboard/settings",
    label: "System Configuration",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager"],
    description: "Payments, support, device policy and staff",
  },
  // Setup sits last. It is a one-time act, and a permanent row near the top
  // of the sidebar makes every operator look like they have not finished.
  // A new organisation gets it as the floating guide instead; this row is
  // the way back to it afterwards.
  {
    path: "/dashboard/setup",
    label: "Setup guide",
    group: "System Config",
    access: "authenticated",
    roles: ["admin", "manager", "technician"],
    description: "Connect your router, add a customer, take payments",
  },
];

/** API endpoints. Listed so the link-check can assert each one exists. */
export const API_ROUTES: RouteDef[] = [
  { path: "/api/health", label: "Health check", access: "public" },
  { path: "/api/version", label: "Application deployment version", access: "public" },
  { path: "/api/contact", label: "Contact enquiry", access: "public" },
  { path: "/api/auth/bridge", label: "Auth0 session bridge", access: "public" },
  { path: "/api/auth/logout", label: "Logout", access: "public" },
  { path: "/api/auth/me", label: "Current user", access: "authenticated" },
  { path: "/api/subscribers", label: "Subscribers collection", access: "authenticated" },
  { path: "/api/subscribers/[id]", label: "Subscriber item", access: "authenticated", dynamic: true },
  { path: "/api/plans", label: "Plans collection", access: "authenticated" },
  { path: "/api/subscriptions", label: "Subscriptions collection", access: "authenticated" },
  { path: "/api/subscriptions/[id]/plan", label: "Change plan", access: "authenticated", dynamic: true },
  { path: "/api/setup/state", label: "Setup run", access: "authenticated" },
  { path: "/api/payments/manual", label: "Record a payment by hand", access: "authenticated" },
  { path: "/api/payments/stk/initiate", label: "STK push", access: "authenticated" },
  { path: "/api/payments/stk/callback", label: "STK callback", access: "public" },
  { path: "/api/payments/c2b/validate", label: "C2B validation", access: "public" },
  { path: "/api/payments/c2b/confirm", label: "C2B confirmation", access: "public" },
  { path: "/api/network/sessions", label: "Live sessions", access: "authenticated" },
  { path: "/api/network/probe", label: "Scan an unregistered router", access: "authenticated" },
  { path: "/api/network/discover", label: "Find routers on the network", access: "authenticated" },
  { path: "/api/network/connect", label: "Connect and wire a router", access: "authenticated" },
  { path: "/api/network/hotspot-portal", label: "Point a router at the hotspot portal", access: "authenticated" },
  { path: "/api/network/hotspot/live", label: "Live hotspot state of a router", access: "authenticated" },
  { path: "/api/network/hotspot/setup", label: "Create a hotspot on a router", access: "authenticated" },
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
  { path: "/api/sites/[id]", label: "Update or delete one site", access: "authenticated", dynamic: true },
  { path: "/api/sites/bind", label: "Attach a router to a site", access: "authenticated" },
  { path: "/api/auth/organisations", label: "The operator's organisations", access: "authenticated" },
  { path: "/api/auth/switch-organisation", label: "Switch organisation", access: "authenticated" },
  { path: "/api/auth/ensure-workspace", label: "Open or create your workspace", access: "authenticated" },
  /*
   * The platform area.
   *
   * These are reachable by a session with no organisation in it, which
   * is why they are registered as "authenticated" rather than "staff":
   * a person who has signed up and has not joined an organisation yet
   * has to be able to list their organisations, create one, and accept
   * an invitation into one.
   *
   * The access control is per-endpoint and it is membership-based: the
   * membership, not the session's current organisation, is what decides
   * whether the caller may read or change an organisation.
   */
  { path: "/api/organisations", label: "Your workspaces", access: "authenticated" },
  { path: "/api/organisations/[slug]", label: "Update workspace settings", access: "authenticated", dynamic: true },
  { path: "/api/organisations/[slug]/members", label: "Workspace members", access: "authenticated", dynamic: true },
  { path: "/api/organisations/[slug]/members/[identityId]", label: "One member", access: "authenticated", dynamic: true },
  { path: "/api/organisations/[slug]/invites", label: "Create an invitation", access: "authenticated", dynamic: true },
  { path: "/api/organisations/[slug]/invites/[invitationId]", label: "Revoke an invitation", access: "authenticated", dynamic: true },
  { path: "/api/organisations/[slug]/archive", label: "Archive an organisation", access: "authenticated", dynamic: true },
  { path: "/api/invites/accept", label: "Accept an invitation", access: "authenticated" },

  /*
   * The account area.
   *
   * These belong to the person, not to an organisation, so they are
   * reachable by a session that names no organisation at all: somebody
   * who has signed up but has not joined an organisation yet still has
   * to be able to read its address, list its sessions and delete it.
   *
   * They are registered as "authenticated" rather than "staff" for the
   * same reason the platform area is: the session's organisation is not
   * what decides whether a person may manage their own account.
   */
  { path: "/api/account/email", label: "Change your email address", access: "authenticated" },
  { path: "/api/account/email/confirm", label: "Confirm an email change", access: "authenticated" },
  { path: "/api/account/sessions", label: "Your sessions", access: "authenticated" },
  { path: "/api/account/leave", label: "Leave an organisation", access: "authenticated" },
  { path: "/api/account/delete", label: "Delete your account", access: "authenticated" },
  { path: "/api/account/delete/reauth", label: "Re-authenticate before account deletion", access: "authenticated" },
  { path: "/api/account/delete/confirm", label: "Confirm Auth0 account deletion", access: "authenticated" },
  { path: "/api/subscriptions/renew", label: "Renew a subscription", access: "authenticated" },
  { path: "/api/network/test", label: "Equipment connectivity test", access: "authenticated" },
  { path: "/api/settings/mpesa", label: "M-Pesa credentials", access: "authenticated" },
  { path: "/api/settings/support", label: "Support policy", access: "authenticated" },
  { path: "/api/settings/access", label: "Guest and rogue device policy", access: "authenticated" },
  { path: "/api/settings", label: "Operator settings", access: "authenticated" },
  { path: "/api/settings/backup", label: "Backup and export", access: "authenticated" },
  { path: "/api/trial/check", label: "Trial expiry check", access: "authenticated" },
  // The worker authenticates its own bearer CRON_SECRET (or staff session).
  // Mark it public here so middleware does not reject scheduler requests
  // before the route handler can validate the bearer token.
  { path: "/api/jobs/run", label: "Worker tick", access: "public" },
  { path: "/api/analytics/overview", label: "Overview analytics", access: "authenticated" },
  { path: "/api/arrears", label: "Invoice ageing", access: "authenticated" },
  { path: "/api/profitability", label: "Plan economics", access: "authenticated" },
  { path: "/api/provisioning", label: "Provisioning health", access: "authenticated" },
  { path: "/api/reconciliation", label: "Payment reconciliation", access: "authenticated" },
  { path: "/api/vouchers", label: "Voucher batch", access: "authenticated" },
  { path: "/api/vouchers/redeem", label: "Redeem a voucher", access: "public" },
  { path: "/api/vouchers/stats", label: "Voucher sales", access: "authenticated" },
  { path: "/api/vouchers/print", label: "Voucher sheet", access: "authenticated" },
  { path: "/api/plans/[id]", label: "Change a package", access: "authenticated", dynamic: true },
  { path: "/api/customers/notes", label: "Add a customer note", access: "authenticated" },
  { path: "/api/work-orders", label: "Work orders", access: "authenticated" },
  { path: "/api/work-orders/[id]", label: "Work order actions", access: "authenticated", dynamic: true },
  { path: "/api/automation/jobs/[id]", label: "Queue job actions", access: "authenticated", dynamic: true },
  { path: "/api/integrations/api-keys", label: "API keys", access: "authenticated" },
  { path: "/api/integrations/webhooks", label: "Webhook endpoints", access: "authenticated" },
  { path: "/api/integrations/webhooks/deliveries/[id]", label: "Redeliver a webhook", access: "authenticated", dynamic: true },
  { path: "/api/reports/export", label: "Report export", access: "authenticated" },
  { path: "/api/equipment", label: "Equipment register", access: "authenticated" },
  { path: "/api/equipment/[id]", label: "One piece of equipment", access: "authenticated", dynamic: true },
  { path: "/api/equipment/[id]/movements", label: "Equipment movements", access: "authenticated", dynamic: true },
  { path: "/api/hotspot/[tenant]/connect", label: "Connect on the hotspot portal", access: "public", dynamic: true },
  { path: "/api/hotspot/[tenant]/usage", label: "The customer's own usage", access: "public", dynamic: true },
  { path: "/api/network/accounts", label: "Router access accounts", access: "authenticated" },
  { path: "/api/access-accounts", label: "Create an access account", access: "authenticated" },
  { path: "/api/access-accounts/[id]", label: "Access account actions", access: "authenticated", dynamic: true },
  { path: "/api/portal/request-otp", label: "Portal PIN request", access: "public" },
  { path: "/api/portal/verify", label: "Portal PIN verification", access: "public" },
  { path: "/api/portal/pay", label: "Portal M-Pesa payment", access: "public" },
  { path: "/api/portal/topup", label: "Portal top-up", access: "public" },
  { path: "/api/portal/tickets", label: "Portal support request", access: "public" },
  { path: "/api/portal/messages", label: "Portal messages", access: "public" },
  { path: "/api/dashboard/messages", label: "Operator message reply", access: "authenticated" },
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
  "Dashboard",
  "Users",
  "Plans",
  "Router Settings",
  "Communication",
  "Payments",
  "Reports",
  "System Config",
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
