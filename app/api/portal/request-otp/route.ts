import { NextResponse } from "next/server";
import { z } from "zod";
import { withTenant } from "@/lib/db";
import { findCustomerForSignIn } from "@/lib/portal/data";
import {
  issueOtp,
  OTP_RESEND_COOLDOWN_MINUTES,
  prismaOtpStore,
  renderOtpMessage,
} from "@/lib/portal/otp";
import { resolvePortalTenant } from "@/lib/portal/tenant";
import { limit, BUDGETS } from "@/lib/rate-limit";

const Body = z.object({
  accountNumber: z.string().min(1),
  phone: z.string().min(1),
  tenantSlug: z.string().optional(),
});

/**
 * Ask for a sign-in PIN.
 *
 * This step identifies WHICH customer gets a PIN. It returns nothing about
 * the account — no balance, no name, no invoice — because the PIN has not
 * been verified yet. Account number and phone number are not a secret: both
 * are printed on the bill and read out over the phone.
 *
 * The response is deliberately the SAME whether or not a customer matched,
 * and whether or not the operator could be resolved. The request always
 * ends up at the PIN screen, which then says the same thing for a wrong
 * PIN, an expired PIN and a PIN that was never sent. If the three cases
 * looked different, this endpoint would be a way of finding out which
 * account numbers exist.
 */
export async function POST(req: Request) {
  const form = await req.formData();
  const parsed = Body.safeParse({
    accountNumber: form.get("accountNumber"),
    phone: form.get("phone"),
    tenantSlug: form.get("tenantSlug") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.redirect(
      new URL(
        "/portal/login?error=" +
          encodeURIComponent("Enter your account number and phone number."),
        req.url,
      ),
    );
  }

  const { accountNumber, phone, tenantSlug } = parsed.data;
  const account = accountNumber.trim().toUpperCase();

  // THE LIMIT THAT MATTERS MOST ON THIS PLATFORM.
  //
  // The response is deliberately uniform — a wrong account and a right one
  // look identical — so the response body cannot be used to learn which
  // account numbers exist. But the TIMING and the SIDE EFFECTS still can:
  // an attacker who sprays account numbers learns which ones exist from
  // whether a message was sent, and learns from the fact that a real
  // account has a cooldown and a fake one does not.
  //
  // So there are two limits here: one per account number, which stops a
  // spray against a known account, and one per address, which stops the
  // spray itself. The per-address limit is the one that closes the
  // enumeration hole.
  const limited = await limit(req, BUDGETS.portalOtp, { account });
  if (limited) return limited;

  // The PIN screen, whether or not anything was sent.
  const toPinScreen = (devCode?: string) => {
    const url = new URL("/portal/verify", req.url);
    url.searchParams.set("account", account);
    if (devCode) url.searchParams.set("dev", devCode);
    return NextResponse.redirect(url);
  };

  const tenant = await resolvePortalTenant(tenantSlug);
  if (!tenant) return toPinScreen();

  const customer = await findCustomerForSignIn({
    tenantId: tenant.id,
    accountNumber: account,
    phone,
  });

  if (!customer) return toPinScreen();

  // Stop a customer from pumping the SMS gateway with PIN requests. The
  // screen looks the same either way.
  const since = new Date(Date.now() - OTP_RESEND_COOLDOWN_MINUTES * 60 * 1000);
  const recent = await prismaOtpStore.countIssuedSince(
    tenant.id,
    customer.id,
    since,
  );
  if (recent >= 1) return toPinScreen();

  const otp = await issueOtp({ tenantId: tenant.id, customerId: customer.id });

  // The PIN goes out through the notifications queue, so it is delivered by
  // the same provider that sends every other message to this customer.
  await withTenant(tenant.id, async (tx) =>
    tx.notification.create({
      data: {
        tenantId: tenant.id,
        kind: "portal_otp",
        channel: "sms",
        recipient: customer.phone ?? "",
        body: renderOtpMessage(otp.code, otp.expiresAt, tenant.name),
        status: "queued",
      },
    }),
  );

  // Development convenience: with this switched on, the PIN comes back in
  // the redirect so the portal can be exercised without an SMS gateway. It
  // is off unless it is asked for, and it is refused outright in
  // production, because a PIN that travels in a URL is not a secret any
  // more.
  const devEcho =
    process.env.NODE_ENV !== "production" &&
    process.env.PORTAL_DEV_SHOW_OTP === "true";

  return toPinScreen(devEcho ? otp.code : undefined);
}
