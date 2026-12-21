import { NextResponse } from "next/server";
import { z } from "zod";
import { apiIdentity } from "@/lib/auth";
import { getPrisma, withTenant } from "@/lib/db";
import { can, type StaffRole } from "@/lib/routes";

export const dynamic = "force-dynamic";

const Query = z.object({
  slug: z.string().trim().min(1).max(120),
  paymentId: z.string().uuid(),
});

export async function GET(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const url = new URL(request.url);
  const parsed = Query.safeParse({
    slug: url.searchParams.get("slug"),
    paymentId: url.searchParams.get("paymentId"),
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const membership = await getPrisma().tenantMembership.findFirst({
    where: {
      identityId: session.identityId,
      status: "active",
      tenant: { slug: parsed.data.slug },
    },
    select: { tenantId: true, role: true },
  });
  if (!membership) {
    return NextResponse.json({ error: "workspace_not_found" }, { status: 404 });
  }
  if (!can(membership.role as StaffRole, "viewBilling")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const payment = await withTenant(membership.tenantId, (tx) =>
    tx.platformPayment.findFirst({
      where: { id: parsed.data.paymentId, tenantId: membership.tenantId },
      select: {
        id: true,
        status: true,
        amountMinor: true,
        currency: true,
        checkoutRequestId: true,
        mpesaReceiptNumber: true,
        failureReason: true,
        createdAt: true,
        settledAt: true,
      },
    }),
  );
  if (!payment) {
    return NextResponse.json({ error: "payment_not_found" }, { status: 404 });
  }

  return NextResponse.json({
    payment: {
      ...payment,
      amountMinor: payment.amountMinor.toString(),
      createdAt: payment.createdAt.toISOString(),
      settledAt: payment.settledAt?.toISOString() ?? null,
    },
  });
}
