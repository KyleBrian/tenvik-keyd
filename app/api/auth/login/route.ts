import { NextResponse } from "next/server";
import { landingFor } from "@/lib/landing";
import { z } from "zod";
import {
  verifyPassword,
  createSession,
  sessionCookieOptions,
  SESSION_COOKIE_NAME,
  requestContext,
} from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { classifyDatabaseFailure } from "@/lib/db/diagnostics";
import { databaseUnavailable, requestId } from "@/lib/http";

const Body = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  next: z.string().optional(),
  tenantSlug: z.string().optional(),
});

/**
 * Login endpoint.
 *
 * Failure responses are deliberately uniform: the same message and roughly the
 * same work for "no such user" and "wrong password", so the response does not
 * reveal which staff accounts exist.
 */
export async function POST(req: Request) {
  const id = requestId();
  const form = await req.formData();
  const parsed = Body.safeParse({
    email: form.get("email"),
    password: form.get("password"),
    next: form.get("next") ?? undefined,
    tenantSlug: form.get("tenantSlug") ?? undefined,
  });

  const fail = (msg: string) =>
    NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(msg)}`, req.url));

  if (!parsed.success) return fail("Enter a valid email and password.");

  const { email, password, tenantSlug } = parsed.data;
  const prisma = getPrisma();

  // Email is unique per tenant, not globally — the same person may work for
  // two ISPs. Resolve the tenant explicitly when it is supplied, and refuse
  // to guess when the address is ambiguous.
  let candidates;
  try {
    candidates = await prisma.staffUser.findMany({
      where: {
        email: email.toLowerCase(),
        status: "active",
        ...(tenantSlug ? { tenant: { slug: tenantSlug } } : {}),
      },
      include: { tenant: true },
    });
  } catch (error) {
    // The database is not answering. Saying "invalid email or password"
    // here would be a lie that sends the operator back to check their
    // password for the fourth time.
    return databaseUnavailable(
      req,
      classifyDatabaseFailure(error),
      id,
      new URL("/login", req.url),
    );
  }

  if (candidates.length === 0) {
    // Do the work anyway so timing does not reveal account existence.
    await verifyPassword(password, "scrypt$00$00");
    return fail("Invalid email or password.");
  }

  if (candidates.length > 1) {
    return fail(
      "This email belongs to more than one operator. Enter your organisation.",
    );
  }

  const staff = candidates[0]!;

  if (!staff.passwordHash || !(await verifyPassword(password, staff.passwordHash))) {
    return fail("Invalid email or password.");
  }

  const ctx = await requestContext();
  try {
    const { token, expiresAt } = await createSession({
      staffUserId: staff.id,
      tenantId: staff.tenantId,
      ...ctx,
    });

    await prisma.staffUser.update({
      where: { id: staff.id },
      data: { lastLoginAt: new Date() },
    });

    // An explicit destination always wins — the operator asked for a
    // particular page. Otherwise: the router step first if there is no
    // router yet, and the dashboard once there is.
    const target = parsed.data.next?.startsWith("/")
      ? parsed.data.next
      : await landingFor(staff.tenantId);
    const res = NextResponse.redirect(new URL(target, req.url));
    res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(expiresAt));
    return res;
  } catch (error) {
    // The password was correct and the session write failed. The password
    // was not the problem, so the message must not imply that it was.
    return databaseUnavailable(
      req,
      classifyDatabaseFailure(error),
      id,
      new URL("/login", req.url),
    );
  }
}
