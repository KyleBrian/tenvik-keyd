import { NextResponse } from "next/server";
import { resetPasswordWithToken } from "@/lib/auth/password-reset";
import { classifyDatabaseFailure } from "@/lib/db/diagnostics";
import { databaseUnavailable, requestId } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Set a new password with a reset token.
 *
 * On success every existing session for that user is revoked, because a
 * reset means somebody else may have had the old password.
 *
 * The form posts as application/x-www-form-urlencoded and redirects, so it
 * works without JavaScript.
 */
export async function POST(request: Request) {
  const id = requestId();
  const form = await request.formData().catch(() => null);
  const body = form
    ? Object.fromEntries(form.entries())
    : ((await request.json().catch(() => ({}))) as Record<string, string>);

  const token = String(body.token ?? "").trim();
  const tenantSlug = String(body.tenantSlug ?? "").trim();
  const password = String(body.password ?? "");
  const confirm = String(body.confirmPassword ?? "");

  const fail = (message: string) => {
    const target = new URL("/reset-password", request.url);
    target.searchParams.set("token", token);
    target.searchParams.set("tenant", tenantSlug);
    target.searchParams.set("error", message);
    return NextResponse.redirect(target);
  };

  if (!token || !tenantSlug) {
    return fail("That reset link is incomplete. Ask for a new one.");
  }
  if (password !== confirm) {
    return fail("Those two passwords do not match.");
  }

  let outcome;
  try {
    outcome = await resetPasswordWithToken({
      tenantSlug,
      token,
      newPassword: password,
    });
  } catch (error) {
    return databaseUnavailable(
      request,
      classifyDatabaseFailure(error),
      id,
      new URL("/reset-password", request.url),
    );
  }

  if (!outcome.ok) {
    return fail(outcome.error);
  }

  const target = new URL("/login", request.url);
  target.searchParams.set("reset", "1");
  return NextResponse.redirect(target);
}
