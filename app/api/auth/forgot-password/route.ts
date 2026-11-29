import { requestPasswordReset } from "@/lib/auth/password-reset";
import { sendMail, passwordResetEmail } from "@/lib/mailer";
import { classifyDatabaseFailure } from "@/lib/db/diagnostics";
import { databaseUnavailable, requestId, seeOther } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Ask for a password reset.
 *
 * THE RESPONSE IS ALWAYS THE SAME.
 *
 * Whether the account exists, whether the email is wrong — the browser
 * gets one answer, every time. A different answer for an unknown
 * address is a way to enumerate which addresses are operator staff, and
 * that is not a thing this endpoint is willing to help with.
 *
 * The form posts as application/x-www-form-urlencoded and is redirected
 * back to /forgot-password?sent=1, so it works without JavaScript.
 *
 * NO ORGANISATION IS ASKED FOR
 *
 * The credential belongs to the person, so the reset does too. The old
 * form asked which organisation you were resetting for, which meant the
 * answer depended on which of somebody's several organisations they
 * remembered — and it left the password for the other organisations
 * unchanged.
 */
export async function POST(request: Request) {
  // This endpoint sends an email. Unlimited, it is a way to mail-bomb a
  // mailbox and to bury a reset flood in noise. Limited per address and
  // per email address.
  const limited = await limit(request, BUDGETS.forgotPassword, {});
  if (limited) return limited;

  const id = requestId();
  const form = await request.formData().catch(() => null);
  const body = form
    ? Object.fromEntries(form.entries())
    : ((await request.json().catch(() => ({}))) as Record<string, string>);

  const email = String(body.email ?? "").trim();

  const redirectTo = new URL("/forgot-password", request.url);
  redirectTo.searchParams.set("sent", "1");

  if (!email) {
    redirectTo.searchParams.set("error", "Enter your email address.");
    return seeOther(redirectTo);
  }

  let result;
  try {
    result = await requestPasswordReset({
      email,
      requestedIp:
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
        request.headers.get("x-real-ip") ??
        undefined,
    });
  } catch (error) {
    // The response is the same for a real account and an unknown one, and it
    // stays that way. But "we sent you a link" when the database was down
    // would be a lie — nothing was sent, and the person would wait for a
    // mail that is never coming. A 503 says the service is broken without
    // saying whether the account exists.
    return databaseUnavailable(
      request,
      classifyDatabaseFailure(error),
      id,
      new URL("/forgot-password", request.url),
    );
  }

  if (result.issued && result.token && result.email && result.expiresAt) {
    const base = new URL("/reset-password", request.url);
    base.searchParams.set("token", result.token);

    const mail = await sendMail(
      passwordResetEmail({
        to: result.email,
        fullName: result.fullName,
        resetUrl: base.toString(),
        expiresAt: result.expiresAt,
        kind: result.kind,
      }),
    );

    /**
     * Print the link, so the flow can be exercised without a mail provider.
     *
     * It takes BOTH an explicit opt-in AND a non-production build. A live
     * reset token in a log file is a live reset token, and a flag that only
     * one condition can enable is a flag that cannot be enabled by
     * accident.
     */
    if (
      process.env.NODE_ENV !== "production" &&
      process.env.MAIL_LOG_RESET_LINK === "true"
    ) {
      console.log(`[auth] development reset link: ${base.toString()}`);
    }

    if (mail.status === "skipped") {
      // The mail was not delivered. That is a real failure and the operator
      // needs to know, so it goes to the log rather than being swallowed.
      console.error(
        `[auth] password reset link could not be delivered to ${result.email}: ${mail.reason}`,
      );
    }
  }

  // Same redirect either way. No hint about whether the account exists.
  return seeOther(redirectTo);
}
