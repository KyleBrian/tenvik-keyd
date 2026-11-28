import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { can } from "@/lib/routes";
import { Card, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

const steps = [
  {
    number: "01",
    title: "Set the platform connection",
    description:
      "Save the RADIUS server address and your billing defaults before connecting a router.",
    href: "/dashboard/settings",
    label: "Open configuration",
    action: "manageSettings" as const,
  },
  {
    number: "02",
    title: "Connect your MikroTik",
    description:
      "Register the router, apply the RADIUS client settings, then run a read-only verification check.",
    href: "/dashboard/network",
    label: "Connect MikroTik",
    action: "manageNetwork" as const,
  },
  {
    number: "03",
    title: "Create the plans you sell",
    description:
      "Add speed, price and RADIUS group details so Tenvik can provision the right access.",
    href: "/dashboard/plans",
    label: "Create plans",
    action: "managePlans" as const,
  },
  {
    number: "04",
    title: "Add your first subscriber",
    description:
      "Create the customer, choose a plan and start a trial or paid subscription.",
    href: "/dashboard/subscribers/new",
    label: "Add subscriber",
    action: "manageSubscribers" as const,
  },
];

export default async function SetupPage() {
  const session = await requireStaff("/dashboard/setup");
  const availableSteps = steps.filter((step) => can(session.role, step.action));

  return (
    <>
      <PageHeader
        title="Setup guide"
        description="One clear path from an empty account to a working MikroTik-backed ISP."
      />

      <div className="mb-6 rounded-panel border border-emerald-500/20 bg-emerald-500/5 p-5 sm:p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-400">
          Start here
        </p>
        <h2 className="mt-2 text-xl font-semibold text-zinc-100">
          Configure the platform in this order.
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">
          Do not jump between pages. The router is not configured from the public
          Integrations page: everything that changes your organisation lives in
          this signed-in setup guide and the linked operator pages below.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {availableSteps.map((step) => (
          <Card key={step.number} title={`${step.number} — ${step.title}`}>
            <p className="text-sm leading-6 text-zinc-400">{step.description}</p>
            <Link
              href={step.href}
              className="mt-5 inline-flex rounded-panel bg-emerald-500 px-3 py-2 text-sm font-medium text-zinc-950 transition hover:bg-emerald-400"
            >
              {step.label}
            </Link>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card title="What MikroTik Apply configures">
          <ul className="space-y-2 text-sm leading-6 text-zinc-400">
            <li>RADIUS client address and shared secret.</li>
            <li>PPPoE and hotspot authentication through RADIUS.</li>
            <li>CoA access so Tenvik can throttle or disconnect live sessions.</li>
          </ul>
          <Link
            href="/dashboard/network"
            className="mt-4 inline-flex text-sm text-emerald-400 hover:text-emerald-400"
          >
            Open MikroTik setup →
          </Link>
        </Card>

        <Card title="If something does not work">
          <ul className="space-y-2 text-sm leading-6 text-zinc-400">
            <li>Use Network → Verify to check wiring without changing the router.</li>
            <li>Use Settings to confirm the RADIUS server address.</li>
            <li>Check that the router can reach the RADIUS and CoA ports.</li>
          </ul>
          <Link
            href="/dashboard/network"
            className="mt-4 inline-flex text-sm text-emerald-400 hover:text-emerald-400"
          >
            Open network checks →
          </Link>
        </Card>
      </div>
    </>
  );
}
