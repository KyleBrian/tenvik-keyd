import { z } from "zod";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  resolveHotspotTenant,
  restoreHotspotAccess,
} from "@/lib/hotspot/portal";
import { routerOsChapResponse } from "@/lib/hotspot/router-binding";
import { setHotspotGrant } from "@/lib/hotspot/session";

export const dynamic = "force-dynamic";

/**
 * SECURITY TRADEOFF
 *
 * Phone-number recovery issues fresh credentials to whoever can supply a
 * phone number that has a settled payment behind it. This is a deliberate
 * tradeoff: a customer who paid and lost their voucher must be able to get
 * back online, and the alternative (no recovery) means a paid package is
 * wasted. The mitigations are:
 *
 *   - a settled payment is required; a phone number with no payment gets
 *     nothing.
 *   - a new password is issued and the old one is invalidated, so the
 *     previous holder of the credentials loses access.
 *   - rate limiting prevents brute-force scanning of numbers.
 *   - the package must still be within its validity period.
 *
 * Stronger verification (one-time code to the number) is planned but not
 * yet available. Until then, operators should be aware that anyone who
 * knows a customer's phone number and that the customer has an active
 * package can obtain network access for the remainder of that package.
 */

const Body = z.object({
  phone: z.string().min(9),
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
    return json({ error: "Enter a valid phone number." }, { status: 400 });
  }

  const result = await restoreHotspotAccess({
    tenantId: tenant.id,
    phone: parsed.data.phone,
    routerId: parsed.data.routerId ?? null,
  });

  if ("error" in result) {
    return json({ error: result.error }, { status: 404 });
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
    restored: true,
  });
}
