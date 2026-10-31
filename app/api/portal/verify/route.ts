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
import { limit, BUDGETS } from "@/lib/rate-limit";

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

  /**
   * A customer gets a PAGE, not a JSON blob.
   *
   * This endpoint is posted to by an HTML form. When it answers with JSON,
   * a subscriber whose PIN was wrong sees a wall of raw JSON in their
   * browser — which is what "the portal is broken" looks like from the
   * outside. So a failure redirects back to the PIN screen with the
   * reason, and only a genuine API caller (which sets Accept:
   * application/json) gets the JSON.
   */
  const failForCustomer = (message: string, account: string) => {
    const wantsJson =
      req.headers.get("accept")?.includes("application/json") ?? false;
    if (wantsJson) {
      return json({ ok: false, error: message }, { status: 400 });
    }

    const url = new URL("/portal/verify", req.url);
    url.searchParams.set("account", account);
    url.searchParams.set("error", message);
    return NextResponse.redirect(url);
  };

  if (!parsed.success) {
    // The account number was not parsed, so there is nothing to put back
    // in the form. The screen shows the message and an empty field.
    return failForCustomer(
      "Enter your account number and the PIN we sent you.",
      "",
    );
  }

  const { accountNumber, pin, tenantSlug } = parsed.data;

  // THE TIGHTEST BUDGET ON THE PLATFORM.
  //
  // A four-digit PIN is a hundred possibilities. Ten guesses per hour per
  // account covers the whole space with nothing to spare, so an attacker
  // who works through a hundred numbers learns nothing.
  //
  // The limit is applied BEFORE the PIN is checked, so a wrong PIN costs
  // the attacker a slot rather than costing the platform a comparison.
  const limited = await limit(req, BUDGETS.portalVerify, {
    account: accountNumber.trim().toUpperCase(),
  });
  if (limited) return limited;

  const tenant = await resolvePortalTenant(tenantSlug);
  if (!tenant) {
    return failForCustomer(
      "That PIN did not work. Request a new one and try again.",
      accountNumber,
    );
  }

  const candidates = await prismaPortalStore.findByAccountNumber(
    tenant.id,
    accountNumber.trim().toUpperCase(),
  );

  if (candidates.length === 0) {
    return failForCustomer(
      "That PIN did not work. Request a new one and try again.",
      accountNumber,
    );
  }
  if (candidates.length > 1) {
    return failForCustomer(
      "That account number is used by more than one customer. Contact your provider.",
      accountNumber,
    );
  }

  const customer = candidates[0]!;

  const result = await verifyOtp({
    tenantId: tenant.id,
    customerId: customer.id,
    code: pin,
  });

  if (!result.ok) {
    return failForCustomer(
      "That PIN did not work. Request a new one and try again.",
      accountNumber,
    );
  }

  const { token, expiresAt } = await createPortalSession({
    tenantId: tenant.id,
    customerId: customer.id,
  });

  const res = NextResponse.redirect(new URL("/portal", req.url));
  res.cookies.set(PORTAL_SESSION_COOKIE, token, portalCookieOptions(expiresAt));
  return res;
}
