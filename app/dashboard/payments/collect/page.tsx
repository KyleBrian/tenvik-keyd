import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { listSubscriptions } from "@/lib/data";
import { withTenant } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { CollectPayment } from "@/components/collect-payment";

export const dynamic = "force-dynamic";

/**
 * Take a payment.
 *
 * One screen for both ways money arrives: a record of what the counter
 * already collected, or an M-Pesa prompt on the customer's phone. The two
 * share the customer and the amount, so switching between them does not
 * lose what the operator typed.
 */
export default async function CollectPaymentPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  const { mode } = await searchParams;
  const session = await requireStaff("/dashboard/payments/collect");
  const initialMode = mode === "request" ? "request" : "record";

  const subscriptions = await listSubscriptions(session);

  const tenant = await withTenant(session.tenantId, (tx) =>
    tx.tenant.findFirst({
      where: { id: session.tenantId },
      select: {
        mpesaConsumerKey: true,
        mpesaConsumerSecret: true,
        mpesaShortCode: true,
        mpesaPasskey: true,
      },
    }),
  );

  // The same four values the STK endpoint insists on. A missing one is a
  // setup problem, and the screen says so before the operator presses send.
  const mpesaReady = Boolean(
    tenant?.mpesaConsumerKey &&
      tenant.mpesaConsumerSecret &&
      tenant.mpesaShortCode &&
      tenant.mpesaPasskey,
  );

  const customers = subscriptions
    .filter(
      (subscription) =>
        subscription.plan &&
        subscription.status !== "cancelled" &&
        subscription.status !== "churned",
    )
    .map((subscription) => ({
      subscriptionId: subscription.id,
      customerName: subscription.customer.fullName,
      accountNumber: subscription.customer.accountNumber,
      planName: subscription.plan.name,
      amountMinor: subscription.plan.priceMinor.toString(),
      phone: subscription.customer.phone,
    }));

  return (
    <>
      <PageHeader
        eyebrow="Revenue operations"
        title="Take a payment"
        description="Record money you already have, or ask M-Pesa to collect it."
        action={
          <Link
            href="/dashboard/billing?view=payments"
            className="inline-flex items-center rounded-panel border border-zinc-700 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-emerald-400/50 hover:text-emerald-300"
          >
            Payment history <span aria-hidden className="ml-2">↗</span>
          </Link>
        }
      />

      <div className="mx-auto max-w-3xl">
        <CollectPayment
          customers={customers}
          initialMode={initialMode}
          mpesaReady={mpesaReady}
        />
      </div>
    </>
  );
}
