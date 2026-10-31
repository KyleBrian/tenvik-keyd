import { NextResponse } from "next/server";
import { landingFor } from "@/lib/landing";
import { z } from "zod";
import {
  createSession,
  sessionCookieOptions,
  SESSION_COOKIE_NAME,
  requestContext,
} from "@/lib/auth";
import { registerOperator } from "@/lib/auth/register";
import { databaseUnavailable, requestId } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const Body = z.object({
  organisation: z.string().min(1),
  yourName: z.string().min(1),
  email: z.string().min(1),
  password: z.string().min(1),
  phone: z.string().optional(),
  subscriberCount: z.string().optional(),
});

/**
 * Create an operator account.
 *
 * Creates the tenant, its first administrator, the chart of accounts and the
 * starter plans, signs the new administrator in, and sends them to the
 * console. It is a plain HTML form post, so it works without JavaScript.
 *
 * The subscriber count and phone number are recorded on the LEAD table, not
 * on the account. They are sales information, not account settings, and
 * keeping them apart means the operator's account is not carrying fields
 * the product never reads.
 */
export async function POST(req: Request) {
  // Each registration creates a tenant, a chart of accounts and a set of
  // starter plans, so it is not free. Limited per address and per email:
  // an address can try a handful of email addresses and an email address
  // can be tried from a handful of addresses, and neither gets far.
  const id = requestId();
  const form = await req.formData();
  const parsed = Body.safeParse({
    organisation: form.get("organisation"),
    yourName: form.get("yourName"),
    email: form.get("email"),
    password: form.get("password"),
    phone: form.get("phone") ?? undefined,
    subscriberCount: form.get("subscriberCount") ?? undefined,
  });

  // The limit is applied AFTER the form is read, because the per-email
  // budget needs the email.
  //
  // That matters. Without the email in the context, the email scope has
  // nothing to key on and collapses onto the address — which turns two
  // budgets into one, with the tighter of the two, and means the
  // per-email budget is not doing the job it was written for at all.
  //
  // The email is normalised first, so "Aisha@Example.com" and
  // "aisha@example.com" are counted against the same budget. Otherwise
  // the limit is trivially bypassed by changing the capitalisation.
  const email = parsed.success
    ? parsed.data.email.trim().toLowerCase()
    : "";

  const limited = await limit(req, BUDGETS.register, { email });
  if (limited) return limited;

  const fail = (msg: string) =>
    NextResponse.redirect(
      new URL(`/sign-up?error=${encodeURIComponent(msg)}`, req.url),
    );

  if (!parsed.success) return fail("Fill in every field.");

  const input = parsed.data;
  const result = await registerOperator(input);

  if (!result.ok) {
    // A database failure is not a validation failure. It used to come back
    // as a redirect saying "We could not create that account", which is
    // indistinguishable from a rejected password, and it left the browser
    // with a 500 and an empty body. Now it is a 503 with a reference number
    // that appears in the server log next to the real error.
    if (result.kind === "database" && result.failure) {
      return databaseUnavailable(
        req,
        result.failure,
        id,
        new URL("/sign-up", req.url),
      );
    }
    return fail(result.error);
  }

  // Record the commercial detail alongside the account.
  try {
    const { getPrisma } = await import("@/lib/db");
    const prisma = getPrisma();
    await prisma.lead.create({
      data: {
        name: input.yourName,
        email: input.email.toLowerCase(),
        company: input.organisation,
        phone: input.phone ?? null,
        subscriberCount: input.subscriberCount ?? null,
        message: "Created an operator account from the website signup.",
        source: "signup",
      },
    });
  } catch (error) {
    // The account is created. Failing to record the lead must not undo it.
    console.error("[register] could not record the lead", error);
  }

  const ctx = await requestContext();
  const { token, expiresAt } = await createSession({
    staffUserId: result.staffUserId,
    tenantId: result.tenantId,
    ...ctx,
  });

  // The first thing a new operator needs is the router connected, not an
  // empty dashboard. Once a router is registered, the dashboard is where
  // they land.
  const target = new URL(
    (await landingFor(result.tenantId)) + "?welcome=1",
    req.url,
  );
  const res = NextResponse.redirect(target);
  res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(expiresAt));
  return res;
}
