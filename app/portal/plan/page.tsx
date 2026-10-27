import { Card, Badge, Stat, PageHeader } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";

/**
 * The customer's plan.
 *
 * What they are paying for, what they are allowed to use, and when the
 * current period ends. A customer who does not know when their allowance
 * resets cannot manage their own data, and a customer who does not know
 * what they pay cannot query their own bill.
 */
export default async function PortalPlanPage() {
  const session = await requirePortalSession();

  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });

  const subscription = overview?.subscriptions[0];

  if (!subscription) {
    return (
      <>
        <PageHeader title="Your plan" />
        <Card>
          <p className="text-sm text-zinc-500">
            There is no subscription on your account. Contact your provider to
            get connected.
          </p>
        </Card>
      </>
    );
  }

  const { plan } = subscription;

  return (
    <>
      <PageHeader
        title={plan.name}
        description={plan.description ?? "Your current subscription"}
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Monthly price"
          value={formatMoney(plan.priceMinor)}
          tone="good"
        />
        <Stat
          label="Download"
          value={`${plan.downloadKbps} Kbps`}
          hint="Peak"
        />
        <Stat
          label="Upload"
          value={`${plan.uploadKbps} Kbps`}
          hint="Peak"
        />
        <Stat
          label="Data allowance"
          value={
            plan.dataCapBytes > 0n
              ? `${(Number(plan.dataCapBytes) / 1024 ** 3).toFixed(0)} GB`
              : "Unlimited"
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Subscription">
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">Status</span>
              <Badge value={subscription.status} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">Current period</span>
              <span className="text-zinc-300">
                {subscription.currentPeriodStart.toISOString().slice(0, 10)}
                {" → "}
                {subscription.currentPeriodEnd.toISOString().slice(0, 10)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">Renews automatically</span>
              <span className="text-zinc-300">
                {subscription.autoRenew ? "Yes" : "No"}
              </span>
            </div>
            {subscription.isTrial && subscription.trialEndsAt ? (
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Trial ends</span>
                <span className="text-zinc-300">
                  {subscription.trialEndsAt.toISOString().slice(0, 10)}
                </span>
              </div>
            ) : null}
          </div>
        </Card>

        <Card title="What happens when you go over">
          <p className="text-sm leading-relaxed text-zinc-400">
            When you use your whole allowance in a billing period, your
            connection is throttled rather than cut off. Your speed returns to
            normal at the start of the next period.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400">
            If a bill is unpaid when its due date passes, we send you a
            reminder before anything is changed. You will always get a
            message before your access is affected.
          </p>
        </Card>
      </div>
    </>
  );
}
