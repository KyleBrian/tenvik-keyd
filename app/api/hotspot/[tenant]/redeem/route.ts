import { NextResponse } from "next/server";
import { z } from "zod";
import { json } from "@/lib/http";
import { withTenant } from "@/lib/db";
import { systemContext, writeAudit } from "@/lib/audit";
import { normalisePhone } from "@/lib/phone";
import {
  resolveHotspotTenant,
  voucherAccountName,
  writeHotspotAccount,
} from "@/lib/hotspot/portal";
import { looksLikeVoucherCode, normaliseVoucherCode } from "@/lib/billing/vouchers";
import { encryptCredential } from "@/lib/credentials";
import { limitForPlan } from "@/lib/network/accounts";
import { advancePeriod } from "@/lib/billing/proration";
import { generateRadiusPassword } from "@/lib/radius/password";

export const dynamic = "force-dynamic";

/**
 * Redeem a voucher code on the portal.
 *
 * A customer bought a code at the counter and is standing there with it.
 * They type the code and their phone number, and the platform does the rest:
 * the account is created, the router is written to, and the credentials come
 * back so the phone can log in.
 *
 * The voucher is marked used in the same transaction that creates the
 * subscription, so a code cannot be redeemed twice even if the router write
 * that follows fails — the sale happened, and the platform's record of it
 * is right.
 */

const Body = z.object({
  code: z.string().min(1),
  phone: z.string().min(6),
  fullName: z.string().optional(),
  routerId: z.string().uuid().optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: slug } = await params;
  const tenant = await resolveHotspotTenant(slug);
  if (!tenant) {
    return json({ error: "this portal is not set up" }, { status: 404 });
  }

  const body = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "the code and the phone number are both needed" },
      { status: 400 },
    );
  }

  const input = parsed.data;
  if (!looksLikeVoucherCode(input.code)) {
    return json({ error: "that is not a voucher code" }, { status: 400 });
  }

  const phone = normalisePhone(input.phone);
  if (phone.length < 9) {
    return json({ error: "that phone number is not complete" }, { status: 400 });
  }

  const normalised = normaliseVoucherCode(input.code);

  const found = await withTenant(tenant.id, (tx) =>
    tx.voucher.findMany({
      where: { tenantId: tenant.id },
      include: { plan: true },
    }),
  ).then((rows) =>
    rows.find((v) => normaliseVoucherCode(v.code) === normalised) ?? null,
  );

  if (!found) {
    return json({ error: "there is no voucher with that code" }, { status: 404 });
  }
  if (found.status !== "unused") {
    return json(
      { error: `that voucher has already been ${found.status}` },
      { status: 409 },
    );
  }
  if (found.expiresAt.getTime() < Date.now()) {
    return json({ error: "that voucher has expired" }, { status: 409 });
  }

  const username = voucherAccountName(found.code);
  const password = generateRadiusPassword();
  const now = new Date();
  const { start, end } = advancePeriod(now, "month");

  const result = await withTenant(
    tenant.id,
    async (tx): Promise<
      | { ok: false; error: string }
      | {
          ok: true;
          customer: { id: string };
          subscription: { id: string; currentPeriodEnd: Date };
          plan: {
            id: string;
            name: string;
            priceMinor: bigint;
            downloadKbps: number;
            uploadKbps: number;
            dataCapBytes: bigint;
          };
        }
    > => {
    const existing = await tx.customer.findFirst({
      where: { tenantId: tenant.id, accountNumber: `voucher-${normalised}` },
      select: { id: true },
    });
    if (existing) {
      return { ok: false, error: "that voucher has already been redeemed" };
    }

    const customer = await tx.customer.create({
      data: {
        tenantId: tenant.id,
        accountNumber: `voucher-${normalised}`,
        fullName:
          input.fullName?.trim() || `Voucher ${normalised.slice(-4)}`,
        phone: `254${phone.slice(-9)}`,
        status: "active",
      },
      select: { id: true },
    });

    const subscription = await tx.subscription.create({
      data: {
        tenantId: tenant.id,
        customerId: customer.id,
        planId: found.planId,
        status: "active",
        cycleAnchor: now,
        currentPeriodStart: start,
        currentPeriodEnd: end,
        radiusUsername: username,
        radiusPassword: encryptCredential(
          tenant.id,
          "radius_password",
          password,
        ),
        accessType: found.accessType,
        connectionType: found.accessType === "hotspot" ? "hotspot" : null,
        autoRenew: false,
      },
      select: { id: true, currentPeriodEnd: true },
    });

    await tx.voucher.update({
      where: { id: found.id },
      data: {
        status: "active",
        usedAt: now,
        usedById: customer.id,
        radiusUsername: username,
      },
    });

    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: { subscriptionId: subscription.id },
        idempotencyKey: `provision:${subscription.id}`,
        tenantId: tenant.id,
      },
    });

    // The sale, in the log.
    //
    // There is no staff member here — a customer on a phone redeemed a
    // code — so the row is written as the system's own action, with the
    // customer in the payload. It is the same transaction as the sale, so
    // the two cannot disagree.
    await writeAudit(
      tx,
      systemContext(tenant.id),
      "voucher.redeemed",
      "voucher",
      found.id,
      {
        after: {
          planId: found.planId,
          planName: found.plan.name,
          customerId: customer.id,
          subscriptionId: subscription.id,
          phone: `254${phone.slice(-9)}`,
          priceMinor: found.priceMinor.toString(),
        },
      },
    );

    return { ok: true, customer, subscription, plan: found.plan };
    },
  );

  if (!result.ok) {
    return json({ error: result.error }, { status: 409 });
  }

  // The router account, outside the transaction on purpose: a router that
  // cannot be reached must not roll back a sale that has already been made.
  const limits = limitForPlan(
    result.plan.downloadKbps,
    result.plan.uploadKbps,
  );
  const router = await writeHotspotAccount(
    tenant.id,
    found.accessType as "hotspot" | "pppoe",
    username,
    password,
    limits,
    input.routerId ?? null,
  );

  return json({
    ok: true,
    username,
    password,
    planName: result.plan.name,
    expiresAt: result.subscription.currentPeriodEnd.toISOString(),
    customerId: result.customer.id,
    subscriptionId: result.subscription.id,
    router,
  });
}
