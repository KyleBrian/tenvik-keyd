import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { isPrismaUniqueConstraintError } from "@/lib/db/prisma-errors";
import { advancePeriod } from "@/lib/billing/proration";
import { hotspotAccessPeriod } from "@/lib/hotspot/validity";
import { profileNameFor, writeProfile } from "@/lib/network/mikrotik-profiles";
import { encryptCredential } from "@/lib/credentials";
import { generateRadiusPassword } from "@/lib/radius/password";
import {
  looksLikeVoucherCode,
  hashVoucherCode,
  normaliseVoucherCode,
  isVoucherExpired,
} from "@/lib/billing/vouchers";
import { resolveRouter } from "@/lib/network/router-target";
import { enforceSubscriberAllowance } from "@/lib/platform/allowance";
import { RouterOsClient } from "@/lib/network/routeros";

/**
 * Redeem a voucher.
 *
 * This is the moment a code becomes a subscriber, and it happens at a
 * counter with the customer standing there. So it has to finish before
 * they leave: the subscription is written, the provisioning is queued, and
 * — when a router is named — the account is created on the router inside
 * the same request.
 *
 * The account name on the router is derived from the code, so the same
 * code always means the same account. That makes a redemption that half
 * failed safe to run again: the account is either there or it is not, and
 * creating it twice is a trap rather than a duplicate.
 *
 * The password is returned once, here. There is no endpoint that will
 * hand it back, so the operator has to write it down now.
 */

const Body = z.object({
  code: z.string().min(1),
  fullName: z.string().min(1),
  phone: z.string().regex(/^254\d{9}$/, "Phone must be E.164, e.g. 254712345009"),
  nasDeviceId: z.string().uuid().optional(),
  radiusPassword: z.string().optional(),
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

  if (!looksLikeVoucherCode(input.code)) {
    return json(
      { error: "that is not the shape of a voucher code" },
      { status: 400 },
    );
  }
  const normalised = normaliseVoucherCode(input.code);
  const codeHash = hashVoucherCode(tenantId, normalised);

  // New vouchers are located by a tenant-bound HMAC. Legacy vouchers remain
  // redeemable during the migration window while their plaintext code is
  // converted to the same HMAC representation.
  const found = await withTenant(tenantId, async (tx) => {
    const protectedVoucher = await tx.voucher.findFirst({
      where: { tenantId, code: codeHash, codeEncrypted: { not: null } },
      include: { plan: true, batch: { select: { nasDeviceId: true } } },
    });
    if (protectedVoucher) return protectedVoucher;

    const legacyVouchers = await tx.voucher.findMany({
      where: { tenantId, codeEncrypted: null },
      include: { plan: true, batch: { select: { nasDeviceId: true } } },
    });
    return legacyVouchers.find(
      (voucher) => normaliseVoucherCode(voucher.code) === normalised,
    ) ?? null;
  });

  if (!found) {
    return json({ error: "there is no voucher with that code" }, { status: 404 });
  }
  if (found.status !== "unused") {
    return json(
      { error: `that voucher has already been ${found.status}` },
      { status: 409 },
    );
  }
  if (isVoucherExpired(found.expiresAt)) {
    return json({ error: "that voucher has expired" }, { status: 409 });
  }

  const batchRouterId = found.batch?.nasDeviceId ?? undefined;
  if (
    input.nasDeviceId &&
    batchRouterId &&
    input.nasDeviceId !== batchRouterId
  ) {
    return json(
      { error: "this voucher series is restricted to a different router" },
      { status: 409 },
    );
  }
  const nasDeviceId = input.nasDeviceId ?? batchRouterId;

  const password = input.radiusPassword || generateRadiusPassword();
  const radiusUsername = found.radiusUsername;
  const now = new Date();

  // The plan bought from Tenvik is a limit on the book, not a label.
  // Over the allowance starts a seven-day grace; past it, no new
  // subscribers until the book shrinks or the plan moves up.
  const allowance = await enforceSubscriberAllowance(tenantId);
  if (allowance.state === "over") {
    return json(
      {
        error: `This organisation is over its ${allowance.tier.name} allowance of ${allowance.limit} subscribers (${allowance.used} on the book), and the grace period has ended. Remove a subscriber or move up a plan to add another. Existing subscribers are not affected.`,
      },
      { status: 402 },
    );
  }

  const result = await withTenant(tenantId, async (tx) => {
    // Serialize staff redemptions against public captive-portal requests.
    // Both paths must re-check the voucher after acquiring the same row lock.
    await tx.$queryRaw`SELECT id FROM public.vouchers
      WHERE tenant_id = ${tenantId}::uuid AND id = ${found.id}::uuid
      FOR UPDATE`;

    const currentVoucher = await tx.voucher.findFirst({
      where: { id: found.id, tenantId },
      select: { status: true, expiresAt: true },
    });
    if (!currentVoucher) {
      return { kind: "error" as const, error: "that voucher is no longer available" };
    }
    if (currentVoucher.status !== "unused") {
      return { kind: "error" as const, error: `that voucher has already been ${currentVoucher.status}` };
    }
    if (isVoucherExpired(currentVoucher.expiresAt, now)) {
      return { kind: "error" as const, error: "that voucher has expired" };
    }

    const existing = await tx.customer.findFirst({
      where: {
        tenantId,
        OR: [
          { accountNumber: `voucher-${found.id}` },
          { accountNumber: `voucher-${normalised}` },
        ],
      },
    });
    if (existing) {
      return { kind: "error" as const, error: "that voucher has already been redeemed" };
    }

    const customer = await tx.customer.create({
      data: {
        tenantId,
        accountNumber: `voucher-${found.id}`,
        fullName: input.fullName,
        phone: input.phone,
        status: "active",
      },
    });

    const { start, end } = found.accessType === "hotspot"
      ? hotspotAccessPeriod(now, found.plan.validityDays)
      : advancePeriod(now, "month");

    const subscription = await tx.subscription.create({
      data: {
        tenantId,
        customerId: customer.id,
        planId: found.planId,
        nasDeviceId: nasDeviceId ?? null,
        status: "active",
        cycleAnchor: now,
        currentPeriodStart: start,
        currentPeriodEnd: end,
        radiusUsername,
        radiusPassword: encryptCredential(
          tenantId,
          "radius_password",
          password,
        ),
        accessType: found.accessType,
        autoRenew: false,
      },
    });

    await tx.voucher.update({
      where: { id: found.id },
      data: {
        status: "active",
        usedAt: now,
        usedById: customer.id,
        radiusUsername,
      },
    });

    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: { subscriptionId: subscription.id },
        idempotencyKey: `provision:${subscription.id}`,
        tenantId,
      },
    });

    return { kind: "success" as const, subscription, customer };
  }).catch((error: unknown) => {
    if (isPrismaUniqueConstraintError(error)) {
      return { kind: "error" as const, error: "this voucher was redeemed concurrently; refresh its status before retrying" };
    }
    throw error;
  });

  if (result.kind === "error") {
    return json({ error: result.error }, { status: 409 });
  }

  // The router account, when a router was named. This is outside the
  // transaction on purpose: a router that cannot be reached must not roll
  // back a sale that has already been made and paid for.
  let routerResult: {
    ok: boolean;
    error?: string;
    account?: string;
  } = { ok: true };

  if (nasDeviceId) {
    const resolved = await resolveRouter(tenantId, nasDeviceId);
    if (!resolved.ok) {
      routerResult = { ok: false, error: resolved.error };
    } else {
      const client = new RouterOsClient({
        host: resolved.router.host,
        username: resolved.router.username,
        password: resolved.router.password,
        timeoutMs: 10000,
      });
      try {
        await client.login();
        const profileResult = await writeProfile(client, {
          name: profileNameFor(found.plan),
          downloadKbps: found.plan.downloadKbps,
          uploadKbps: found.plan.uploadKbps,
          sessionTimeoutMinutes: Math.round(found.plan.sessionTimeoutSeconds / 60),
          sharedUsers: found.plan.maxDevices,
          // A voucher was validated when issued; later sales changes do not invalidate it.
          hotspot: found.accessType === "hotspot",
          pppoe: found.accessType === "pppoe",
        });
        if (!profileResult.ok) {
          throw new Error(profileResult.reason ?? "The package profile could not be applied.");
        }

        const existing = await client.command([
          found.accessType === "hotspot"
            ? "/ip/hotspot/user/print"
            : "/ppp/secret/print",
        ]);
        const already = existing.some((r) => r["name"] === radiusUsername);

        if (!already) {
          if (found.accessType === "hotspot") {
            await client.addHotspotUser({
              name: radiusUsername,
              password,
              profile: profileNameFor(found.plan),
              limitUptimeSeconds: found.plan.onlineTimeLimitSeconds,
              limitBytesTotal: found.plan.hotspotDataLimitBytes,
            });
          } else {
            await client.addPppSecret({
              name: radiusUsername,
              password,
              profile: profileNameFor(found.plan),
            });
          }
        }

        routerResult = { ok: true, account: radiusUsername };
      } catch (err) {
        routerResult = {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        client.close();
      }
    }
  }

  return json({
    ok: true,
    subscriptionId: result.subscription.id,
    radiusUsername,
    // Returned once. There is nowhere else to read it from.
    radiusPassword: password,
    plan: { id: found.planId, name: found.plan.name },
    accessType: found.accessType,
    router: routerResult,
  });
}
