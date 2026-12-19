import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { InvoicesSection } from "@/components/billing/invoices-section";
import { PaymentsSection } from "@/components/billing/payments-section";
import { ArrearsSection } from "@/components/billing/arrears-section";
import { PlanEconomicsSection } from "@/components/billing/plan-economics-section";

export const dynamic = "force-dynamic";

type BillingView = "invoices" | "payments" | "arrears" | "economics";

const VIEWS: Array<{ id: BillingView; label: string }> = [
  { id: "invoices", label: "Invoices" },
  { id: "payments", label: "Payments" },
  { id: "arrears", label: "Arrears" },
  { id: "economics", label: "Plan economics" },
];

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  await requireStaff("/dashboard/billing");
  const params = await searchParams;
  const view: BillingView =
    params.view === "payments" || params.view === "arrears" || params.view === "economics"
      ? params.view
      : "invoices";

  return (
    <>
      <nav
        aria-label="Billing sections"
        className="mb-6 flex flex-wrap items-center gap-1 border-b border-zinc-800"
      >
        {VIEWS.map((item) => {
          const active = view === item.id;
          return (
            <Link
              key={item.id}
              href={item.id === "invoices" ? "/dashboard/billing" : `/dashboard/billing?view=${item.id}`}
              aria-current={active ? "page" : undefined}
              className={`-mb-px border-b-2 px-3.5 py-3 text-[13px] font-medium transition-colors ${
                active
                  ? "border-emerald-400 text-zinc-100"
                  : "border-transparent text-zinc-500 hover:text-zinc-200"
              }`}
            >
              {item.label}
            </Link>
          );
        })}
        <span className="ml-auto hidden pb-3 text-[11px] text-zinc-600 sm:inline">
          Invoices · payments · collection ageing
        </span>
      </nav>

      {view === "invoices" ? <InvoicesSection /> : null}
      {view === "payments" ? <PaymentsSection /> : null}
      {view === "arrears" ? <ArrearsSection /> : null}
      {view === "economics" ? <PlanEconomicsSection /> : null}
    </>
  );
}
