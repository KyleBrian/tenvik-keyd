import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { ROUTES, type StaffRole } from "@/lib/routes";
import { FEATURES } from "@/lib/console/features";

export const dynamic = "force-dynamic";

type Result = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  href: string;
};

type SearchableTable = { table_name: string; columns: string[] };

const TABLE_LABELS: Record<string, string> = {
  customer_devices: "Customer device", ledger_accounts: "Ledger account", journal_entries: "Journal entry",
  journal_lines: "Journal line", payment_events: "Payment event", payment_allocations: "Payment allocation",
  usage_rollups: "Usage record", job_queue: "Background job", fiscal_periods: "Fiscal period",
  portal_messages: "Portal message", voucher_batches: "Voucher batch", ip_pools: "IP pool",
  notifications: "Notification", etims_configs: "eTIMS configuration", portal_sessions: "Portal session",
  radius_provisions: "RADIUS provision", fair_use_enforcement_states: "Fair-use state", dunning_actions: "Collection action",
  leads: "Lead", network_session_logs: "Network session", usage_counter_samples: "Usage sample",
  audit_logs: "Audit event", refunds: "Refund", credit_notes: "Credit note", tax_rates: "Tax rate",
  price_list_versions: "Price list", router_health: "Router health", ip_allocations: "IP allocation",
  equipment_movements: "Equipment movement", discovered_devices: "Discovered device", discovery_jobs: "Discovery job",
  site_collectors: "Site collector", network_connectors: "Network connector", router_connector_bindings: "Router binding",
  network_connector_operations: "Network operation", agents: "Agent", agent_sales: "Agent sale",
  usage_alerts: "Usage alert", notification_templates: "Notification template",
  webhook_deliveries: "Webhook delivery", webhook_endpoints: "Webhook endpoint",
};

const TABLE_HREFS: Record<string, string> = {
  customers: "/dashboard/customers", subscriptions: "/dashboard/subscribers", plans: "/dashboard/plans",
  sites: "/dashboard/sites", staff_users: "/workspaces", invoices: "/dashboard/billing",
  payment_intents: "/dashboard/billing", payment_events: "/dashboard/billing", payment_allocations: "/dashboard/billing",
  tickets: "/dashboard/tickets", technician_jobs: "/dashboard/work-orders", nas_devices: "/dashboard/network",
  equipment: "/dashboard/equipment", vouchers: "/dashboard/vouchers", customer_devices: "/dashboard/subscribers",
  voucher_batches: "/dashboard/vouchers", ip_pools: "/dashboard/network-operations", ip_allocations: "/dashboard/network-operations",
  usage_rollups: "/dashboard/usage", usage_counter_samples: "/dashboard/usage", network_session_logs: "/dashboard/usage",
  fair_use_enforcement_states: "/dashboard/usage", usage_alerts: "/dashboard/usage", discovered_devices: "/dashboard/network",
  discovery_jobs: "/dashboard/network", site_collectors: "/dashboard/network", network_connectors: "/dashboard/network",
  router_connector_bindings: "/dashboard/network", network_connector_operations: "/dashboard/network",
  router_health: "/dashboard/network", equipment_movements: "/dashboard/equipment", leads: "/dashboard/customers",
  agents: "/dashboard/customers", agent_sales: "/dashboard/billing", refunds: "/dashboard/billing",
  credit_notes: "/dashboard/billing", dunning_actions: "/dashboard/billing", portal_messages: "/dashboard/messages",
  notifications: "/dashboard/messages", notification_templates: "/dashboard/settings", audit_logs: "/dashboard/settings",
  api_keys: "/dashboard/integrations", webhook_endpoints: "/dashboard/settings", webhook_deliveries: "/dashboard/settings",
};

function quoteIdentifier(value: string) {
  return '"' + value.replace(/"/g, '""') + '"';
}

function humanize(value: string) {
  return value.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function logSearchFailure(cause: unknown, stage: string, query: string) {
  const error = cause instanceof Error ? cause : new Error("Unknown search failure");
  let message = error.message;
  for (const term of new Set([query, ...query.split(/\s+/)].filter((value) => value.length >= 2))) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    message = message.replace(new RegExp(escaped, "gi"), "[redacted]");
  }
  const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
  console.error("[api/search] Workspace search failed", {
    stage,
    name: error.name,
    code,
    message: message.slice(0, 500),
  });
}

function matchesTerms(query: string, value: string): boolean {
  const searchable = value.toLowerCase();
  const words = searchable.split(/[^a-z0-9]+/).filter(Boolean);
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((term) => {
    const singular = term.length > 3 && term.endsWith("s") ? term.slice(0, -1) : term;
    return searchable.includes(term) || words.some((word) => word.startsWith(singular));
  });
}

function searchPages(query: string, role: StaffRole): Result[] {
  const pages = ROUTES.filter((route) =>
    route.access !== "public" &&
    !route.dynamic &&
    !route.label.startsWith("Legacy") &&
    (!route.roles || route.roles.includes(role))
  )
    .map((route) => ({
      id: route.path,
      kind: route.hidden ? "Tool" : "Page",
      title: route.label,
      detail: [route.group, route.description].filter(Boolean).join(" · ") || route.path,
      href: route.path,
    }));

  const features = FEATURES.flatMap((feature) => {
    if (!feature.href) return [];
    const route = ROUTES.find((entry) => entry.path === feature.href);
    if (route?.roles && !route.roles.includes(role)) return [];
    if (route?.access === "public" && !feature.href.startsWith("/portal/")) return [];
    return [{
      id: feature.id,
      kind: "Feature",
      title: feature.name,
      detail: [feature.category, feature.status, feature.summary].join(" · "),
      href: feature.href,
    }];
  });

  const settings = role === "admin" || role === "manager"
    ? [
        ["mpesa", "M-Pesa settings", "Paybill, till, callback and payment setup"],
        ["webhooks", "Webhook settings", "Secure event delivery and delivery attempts"],
        ["support", "Support settings", "Ticket response targets, routing and messages"],
        ["fair-use", "Fair-use settings", "Usage thresholds and enforcement policy"],
        ["guest-access", "Guest and rogue device settings", "Guest access profiles and device policy"],
        ["airtel", "Airtel Money settings", "Airtel wallet payment setup"],
        ["radius-server", "RADIUS server settings", "The server routers authenticate against"],
        ["readiness", "Platform readiness settings", "Workspace setup and configuration status"],
      ].map(([id, title, detail]) => ({
        id,
        kind: "Setting",
        title,
        detail,
        href: "/dashboard/settings",
      }))
    : [];

  return [...pages, ...features, ...settings].filter((result) =>
    matchesTerms(query, [result.title, result.detail, result.href].join(" "))
  );
}

async function searchRemainingWorkspaceData(tx: Prisma.TransactionClient, tenantId: string, query: string): Promise<Result[]> {
  const terms = query.split(/\s+/).filter(Boolean);
  // Discover tenant-owned tables and text columns so newly added workspace
  // models are searchable without maintaining a second incomplete registry.
  const tables = await tx.$queryRawUnsafe<SearchableTable[]>(
    "SELECT c.table_name::text AS table_name, array_agg(c.column_name::text ORDER BY c.ordinal_position) AS columns " +
    "FROM information_schema.columns c JOIN information_schema.tables t " +
    "ON t.table_schema = c.table_schema AND t.table_name = c.table_name " +
    "WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' " +
    "AND c.data_type IN ('text', 'character varying', 'character', 'smallint', 'integer', 'bigint', 'numeric', 'real', 'double precision', 'boolean', 'uuid', 'date', 'time without time zone', 'timestamp without time zone', 'timestamp with time zone', 'json', 'jsonb', 'ARRAY') " +
    "AND c.column_name !~* '(secret|password|token|hash|credential|cipher|private|signature|otp|passkey|consumer_key|api_key|access_key|refresh_key|salt|nonce|authorization)' AND c.table_name <> 'tenant_settings' " +
    "GROUP BY c.table_name HAVING bool_or(c.column_name = 'tenant_id') AND bool_or(c.column_name = 'id')"
  );
  const branches = tables.map((table) => {
    const columns = table.columns.filter((column) => column !== "tenant_id" && column !== "id");
    if (!columns.length) return null;
    const termPredicates = terms.map((_, index) =>
      "(" + columns.map((column) => quoteIdentifier(column) + "::text ILIKE $" + (index + 2)).join(" OR ") + ")"
    );
    const predicates = termPredicates.join(" AND ");
    const titleColumn = ["name", "full_name", "title", "subject", "reference", "number", "code", "username", "email", "phone", "slug"]
      .find((candidate) => columns.includes(candidate));
    const title = titleColumn
      ? "COALESCE(NULLIF(" + quoteIdentifier(titleColumn) + "::text, ''), " + quoteIdentifier("id") + "::text)"
      : quoteIdentifier("id") + "::text";
    const details = columns.map((column) =>
      "CASE WHEN (" + terms.map((_, index) =>
        quoteIdentifier(column) + "::text ILIKE $" + (index + 2)
      ).join(" OR ") + ") THEN 'Matched field: " + column.replace(/'/g, "''") + "' END"
    ).join(", ");
    return "(SELECT " + quoteIdentifier("id") + "::text AS id, '" + table.table_name.replace(/'/g, "''") +
      "'::text AS table_name, " + title + " AS title, left(concat_ws(' · ', " + details +
      "), 180) AS detail FROM " + quoteIdentifier("public") + "." + quoteIdentifier(table.table_name) +
      " WHERE " + quoteIdentifier("tenant_id") + "::text = $1 AND (" + predicates + ") LIMIT 3)";
  }).filter((branch): branch is string => Boolean(branch));
  if (!branches.length) return [];
  const rows = await tx.$queryRawUnsafe<Array<{ id: string; table_name: string; title: string; detail: string }>>(
    branches.join(" UNION ALL "), tenantId, ...terms.map((term) => "%" + term + "%")
  );
  return rows.map((row) => ({
    id: row.id,
    kind: TABLE_LABELS[row.table_name] ?? humanize(row.table_name.replace(/s$/, "")),
    title: row.title || humanize(row.table_name),
    detail: row.detail || humanize(row.table_name),
    href: TABLE_HREFS[row.table_name] ?? "/dashboard",
  }));
}

export async function GET(request: NextRequest) {
  const session = await apiStaff();
  if (!session) return NextResponse.json({ error: "unauthorised" }, { status: 401 });

  const query = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  if (query.length < 2) return NextResponse.json({ results: [] });

  const contains = { contains: query, mode: "insensitive" as const };

  let stage = "tenant record queries";
  try {
    const results = await withTenant(session.tenantId, async (tx) => {
      const [
        customers,
        subscribers,
        plans,
        sites,
        staff,
        invoices,
        payments,
        tickets,
        jobs,
        routers,
        equipment,
        vouchers,
      ] = await Promise.all([
        tx.customer.findMany({
          where: {
            tenantId: session.tenantId,
            OR: [
              { fullName: contains },
              { firstName: contains },
              { lastName: contains },
              { accountNumber: contains },
              { phone: contains },
              { email: contains },
              { location: contains },
            ],
          },
          take: 5,
          orderBy: { fullName: "asc" },
          select: { id: true, fullName: true, accountNumber: true, phone: true, email: true },
        }),
        tx.subscription.findMany({
          where: {
            tenantId: session.tenantId,
            OR: [
              { radiusUsername: contains },
              { macAddress: contains },
              { customer: { is: { fullName: contains } } },
              { customer: { is: { firstName: contains } } },
              { customer: { is: { lastName: contains } } },
              { customer: { is: { accountNumber: contains } } },
              { customer: { is: { phone: contains } } },
              { customer: { is: { email: contains } } },
              { customer: { is: { location: contains } } },
            ],
          },
          take: 6,
          orderBy: { updatedAt: "desc" },
          select: {
            id: true,
            radiusUsername: true,
            accessType: true,
            status: true,
            macAddress: true,
            customer: { select: { fullName: true, accountNumber: true } },
            plan: { select: { name: true } },
          },
        }),
        tx.plan.findMany({
          where: { tenantId: session.tenantId, OR: [{ name: contains }, { slug: contains }, { description: contains }] },
          take: 4,
          orderBy: { name: "asc" },
          select: { id: true, name: true, slug: true },
        }),
        tx.site.findMany({
          where: { tenantId: session.tenantId, OR: [{ name: contains }, { code: contains }, { address: contains }, { region: contains }] },
          take: 4,
          orderBy: { name: "asc" },
          select: { id: true, name: true, code: true, region: true },
        }),
        tx.staffUser.findMany({
          where: { tenantId: session.tenantId, OR: [{ fullName: contains }, { email: contains }, { phone: contains }] },
          take: 4,
          orderBy: { fullName: "asc" },
          select: { id: true, fullName: true, email: true, role: true },
        }),
        tx.invoice.findMany({
          where: { tenantId: session.tenantId, number: contains },
          take: 4,
          orderBy: { issuedAt: "desc" },
          select: { id: true, number: true, status: true, customer: { select: { fullName: true } } },
        }),
        tx.paymentIntent.findMany({
          where: {
            tenantId: session.tenantId,
            OR: [
              { mpesaReceiptNumber: contains },
              { checkoutRequestId: contains },
              { merchantRequestId: contains },
              { phone: contains },
            ],
          },
          take: 4,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            mpesaReceiptNumber: true,
            checkoutRequestId: true,
            status: true,
            customer: { select: { fullName: true } },
          },
        }),
        tx.ticket.findMany({
          where: { tenantId: session.tenantId, OR: [{ reference: contains }, { subject: contains }, { description: contains }] },
          take: 4,
          orderBy: { updatedAt: "desc" },
          select: { id: true, reference: true, subject: true, status: true },
        }),
        tx.technicianJob.findMany({
          where: { tenantId: session.tenantId, OR: [{ reference: contains }, { kind: contains }, { notes: contains }] },
          take: 4,
          orderBy: { createdAt: "desc" },
          select: { id: true, reference: true, kind: true, status: true, customer: { select: { fullName: true } } },
        }),
        tx.nasDevice.findMany({
          where: {
            tenantId: session.tenantId,
            OR: [
              { name: contains },
              { nasName: contains },
              { shortName: contains },
              { ipAddress: contains },
              { macAddress: contains },
              { serialNumber: contains },
              { model: contains },
              { routerIdentity: contains },
            ],
          },
          take: 4,
          orderBy: { name: "asc" },
          select: { id: true, name: true, ipAddress: true, healthStatus: true },
        }),
        tx.equipment.findMany({
          where: { tenantId: session.tenantId, OR: [{ name: contains }, { serialNumber: contains }, { vendor: contains }, { model: contains }, { ipAddress: contains }] },
          take: 4,
          orderBy: { name: "asc" },
          select: { id: true, name: true, category: true, status: true },
        }),
        tx.voucher.findMany({
          where: { tenantId: session.tenantId, OR: [{ code: contains }, { radiusUsername: contains }] },
          take: 4,
          orderBy: { createdAt: "desc" },
          select: { id: true, code: true, radiusUsername: true, status: true, accessType: true },
        }),
      ]);

      const mapped: Result[] = [
        ...subscribers.map((row) => ({
          id: row.id,
          kind: row.accessType === "hotspot" ? "Hotspot user" : "PPPoE user",
          title: row.customer.fullName,
          detail: [row.customer.accountNumber, row.radiusUsername, row.plan.name, row.status, row.macAddress].filter(Boolean).join(" · "),
          href: "/dashboard/subscribers/" + row.id,
        })),
        ...customers.map((row) => ({
          id: row.id,
          kind: "Customer",
          title: row.fullName,
          detail: [row.accountNumber, row.phone, row.email].filter(Boolean).join(" · "),
          href: "/dashboard/customers?customer=" + row.id,
        })),
        ...plans.map((row) => ({ id: row.id, kind: "Plan", title: row.name, detail: row.slug, href: "/dashboard/plans" })),
        ...sites.map((row) => ({ id: row.id, kind: "Site", title: row.name, detail: [row.code, row.region].filter(Boolean).join(" · "), href: "/dashboard/sites" })),
        ...staff.map((row) => ({ id: row.id, kind: "Team", title: row.fullName, detail: [row.email, row.role].filter(Boolean).join(" · "), href: "/workspaces" })),
        ...invoices.map((row) => ({ id: row.id, kind: "Invoice", title: row.number, detail: [row.customer.fullName, row.status].join(" · "), href: "/dashboard/billing" })),
        ...payments.map((row) => ({
          id: row.id,
          kind: "Payment",
          title: row.mpesaReceiptNumber ?? row.checkoutRequestId ?? "Payment",
          detail: [row.customer.fullName, row.status].join(" · "),
          href: "/dashboard/billing",
        })),
        ...tickets.map((row) => ({ id: row.id, kind: "Ticket", title: row.reference + " · " + row.subject, detail: row.status, href: "/dashboard/tickets" })),
        ...jobs.map((row) => ({ id: row.id, kind: "Work order", title: row.reference + " · " + row.kind, detail: [row.customer?.fullName, row.status].filter(Boolean).join(" · "), href: "/dashboard/work-orders" })),
        ...routers.map((row) => ({ id: row.id, kind: "Router", title: row.name, detail: [row.ipAddress, row.healthStatus].filter(Boolean).join(" · "), href: "/dashboard/network" })),
        ...equipment.map((row) => ({ id: row.id, kind: "Equipment", title: row.name, detail: [row.category, row.status].join(" · "), href: "/dashboard/equipment" })),
        ...vouchers.map((row) => ({ id: row.id, kind: "Voucher", title: row.code, detail: [row.radiusUsername, row.accessType, row.status].join(" · "), href: "/dashboard/vouchers" })),
      ];
      const knownIds = new Set(mapped.map((row) => row.id));
      stage = "workspace-wide data scan";
      const additional = await searchRemainingWorkspaceData(tx, session.tenantId, query);
      const pages = searchPages(query, session.role);
      return [...mapped.slice(0, 30), ...pages, ...mapped.slice(30), ...additional.filter((row) => !knownIds.has(row.id))].slice(0, 50);
    });

    return NextResponse.json({ results });
  } catch (cause) {
    logSearchFailure(cause, stage, query);
    return NextResponse.json(
      { error: "search_unavailable", message: "Workspace search is temporarily unavailable." },
      { status: 500 },
    );
  }
}
