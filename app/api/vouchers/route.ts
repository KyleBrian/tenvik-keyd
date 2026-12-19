import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { encryptSecret, secretContext } from "@/lib/crypto";
import {
  makeUniqueCodes,
  hashVoucherCode,
  voucherRadiusUsername,
  resolveVoucherPlan,
  voucherExpiry,
  MAX_VOUCHER_BATCH,
  type VoucherValidityDays,
} from "@/lib/billing/vouchers";

/**
 * Make a batch of hotspot vouchers.
 *
 * The operator sells these off the counter, so the batch is the unit: one
 * plan, one price, one redeem-by expiry, and a number of codes. The codes are
 * returned once, in the response, because they are the thing being sold
 * and the platform does not keep them in the clear.
 *
 * The price on the voucher is the plan's price unless the operator says
 * otherwise. A voucher for a discounted period is normal — an hour of
 * wifi is not worth a month of wifi — so the price is settable, and the
 * plan's price is only the default.
 */

const Body = z.object({
  planId: z.string().uuid(),
  batchName: z.string().trim().min(1).max(80).optional(),
  nasDeviceId: z.string().uuid().optional(),
  quantity: z.number().int().min(1).max(MAX_VOUCHER_BATCH),
  priceMinor: z.string().regex(/^\d{1,18}$/, "enter a valid non-negative price in minor units").optional(),
  validityDays: z.union([z.literal(1), z.literal(7), z.literal(30)]), // code expiry, not service duration
  accessType: z.enum(["hotspot", "pppoe"]).default("hotspot"),
});

export async function POST(req: Request) {
  const auth = await apiPermission("manageSubscribers");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const tenantId = auth.session.tenantId;

  const body = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return json({ error: `${issue.path.join(".")}: ${issue.message}` }, { status: 400 });
  }
  const input = parsed.data;

  if (input.nasDeviceId) {
    const router = await withTenant(tenantId, (tx) =>
      tx.nasDevice.findFirst({
        where: {
          id: input.nasDeviceId,
          tenantId,
          isActive: true,
        },
        select: { id: true },
      }),
    );
    if (!router) {
      return json(
        { error: "the selected router is not active for this operator" },
        { status: 404 },
      );
    }
  }

  const plan = await resolveVoucherPlan(tenantId, input.planId);
  if (!plan) {
    return json({ error: "that plan is not one of yours" }, { status: 404 });
  }
  if (!plan.isActive || !plan.prepaidEnabled) {
    return json(
      { error: "that package is not available for prepaid sales" },
      { status: 400 },
    );
  }

  const accessSupported = input.accessType === "hotspot"
    ? plan.supportsHotspot
    : plan.supportsPppoe;
  if (!accessSupported) {
    return json(
      { error: `that package does not support ${input.accessType} access` },
      { status: 400 },
    );
  }

  let priceMinor = plan.priceMinor;
  if (input.priceMinor !== undefined) {
    const parsedPrice = BigInt(input.priceMinor);
    if (parsedPrice < 0n) {
      return json({ error: "the price cannot be negative" }, { status: 400 });
    }
    priceMinor = parsedPrice;
  }

  const now = new Date();
  const expiresAt = voucherExpiry(now, input.validityDays as VoucherValidityDays);
  const batchId = randomUUID();
  const batchName =
    input.batchName ||
    `${plan.name} · ${now.toISOString().slice(0, 16).replace("T", " ")}`;

  const existing = await withTenant(tenantId, (tx) =>
    tx.voucher.findMany({
      where: { tenantId },
      select: { id: true, code: true, codeEncrypted: true },
    }),
  );
  const taken = new Set(
    existing.map((voucher) =>
      voucher.codeEncrypted
        ? voucher.code
        : hashVoucherCode(tenantId, voucher.code),
    ),
  );

  const codes = await makeUniqueCodes(
    taken,
    input.quantity,
    (code) => hashVoucherCode(tenantId, code),
  );
  if (codes.length < input.quantity) {
    return json(
      { error: "could not make that many unique codes" },
      { status: 500 },
    );
  }

  // Allocate stable IDs before createMany so print/export can target this batch.
  const vouchers = codes.map((plainCode) => {
    const id = randomUUID();
    return {
    id,
    tenantId,
    batchId,
    code: hashVoucherCode(tenantId, plainCode),
    codeEncrypted: encryptSecret(plainCode, {
      context: secretContext(`${tenantId}:${id}`, "voucher_code"),
    }),
    planId: plan.id,
    radiusUsername: voucherRadiusUsername(plainCode),
    priceMinor,
    currency: "KES",
    status: "unused",
    expiresAt,
    accessType: input.accessType,
  };
  });

  await withTenant(tenantId, async (tx) => {
    await tx.voucherBatch.create({
      data: {
        id: batchId,
        tenantId,
        planId: plan.id,
        nasDeviceId: input.nasDeviceId ?? null,
        name: batchName,
        quantity: input.quantity,
        priceMinor,
        currency: "KES",
        accessType: input.accessType,
        redeemByExpiresAt: expiresAt,
      },
    });
    await tx.voucher.createMany({ data: vouchers });
  });

  // A batch of codes is money on a shelf. The log says how much was made,
  // for what plan, at what price — so the counter can be reconciled with
  // the money.
  await audit(
    auditContext(auth.session, req),
    "voucher.batch_generated",
    "voucher",
    plan.id,
    {
      after: {
        batchId,
        batchName,
        nasDeviceId: input.nasDeviceId ?? null,
        quantity: input.quantity,
        planId: plan.id,
        planName: plan.name,
        priceMinor: priceMinor.toString(),
        redeemByDays: input.validityDays,
        expiresAt: expiresAt.toISOString(),
        accessType: input.accessType,
      },
    },
  );

  return json({
    ok: true,
    batchId,
    batchName,
    nasDeviceId: input.nasDeviceId ?? null,
    plan: { id: plan.id, name: plan.name },
    priceMinor: priceMinor.toString(),
    expiresAt: expiresAt.toISOString(),
    // Return codes to the authorized operator; the tenant-scoped batch
    // record also makes later print/export possible.
    codes,
    voucherIds: vouchers.map((voucher) => voucher.id),
  });
}
