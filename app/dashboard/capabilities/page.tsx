import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { Card, PageHeader, Badge } from "@/components/ui";

export const dynamic = "force-dynamic";

/**
 * The capability map.
 *
 * This page used to be six honest placeholders — six cards that said a
 * thing was coming and led nowhere. Every one of them is now a working
 * screen over real rows, and this page is the index of them.
 *
 * Each entry says what the screen does and which tables it reads. The
 * second line is the point of it: "reads: …" is a claim that can be
 * checked, and it is the difference between a capability that exists and a
 * capability that is described.
 */
const capabilities = [
  {
    title: "Customer CRM timeline",
    area: "Customers",
    href: "/dashboard/customers",
    description:
      "One customer's whole history in one chronological list: contacts, service changes, tickets, payments, network sessions and the notes the last person wrote down.",
    reads: "customers, subscriptions, tickets, payment_intents, payment_events, network_session_logs, notifications, audit_logs",
  },
  {
    title: "Field work orders",
    area: "Operations",
    href: "/dashboard/work-orders",
    description:
      "Installations and repairs raised against a subscriber, assigned to a technician, moved through their states and closed — with the visit written back onto the subscriber's record.",
    reads: "technician_jobs, subscriptions, customers, staff_users",
  },
  {
    title: "Advanced automation",
    area: "System",
    href: "/dashboard/automation",
    description:
      "The platform's own background work, as it is: what is queued, what is running, what failed, and how many times each job has been retried. A failed job can be re-queued, and any job can be run on the spot.",
    reads: "job_queue, and the recurring plan and handler registry the worker runs",
  },
  {
    title: "Warehouse and inventory",
    area: "Inventory",
    href: "/dashboard/inventory",
    description:
      "What is on the shelf, what is out with a customer, and the movement history behind both. The equipment register itself is a separate screen.",
    reads: "equipment, equipment_movements, customers, staff_users",
  },
  {
    title: "API and webhook management",
    area: "System",
    href: "/dashboard/integrations",
    description:
      "Scoped API keys, webhook destinations, the subscribed events, the delivery attempts with their response codes, and the signing scheme — with the secret shown once, when it is created.",
    reads: "api_keys, webhook_endpoints, webhook_deliveries",
  },
  {
    title: "Advanced reporting",
    area: "Reports",
    href: "/dashboard/reports",
    description:
      "Cohorts, retention, plan economics, network utilisation, what the cap is worth and whether the dunning recovered the money — with every table exportable as a file.",
    reads: "subscriptions, invoices, payments, usage_rollups, network_session_logs, dunning_actions",
  },
];

export default async function CapabilitiesPage() {
  await requireStaff("/dashboard/capabilities");

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        title="Capability map"
        description="Every screen in the console, and the rows behind it."
      />

      <Card
        className="border-emerald-300/20 bg-emerald-300/[0.04]"
        bodyClassName="px-6 py-6 sm:px-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Badge value="active">Live today</Badge>
            <h2 className="mt-3 text-xl font-semibold text-zinc-50">
              Billing, subscribers, support, RADIUS, MikroTik, provisioning — and
              the six surfaces below
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">
              These workflows use the production database and APIs. The
              surfaces below read real rows and write real changes; there are
              no mock counts and no pretend integrations.
            </p>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {capabilities.map((capability) => (
          <Card
            key={capability.href}
            title={capability.title}
            description={capability.area}
            action={
              <Link
                href={capability.href}
                className="shrink-0 rounded-panel border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[12.5px] font-medium text-zinc-300 transition-colors hover:border-emerald-500/40 hover:text-emerald-400"
              >
                Open
              </Link>
            }
          >
            <p className="text-[13px] leading-relaxed text-zinc-400">
              {capability.description}
            </p>
            <p className="mt-3 truncate font-mono text-[11.5px] text-zinc-600">
              reads: {capability.reads}
            </p>
          </Card>
        ))}
      </div>
    </div>
  );
}
