/**
 * Renew a subscription.
 *
 * The operator's button. A subscription whose period has ended gets
 * renewed, and the invoice is issued for the new period.
 *
 * WHAT IT REFUSES, AND WHY
 *
 *   - A trial is converted, not renewed. Renewing it would charge a
 *     customer for a month they have not been billed for.
 *   - A suspended subscription is not renewed. The suspension was a
 *     decision; quietly undoing it by billing would make the decision
 *     without telling anybody.
 *   - A current subscription is not renewed. Renewing it now would bill
 *     twice for the same period.
 *
 * The refusals come back as clear messages rather than a generic
 * failure, because the operator is looking at a list of subscriptions
 * and pressing the button on the wrong one is a normal thing to do.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { apiStaff, apiPermission } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { renewSubscription } from "@/lib/billing/renewal";
import { audit, auditContext } from "@/lib/audit";
import { seeOther } from "@/lib/http";

const Body = z.object({
  subscriptionId: z.string().uuid(),
  /** Issue the invoice as well as moving the period. */
  issueInvoice: z.boolean().default(true),
});

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageBilling");
  if (!permitted.ok) {
    return NextResponse.json(
      { error: permitted.error },
      { status: permitted.status },
    );
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const contentType = request.headers.get("content-type") ?? "";

  let body: unknown;
  if (contentType.includes("application/json")) {
    body = await request.json();
  } else {
    const form = await request.formData();
    body = {
      subscriptionId: String(form.get("subscriptionId") ?? ""),
      issueInvoice: form.get("issueInvoice") !== "false",
    };
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", message: "A subscriptionId is required" },
      { status: 400 },
    );
  }

  const result = await renewSubscription(
    session.tenantId,
    parsed.data.subscriptionId,
    { reason: "operator", issueInvoice: parsed.data.issueInvoice },
  );

  await audit(
    auditContext(session, request),
    result.ok ? "subscription.renewed" : "subscription.renewal_failed",
    "subscription",
    parsed.data.subscriptionId,
    {
      after: {
        ok: result.ok,
        invoiceNumber: result.invoiceNumber ?? null,
        totalMinor: result.totalMinor?.toString() ?? null,
      },
    },
  );

  // A form post came from the console and goes back to it.
  if (!contentType.includes("application/json")) {
    const destination = new URL(
      `/dashboard/subscribers/${parsed.data.subscriptionId}`,
      request.url,
    );
    destination.searchParams.set(
      "renewed",
      result.ok ? "1" : "0",
    );
    if (!result.ok) {
      destination.searchParams.set("message", result.message);
    }
    return seeOther(destination);
  }

  return NextResponse.json(
    {
      ...result,
      totalMinor: result.totalMinor?.toString() ?? null,
      creditMinor: result.creditMinor?.toString() ?? null,
    },
    { status: result.ok ? 200 : 409 },
  );
}
