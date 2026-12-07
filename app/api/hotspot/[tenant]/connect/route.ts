import { z } from "zod";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  redeemVoucherAccess,
  resolveHotspotTenant,
} from "@/lib/hotspot/portal";
import { looksLikeVoucherCode } from "@/lib/billing/vouchers";
import { setHotspotGrant } from "@/lib/hotspot/session";
import { routerOsChapResponse } from "@/lib/hotspot/router-binding";

export const dynamic = "force-dynamic";

/**
 * The one thing a customer does.
 *
 * Customers can redeem a voucher code here. Phone-number recovery is kept
 * unavailable until the number can be verified with a one-time code; a phone
 * number alone must never be enough to issue or reset network credentials.
 */

const Body = z.object({
  input: z.string().min(1),
  fullName: z.string().optional(),
  routerId: z.string().uuid().optional(),
  chapId: z.string().max(4).optional(),
  chapChallenge: z.string().max(64).optional(),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ tenant: string }> },
) {
  const { tenant: slug } = await params;
  const tenant = await resolveHotspotTenant(slug);
  if (!tenant) {
    return json({ error: "This portal is not set up." }, { status: 404 });
  }

  const limited = await limit(req, BUDGETS.voucherRedeem, {
    tenantId: tenant.id,
  });
  if (limited) return limited;

  const body = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "Enter your code or your phone number." },
      { status: 400 },
    );
  }

  const input = parsed.data.input.trim();

  // A code, and the counter.
  if (looksLikeVoucherCode(input)) {
    const result = await redeemVoucherAccess({
      tenantId: tenant.id,
      code: input,
      fullName: parsed.data.fullName ?? null,
      routerId: parsed.data.routerId ?? null,
    });

    if (!result.ok) {
      return json(
        { error: result.error, reason: result.reason },
        { status: result.reason === "unknown_code" ? 404 : 409 },
      );
    }

    const router = result.router as { ok?: boolean; error?: string } | null;
    if (!router?.ok) {
      return json(
        {
          ok: false,
          status: "provisioning",
          subscriptionId: result.subscriptionId,
          routerId: result.routerId,
          message:
            "Your voucher was accepted. The network is still applying your access; keep this page open while we retry.",
        },
        { status: 202 },
      );
    }

    await setHotspotGrant({
      tenantId: tenant.id,
      customerId: result.customerId,
      subscriptionId: result.subscriptionId,
      username: result.username,
      expiresAt: result.expiresAt.getTime(),
    });

    return json({
      ok: true,
      username: result.username,
      password: result.password,
      chapResponse: routerOsChapResponse(
        parsed.data.chapId,
        result.password,
        parsed.data.chapChallenge,
      ),
      planName: result.planName,
      expiresAt: result.expiresAt.toISOString(),
      customerId: result.customerId,
      subscriptionId: result.subscriptionId,
      router: result.router,
    });
  }

  return json(
    {
      error:
        "Phone-number recovery needs one-time verification, which is not available yet. Use a voucher code or choose a package below.",
      reason: "verification_required",
    },
    { status: 403 },
  );
}
