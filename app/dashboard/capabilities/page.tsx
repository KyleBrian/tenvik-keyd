import { requireStaff } from "@/lib/auth";
import { Card, PageHeader, Badge } from "@/components/ui";
import { ComingSoon } from "@/components/coming-soon";

export const dynamic = "force-dynamic";

const capabilities = [
  { title: "Customer CRM timeline", area: "Customers", description: "A unified history of contacts, service changes, notes, payments, and network events is being connected to the subscriber workspace.", status: "Planned" },
  { title: "Field work orders", area: "Operations", description: "Assign installations and repairs, track technician progress, and close the loop against the subscriber record.", status: "Planned" },
  { title: "Advanced automation", area: "System", description: "Scheduled billing, provisioning retries, notifications, and operational workflows will live here once their audit trail is complete.", status: "Planned" },
  { title: "Warehouse and inventory", area: "Inventory", description: "Track equipment, serial numbers, stock movements, and assignments without inventing records that are not yet backed by the database.", status: "Planned" },
  { title: "API and webhook management", area: "System", description: "Manage scoped API keys, webhook destinations, delivery attempts, and signatures from one auditable surface.", status: "Planned" },
  { title: "Advanced reporting", area: "Reports", description: "Cohorts, retention, plan economics, network utilization, and exports are being built on verified source queries.", status: "Planned" },
];

export default async function CapabilitiesPage() {
  await requireStaff("/dashboard/capabilities");
  return <div className="flex flex-col gap-7"><PageHeader title="Capability map" description="A transparent view of what is live, what is being connected, and where Tenvik is headed." /><Card className="border-emerald-300/20 bg-emerald-300/[0.04]" bodyClassName="px-6 py-6 sm:px-8"><div className="flex flex-wrap items-center justify-between gap-4"><div><Badge value="active">Live today</Badge><h2 className="mt-3 text-xl font-semibold text-zinc-50">Billing, subscribers, support, RADIUS, MikroTik, and provisioning</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-400">These workflows use the production database and APIs. Coming-soon surfaces below are intentionally honest: no mock counts, no pretend integrations, and no dead-end buttons.</p></div></div></Card><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{capabilities.map((capability) => <ComingSoon key={capability.title} area={capability.area} title={capability.title} description={capability.description} />)}</div></div>;
}
