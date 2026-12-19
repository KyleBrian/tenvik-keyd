import { requireStaff } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { InvoicesSection } from "@/components/billing/invoices-section";
import { PaymentsSection } from "@/components/billing/payments-section";
import { ArrearsSection } from "@/components/billing/arrears-section";
import { PlanEconomicsSection } from "@/components/billing/plan-economics-section";

export const dynamic = "force-dynamic";

export default async function BillingPage() {
  await requireStaff("/dashboard/billing");

  return (
    <div className="space-y-10">
      <PageHeader
        title="Billing"
        description="Invoices, payments, collections and the financial performance of your plans."
      />

      <section id="invoices" aria-labelledby="invoices-heading">
        <InvoicesSection />
      </section>

      <section id="payments" aria-labelledby="payments-heading" className="scroll-mt-24 border-t border-zinc-800 pt-8">
        <PaymentsSection />
      </section>

      <section id="arrears" aria-labelledby="arrears-heading" className="scroll-mt-24 border-t border-zinc-800 pt-8">
        <ArrearsSection />
      </section>

      <section id="plan-economics" aria-labelledby="plan-economics-heading" className="scroll-mt-24 border-t border-zinc-800 pt-8">
        <PlanEconomicsSection />
      </section>
    </div>
  );
}
