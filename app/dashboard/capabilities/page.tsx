import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

const capabilities = [
  {
    title: "Customer timeline",
    area: "Customers",
    href: "/dashboard/customers",
    description:
      "One customer's whole history in one list: contacts, service changes, tickets, payments, sessions and notes.",
  },
  {
    title: "Field work orders",
    area: "Operations",
    href: "/dashboard/work-orders",
    description:
      "Installations and repairs raised against a subscriber, assigned to a technician, moved through states and closed.",
  },
  {
    title: "Background jobs",
    area: "System",
    href: "/dashboard/automation",
    description:
      "What is queued, running, failed and retried. Re-queue a failed job or run any job on the spot.",
  },
  {
    title: "Warehouse and inventory",
    area: "Inventory",
    href: "/dashboard/inventory",
    description:
      "What is on the shelf, what is with a customer, and the movement history behind both.",
  },
  {
    title: "API and webhooks",
    area: "System",
    href: "/dashboard/integrations",
    description:
      "Scoped API keys, webhook destinations, subscribed events, delivery attempts and signing scheme.",
  },
  {
    title: "Advanced reporting",
    area: "Reports",
    href: "/dashboard/reports",
    description:
      "Cohorts, retention, plan economics, network utilisation, cap value and dunning recovery. Exportable.",
  },
];

export default async function CapabilitiesPage() {
  await requireStaff("/dashboard/capabilities");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Capabilities"
        description="What the platform can do today."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {capabilities.map((capability) => (
          <Link
            key={capability.href}
            href={capability.href}
            className="group rounded-panel border border-zinc-800 bg-zinc-900 p-4 transition hover:border-emerald-500/40"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-zinc-100 group-hover:text-emerald-400">
                {capability.title}
              </span>
              <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                {capability.area}
              </span>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-zinc-400">
              {capability.description}
            </p>
          </Link>
        ))}
      </div>
    </div>
  );
}