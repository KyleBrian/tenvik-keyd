import { Card, Badge, Stat, PageHeader } from "@/components/ui";
import { formatMoney } from "@/lib/analytics";
import { loadPortalOverview } from "@/lib/portal/data";
import { requirePortalSession } from "@/lib/portal/session";
import { withTenant } from "@/lib/db";

/**
 * The customer's plan.
 *
 * What they are paying for, what they are allowed to use, and when the
 * current period ends. A customer who does not know when their allowance
 * resets cannot manage their own data, and a customer who does not know
 * what they pay cannot query their own bill.
 */
export default async function PortalPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; result?: string; plan?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const overview = await loadPortalOverview({
    tenantId: session.tenantId,
    customerId: session.customerId,
  });

  const subscription = overview?.subscriptions[0];
  const availablePlans = await withTenant(session.tenantId, (tx) =>
    tx.plan.findMany({
      where: { tenantId: session.tenantId, isActive: true },
      orderBy: { priceMinor: "asc" },
      select: { id: true, name: true, description: true, priceMinor: true, downloadKbps: true, uploadKbps: true },
    }),
  );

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
  const daysRemaining = Math.max(
    0,
    Math.ceil((subscription.currentPeriodEnd.getTime() - Date.now()) / 86400000),
  );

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
        <Stat label="Days remaining" value={`${daysRemaining}`} hint="Until renewal" />
        <Stat
          label="Data allowance"
          value={
            plan.dataCapBytes > 0n
              ? `${(Number(plan.dataCapBytes) / 1024 ** 3).toFixed(0)} GB`
              : "Unlimited"
          }
        />
      </div>

      {params.error ? (
        <p className="mb-4 rounded-xl border border-copper/30 bg-copper-wash px-4 py-3 text-sm text-ink">
          {params.error === "same-plan"
            ? "That is already your current plan."
            : "We could not change your plan. Please try again or contact your provider."}
        </p>
      ) : params.result ? (
        <p className="mb-4 rounded-xl border border-viridian/20 bg-viridian/10 px-4 py-3 text-sm text-ink">
          Your plan change to {params.plan ?? "the selected plan"} has been recorded. The connection update will follow automatically.
        </p>
      ) : null}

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

      <div className="mt-4">
        <Card title="Change your plan" description="Choose when the new speed and price should take effect.">
          <div className="grid gap-3 sm:grid-cols-2">
            {availablePlans.map((option) => {
              const isCurrent = option.id === subscription.plan.id;
              return (
                <div key={option.id} className="rounded-xl border border-hair bg-paper p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="font-medium text-ink">{option.name}</h2>
                      <p className="mt-1 text-xs text-ink-muted">{option.downloadKbps} / {option.uploadKbps} Kbps</p>
                    </div>
                    <span className="font-mono text-sm text-ink">{formatMoney(option.priceMinor)}</span>
                  </div>
                  {option.description ? <p className="mt-3 text-sm text-ink-muted">{option.description}</p> : null}
                  {!isCurrent ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <form action="/api/portal/plan" method="post">
                        <input type="hidden" name="planId" value={option.id} />
                        <input type="hidden" name="strategy" value="period_end" />
                        <button type="submit" className="rounded-lg border border-hair px-3 py-2 text-xs font-medium text-ink transition-colors hover:border-viridian hover:text-viridian">At renewal</button>
                      </form>
                      <form action="/api/portal/plan" method="post">
                        <input type="hidden" name="planId" value={option.id} />
                        <input type="hidden" name="strategy" value="immediate" />
                        <button type="submit" className="rounded-lg bg-viridian px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-viridian-dark">Change now</button>
                      </form>
                    </div>
                  ) : <p className="mt-4 text-xs font-medium text-viridian">Current plan</p>}
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </>
  );
}
