import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { can } from "@/lib/routes";
import { Card, PageHeader, Badge } from "@/components/ui";

export const dynamic = "force-dynamic";

const steps = [
  { number: "01", title: "Set the platform connection", description: "Confirm tenant defaults, billing rules, and the RADIUS endpoint before a router is touched.", href: "/dashboard/settings", label: "Open settings", action: "manageSettings" as const, owner: "Foundation" },
  { number: "02", title: "Connect and verify MikroTik", description: "Scan, register, apply, and verify the router without hiding which step failed.", href: "/dashboard/network", label: "Open network", action: "manageNetwork" as const, owner: "Network" },
  { number: "03", title: "Create the plans you sell", description: "Map price, speed, service type, and RADIUS group before provisioning a customer.", href: "/dashboard/plans", label: "Create plans", action: "managePlans" as const, owner: "Commercial" },
  { number: "04", title: "Add the first subscriber", description: "Create the customer, choose a plan, and start a trial or paid subscription.", href: "/dashboard/subscribers/new", label: "Add subscriber", action: "manageSubscribers" as const, owner: "Customers" },
  { number: "05", title: "Run a real connectivity test", description: "Confirm the first account can authenticate and that the router reports the live session back.", href: "/dashboard/network", label: "Run network test", action: "manageNetwork" as const, owner: "Verification" },
];

export default async function SetupPage() {
  const session = await requireStaff("/dashboard/setup");
  const availableSteps = steps.filter((step) => can(session.role, step.action));
  return <div className="flex flex-col gap-7">
    <PageHeader title="Setup that ends in a working service" description="Follow the dependency order. Each step points to the real operator surface and has a clear definition of done." />

    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.7fr)]">
      <Card className="border-emerald-300/20 bg-emerald-300/[0.04]" bodyClassName="px-6 py-7 sm:px-8">
        <Badge value="active">Recommended path</Badge>
        <h2 className="mt-4 max-w-2xl text-2xl font-semibold tracking-tight text-zinc-50">From an empty account to your first verified subscriber.</h2>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-400">Tenvik treats MikroTik as part of the service lifecycle, not a separate integration page. Configure the platform, wire the router, define the product, then prove the complete path with a real subscriber.</p>
      </Card>
      <Card title="Definition of done" description="A setup is complete when these are true."><ul className="flex flex-col gap-3 text-sm text-zinc-400"><li className="flex gap-3"><span className="text-emerald-300">01</span><span>Router shows verified wiring.</span></li><li className="flex gap-3"><span className="text-emerald-300">02</span><span>Plan has a RADIUS group.</span></li><li className="flex gap-3"><span className="text-emerald-300">03</span><span>Subscriber authenticates successfully.</span></li></ul></Card>
    </section>

    <section className="flex flex-col gap-3" aria-label="Setup steps">
      {availableSteps.map((step, index) => <Card key={step.number} className="overflow-visible" bodyClassName="p-0">
        <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-6">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl border border-emerald-300/20 bg-emerald-300/[0.08] font-mono text-sm text-emerald-200">{step.number}</div>
          <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h2 className="text-base font-semibold text-zinc-100">{step.title}</h2><Badge value="unknown">{step.owner}</Badge></div><p className="mt-1.5 max-w-3xl text-sm leading-6 text-zinc-500">{step.description}</p></div>
          <Link href={step.href} className="inline-flex shrink-0 justify-center rounded-xl bg-emerald-400 px-4 py-2.5 text-sm font-semibold text-[#10201b] transition hover:bg-emerald-300">{step.label} <span aria-hidden className="ml-2">→</span></Link>
        </div>
        {index < availableSteps.length - 1 && <div className="hidden h-3 border-l border-dashed border-emerald-300/20 sm:ml-[41px] sm:block" aria-hidden />}
      </Card>)}
    </section>

    <div className="grid gap-4 lg:grid-cols-2"><Card title="What Apply changes" description="The operation is explicit and auditable."><ul className="flex flex-col gap-2 text-sm leading-6 text-zinc-400"><li>RADIUS client address and shared secret.</li><li>PPPoE and hotspot authentication through RADIUS.</li><li>CoA access so Tenvik can throttle or disconnect live sessions.</li></ul><Link href="/dashboard/network" className="mt-5 inline-flex text-sm font-medium text-emerald-300 hover:text-white">Review MikroTik checks →</Link></Card><Card title="When something fails" description="Do not guess which layer is broken."><ul className="flex flex-col gap-2 text-sm leading-6 text-zinc-400"><li>Use Verify for read-only router wiring checks.</li><li>Confirm the RADIUS and CoA ports are reachable.</li><li>Use the action centre for billing, subscriber, and support blockers.</li></ul><Link href="/dashboard/attention" className="mt-5 inline-flex text-sm font-medium text-emerald-300 hover:text-white">Open action centre →</Link></Card></div>
  </div>;
}
