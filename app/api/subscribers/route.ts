import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { z } from "zod";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { advancePeriod } from "@/lib/billing/proration";
import { trialEndDate, TRIAL_DAYS } from "@/lib/billing/trial";

const Body = z.object({
  fullName: z.string().min(1),
  accountNumber: z.string().min(1),
  phone: z.string().regex(/^254\d{9}$/, "Phone must be E.164, e.g. 254712345009"),
  email: z.string().email().optional().or(z.literal("")),
  planId: z.string().uuid(),
  location: z.string().optional(),
  startTrial: z.boolean().optional(),
  trialAutoConvert: z.boolean().optional(),
});

/** List the subscribers on this operator's account. */
export async function GET(req: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const url = new URL(req.url);
  const requested = Number(url.searchParams.get("limit") ?? 100);
  const limit = Number.isFinite(requested)
    ? Math.min(Math.max(requested, 1), 200)
    : 100;

  const subs = await withTenant(session.tenantId, (tx) =>
    tx.subscription.findMany({
      take: limit,
      orderBy: { updatedAt: "desc" },
      include: { customer: true, plan: true },
    }),
  );

  return json(subs);
}

export async function POST(req: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const form = await req.formData();
  const parsed = Body.safeParse({
    fullName: form.get("fullName"),
    accountNumber: form.get("accountNumber"),
    phone: form.get("phone"),
    email: form.get("email") || undefined,
    planId: form.get("planId"),
    location: form.get("location") || undefined,
    startTrial: form.get("startTrial") === "1",
    trialAutoConvert: form.get("trialAutoConvert") === "1",
  });

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: `${issue.path.join(".")}: ${issue.message}` },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const now = new Date();

  const result = await withTenant(session.tenantId, async (tx) => {
    const plan = await tx.plan.findFirst({
      where: { id: input.planId, tenantId: session.tenantId },
    });
    if (!plan) return { error: "Plan not found" };

    const existing = await tx.customer.findFirst({
      where: {
        tenantId: session.tenantId,
        accountNumber: input.accountNumber,
      },
    });
    if (existing) return { error: "Account number already in use" };

    const isTrial = Boolean(input.startTrial);

    const customer = await tx.customer.create({
      data: {
        tenantId: session.tenantId,
        accountNumber: input.accountNumber,
        fullName: input.fullName,
        phone: input.phone,
        email: input.email || null,
        location: input.location || null,
        status: "active",
      },
    });

    const { start, end } = advancePeriod(now, "month");

    const subscription = await tx.subscription.create({
      data: {
        tenantId: session.tenantId,
        customerId: customer.id,
        planId: plan.id,
        status: "active",
        cycleAnchor: now,
        currentPeriodStart: start,
        currentPeriodEnd: end,
        radiusUsername: input.accountNumber
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "")
          .slice(0, 32),
        isTrial,
        trialEndsAt: isTrial ? trialEndDate(now, TRIAL_DAYS) : null,
        trialAutoConvert: isTrial ? Boolean(input.trialAutoConvert) : false,
        autoRenew: true,
      },
    });

    // Enqueue provisioning so the RADIUS attributes land on the router.
    // Enqueued in the same transaction as the subscription write, so a
    // rollback takes the job with it.
    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: { subscriptionId: subscription.id },
        idempotencyKey: `provision:${subscription.id}`,
        tenantId: session.tenantId,
      },
    });

    return { subscription, customer };
  });

  if ("error" in result && result.error) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json(
    { id: result.subscription!.id },
    { status: 201 },
  );
}
