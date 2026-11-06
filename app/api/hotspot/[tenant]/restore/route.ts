import { NextResponse } from "next/server";
import { z } from "zod";
import { json } from "@/lib/http";
import {
  resolveHotspotTenant,
  restoreHotspotAccess,
} from "@/lib/hotspot/portal";

export const dynamic = "force-dynamic";

/**
 * Get back on.
 *
 * The customer paid, their access was cut, and all they have is the phone
 * number the money came from. They type it in, and the platform finds the
 * payment and puts them back on their package.
 *
 * The payment is the gate. Access is restored against money that landed,
 * not against a promise to pay — otherwise this button is a way to get free
 * internet, and it is the first thing anybody would try.
 */

const Body = z.object({
  phone: z.string().min(6),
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
      { error: "the phone number you paid with is needed" },
      { status: 400 },
    );
  }

  const result = await restoreHotspotAccess({
    tenantId: tenant.id,
    phone: parsed.data.phone,
    routerId: parsed.data.routerId ?? null,
  });

  if ("error" in result) {
    return json({ error: result.error }, { status: 404 });
  }

  return json({
    ok: true,
    username: result.username,
    password: result.password,
    planName: result.planName,
    expiresAt: result.expiresAt.toISOString(),
    customerId: result.customerId,
    subscriptionId: result.subscriptionId,
    paymentReference: result.paymentReference,
    router: result.router,
  });
}
