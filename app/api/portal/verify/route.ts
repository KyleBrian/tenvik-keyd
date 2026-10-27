import { NextResponse } from "next/server";
import { z } from "zod";
import { json } from "@/lib/http";
import {
  createPortalSession,
  portalCookieOptions,
  PORTAL_SESSION_COOKIE,
} from "@/lib/portal/session";
import { prismaPortalStore } from "@/lib/portal/data";
import { verifyOtp } from "@/lib/portal/otp";
import { resolvePortalTenant } from "@/lib/portal/tenant";

const Body = z.object({
  accountNumber: z.string().min(1),
  pin: z.string().min(1),
  tenantSlug: z.string().optional(),
});

/**
 * Exchange a PIN for a portal session.
 *
 * The customer is identified again from the account number rather than from
 * anything the browser sends, so no customer id ever travels through the
 * client. The PIN is the only thing being proved here.
 *
 * Failure responses are uniform on purpose. "Wrong PIN", "expired" and
 * "locked" all say the same thing, because telling a caller which one
 * happened is a small step towards finding a valid PIN by elimination.
 */
export async function POST(req: Request) {
  const form = await req.formData();
  const parsed = Body.safeParse({
    accountNumber: form.get("accountNumber"),
    pin: form.get("pin"),
    tenantSlug: form.get("tenantSlug") ?? undefined,
  });

  const fail = (message: string) =>
    json({ ok: false, error: message }, { status: 400 });

  if (!parsed.success) {
    return fail("Enter your account number and the PIN we sent you.");
  }

  const { accountNumber, pin, tenantSlug } = parsed.data;

  const tenant = await resolvePortalTenant(tenantSlug);
  if (!tenant) {
    return fail("That PIN did not work. Request a new one and try again.");
  }

  const candidates = await prismaPortalStore.findByAccountNumber(
    tenant.id,
    accountNumber.trim().toUpperCase(),
  );

  if (candidates.length === 0) {
    return fail("That PIN did not work. Request a new one and try again.");
  }
  if (candidates.length > 1) {
    return fail(
      "That account number is used by more than one customer. Contact your provider.",
    );
  }

  const customer = candidates[0]!;

  const result = await verifyOtp({
    tenantId: tenant.id,
    customerId: customer.id,
    code: pin,
  });

  if (!result.ok) {
    return fail("That PIN did not work. Request a new one and try again.");
  }

  const { token, expiresAt } = await createPortalSession({
    tenantId: tenant.id,
    customerId: customer.id,
  });

  const res = NextResponse.redirect(new URL("/portal", req.url));
  res.cookies.set(PORTAL_SESSION_COOKIE, token, portalCookieOptions(expiresAt));
  return res;
}
