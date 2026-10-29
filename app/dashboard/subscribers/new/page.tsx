import { requireStaff } from "@/lib/auth";
import { listPlans } from "@/lib/data";
import { Card, PageHeader } from "@/components/ui";
import { SubscriberForm } from "@/components/subscriber-form";
import { TRIAL_DAYS } from "@/lib/billing/trial";

export const dynamic = "force-dynamic";

export default async function NewSubscriberPage() {
  const session = await requireStaff("/dashboard/subscribers/new");
  const plans = await listPlans(session);

  return (
    <>
      <PageHeader
        title="Add subscriber"
        description="Create a customer and put them on service"
      />

      <div className="max-w-2xl">
        <Card>
          <SubscriberForm
            trialDays={TRIAL_DAYS}
            plans={plans.map((p) => ({
              id: p.id,
              name: p.name,
              priceMinor: Number(p.priceMinor),
            }))}
          />
        </Card>
      </div>
    </>
  );
}
