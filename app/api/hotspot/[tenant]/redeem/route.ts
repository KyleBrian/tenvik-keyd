import { z } from "zod";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  redeemVoucherAccess,
  resolveHotspotTenant,
} from "@/lib/hotspot/portal";

export const dynamic = "force-dynamic";

/**
 * Redeem a voucher code on the portal.
 *
 * A customer bought a code at the counter and is standing there with it.
 * They type the code and their phone number, and the platform does the
 * rest: the account is created, the router is written to, and the
 * credentials come back so the phone can log in.
 *
 * The work is in lib/hotspot/portal.ts, because the portal's single
 * "connect" endpoint does the same thing — it takes one piece of text and
 * works out whether it is a code or a phone number. Two copies of the
 * redemption would be two copies of the rule about what a voucher is
 * worth, and they would drift.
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

  const limited = await limit(req, BUDGETS.voucherRedeem, {
    tenantId: tenant.id,
  });
  if (limited) return limited;

  const body = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "the code and the phone number are both needed" },
      { status: 400 },
    );
  }

  const result = await redeemVoucherAccess({
    tenantId: tenant.id,
    code: parsed.data.code,
    phone: parsed.data.phone,
    fullName: parsed.data.fullName ?? null,
    routerId: parsed.data.routerId ?? null,
  });

  if (!result.ok) {
    return json(
      { error: result.error, reason: result.reason },
      { status: result.reason === "unknown_code" ? 404 : 409 },
    );
  }

  return json({
    ok: true,
    username: result.username,
    password: result.password,
    planName: result.planName,
    expiresAt: result.expiresAt.toISOString(),
    customerId: result.customerId,
    subscriptionId: result.subscriptionId,
    router: result.router,
  });
}
