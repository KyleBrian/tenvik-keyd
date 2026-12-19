import { Card, PageHeader } from "@/components/portal-ui";
import { formatMoney } from "@/lib/analytics";
import { withTenant } from "@/lib/db";
import { requirePortalSession } from "@/lib/portal/session";
import { priceForSalesChannel } from "@/lib/plans/pricing";

export const dynamic = "force-dynamic";

/**
 * Top up.
 *
 * The screen a subscriber reaches when they have used their data and want
 * more of it, rather than ringing the office.
 *
 * WHAT THE BROWSER SENDS AND WHAT IT DOES NOT
 *
 * The form posts WHICH bundle the subscriber wants. The price is looked
 * up from the operator's own plan list, inside the tenant's scope — so a
 * plan from another operator cannot be bought here, and the amount that
 * is charged is the amount the operator set.
 *
 * The two kinds are both here because they do different things and a
 * subscriber should not have to guess which is which:
 *
 *   CREDIT  — reduces what the next invoice says. The subscriber is
 *              paying down a debt.
 *   BUNDLE  — adds to the allowance this period. The subscriber is
 *              buying more data.
 */
export default async function PortalTopUpPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; error?: string; plan?: string; amount?: string }>;
}) {
  const session = await requirePortalSession();
  const params = await searchParams;

  const currentSubscription = await withTenant(session.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: {
        tenantId: session.tenantId,
        customerId: session.customerId,
        status: { in: ["active", "grace"] },
      },
      orderBy: { currentPeriodEnd: "desc" },
      select: { accessType: true },
    }),
  );
  const rawPlans = await withTenant(session.tenantId, (tx) =>
    tx.plan.findMany({
      where: {
        tenantId: session.tenantId,
        isActive: true,
        OR: [{ recurringEnabled: true }, { prepaidEnabled: true }],
      },
      select: {
        id: true,
        name: true,
        description: true,
        priceMinor: true,
        prepaidPriceMinor: true,
        recurringEnabled: true,
        prepaidEnabled: true,
        supportsHotspot: true,
        supportsPppoe: true,
        downloadKbps: true,
        uploadKbps: true,
        dataCapBytes: true,
      },
      orderBy: { priceMinor: "asc" },
    }),
  );
  const accessType = currentSubscription?.accessType === "hotspot" ? "hotspot" : "pppoe";
  const plans = rawPlans
    .map((plan) => {
      const prepaidPriceMinor = priceForSalesChannel(plan, "prepaid");
      const creditPriceMinor = priceForSalesChannel(
        plan,
        plan.recurringEnabled ? "recurring" : "prepaid",
      );
      return {
        ...plan,
        priceMinor: plan.prepaidEnabled ? prepaidPriceMinor : creditPriceMinor,
        creditPriceMinor,
        canBuyBundle: Boolean(
          currentSubscription &&
          plan.prepaidEnabled &&
          (accessType === "hotspot" ? plan.supportsHotspot : plan.supportsPppoe),
        ),
      };
    })
    .sort((a, b) => (a.priceMinor < b.priceMinor ? -1 : a.priceMinor > b.priceMinor ? 1 : 0));

  return (
    <>
      <PageHeader
        title="Top up"
        description="Buy more data, or pay down what you owe."
      />

      {params.error ? (
        <div className="mb-4 rounded-panel border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {params.error}
        </div>
      ) : null}

      {params.sent ? (
        <div className="mb-4 rounded-panel border border-viridian/30 bg-viridian-wash px-4 py-3 text-sm text-viridian-dark">
          Check your phone for the M-Pesa prompt. Your top-up is applied as
          soon as the payment lands.
          {params.plan ? (
            <span className="block text-ink-muted">
              {params.plan} — KES {params.amount ? (Number(params.amount) / 100).toFixed(2) : ""}
            </span>
          ) : null}
        </div>
      ) : null}

      {plans.length === 0 ? (
        <Card title="No top-ups available">
          <p className="text-sm text-ink0">
            Your provider has not published any top-up packages. Contact them
            to buy more data.
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => (
            <Card key={plan.id} title={plan.name}>
              <div className="font-mono text-[26px] leading-none text-ink tabular">
                {formatMoney(plan.priceMinor)}
              </div>

              {plan.description ? (
                <p className="mt-2.5 text-sm leading-relaxed text-ink-muted">
                  {plan.description}
                </p>
              ) : null}

              <dl className="mt-4 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <dt className="text-ink0">Download</dt>
                  <dd className="font-mono text-ink">
                    {plan.downloadKbps >= 1000
                      ? `${plan.downloadKbps / 1000} Mbps`
                      : `${plan.downloadKbps} Kbps`}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-ink0">Upload</dt>
                  <dd className="font-mono text-ink">
                    {plan.uploadKbps >= 1000
                      ? `${plan.uploadKbps / 1000} Mbps`
                      : `${plan.uploadKbps} Kbps`}
                  </dd>
                </div>
                {plan.dataCapBytes > 0n ? (
                  <div className="flex justify-between">
                    <dt className="text-ink0">Data</dt>
                    <dd className="font-mono text-ink">
                      {Number(plan.dataCapBytes) / 1_000_000_000} GB
                    </dd>
                  </div>
                ) : null}
              </dl>

              {/*
                Two forms, not one form with a dropdown. A subscriber
                should not have to know what a "credit" is in order to buy
                data — they pick the thing they want, in words, and the
                platform records the difference.
              */}
              <div className="mt-5 flex flex-wrap gap-2">
                <form action="/api/portal/topup" method="post">
                  <input type="hidden" name="planId" value={plan.id} />
                  <input type="hidden" name="kind" value="bundle" />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center rounded-panel bg-viridian px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-viridian-dark"
                  >
                    Buy this bundle
                  </button>
                </form>

                <form action="/api/portal/topup" method="post">
                  <input type="hidden" name="planId" value={plan.id} />
                  <input type="hidden" name="kind" value="credit" />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center rounded-panel border border-hair bg-paper px-3 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-bone"
                  >
                    Pay down my bill
                  </button>
                </form>
              </div>
            </Card>
          ))}
        </div>
      )}

      <div className="mt-6">
        <Card title="How a top-up is applied">
          <ul className="space-y-2 text-sm leading-relaxed text-ink-muted">
            <li>
              <span className="text-ink">Pay down my bill</span> reduces the
              amount your next invoice asks for.
            </li>
            <li>
              <span className="text-ink">Buy this bundle</span> adds to the
              data you can use in the current period.
            </li>
            <li>
              Either way the payment is made by M-Pesa on the phone number
              on your account, and it is applied as soon as it lands.
            </li>
          </ul>
        </Card>
      </div>
    </>
  );
}
