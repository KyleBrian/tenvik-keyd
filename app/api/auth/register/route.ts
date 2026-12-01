import { z } from "zod";
import {
  createSession,
  sessionCookieOptions,
  SESSION_COOKIE_NAME,
  requestContext,
} from "@/lib/auth";
import { registerIdentity } from "@/lib/auth/register";
import { databaseUnavailable, requestId, seeOther } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const Body = z.object({
  yourName: z.string().min(1),
  email: z.string().min(1),
  password: z.string().min(1),
  phone: z.string().min(1),
  organisation: z.string().optional(),
  subscriberCount: z.string().optional(),
});

/**
 * Create an account.
 *
 * Creates the PERSON and signs them in. It does not create an
 * organisation — that is a separate, deliberate step the person takes
 * at /organisations, and it is the only path that writes a membership.
 *
 * The session it creates has no organisation in it, which is the
 * correct shape for a person who has not joined one yet: they can list
 * their organisations (none), create one, and accept an invitation into
 * one.
 *
 * The subscriber count is recorded on the LEAD table, not on the
 * account. It is sales information, not account settings, and keeping
 * them apart means the operator's account is not carrying fields the
 * product never reads.
 *
 * The phone number IS account settings: it is how M-Pesa payment
 * confirmations reach the operator, so it is required rather than
 * optional.
 *
 * It is a plain HTML form post, so it works without JavaScript.
 */
export async function POST(req: Request) {
  // Each registration writes a credential and a session, so it is not
  // free. Limited per address and per email: an address can try a
  // handful of email addresses and an email address can be tried from a
  // handful of addresses, and neither gets far.
  const id = requestId();

  const fail = (msg: string) =>
    seeOther(
      new URL(`/sign-up?error=${encodeURIComponent(msg)}`, req.url),
    );

  // The signup form posts form-encoded fields. A client that sends
  // something else — JSON, most often — used to get a 500 from the parser
  // that threw, with a stack trace in the log and an empty body in the
  // browser. It is a bad request, not a broken server, so it says so.
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    // The attempt is still counted. A malformed request is still a
    // request from an address, and letting those through unthrottled
    // would make the budget meaningless.
    const limited = await limit(req, BUDGETS.register, { email: "" });
    if (limited) return limited;
    return fail("Send the form fields as a form.");
  }

  const phone = String(form.get("phone") ?? "").trim();
  const parsed = Body.safeParse({
    yourName: form.get("yourName"),
    email: form.get("email"),
    password: form.get("password"),
    phone,
    organisation: form.get("organisation") ?? undefined,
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

  if (!parsed.success) {
    // The phone number gets its own message. It is the one field people
    // leave out, and "fill in every field" does not say which one.
    if (phone.length === 0) {
      return fail("Enter the phone number M-Pesa will reach you on.");
    }
    return fail("Fill in every field.");
  }

  const input = parsed.data;
  const result = await registerIdentity(input);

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
        email: result.email,
        company: input.organisation ?? null,
        phone: phone || null,
        subscriberCount: input.subscriberCount ?? null,
        message: "Created a Tenvik account from the website signup.",
        source: "signup",
      },
    });
  } catch (error) {
    // The account is created. Failing to record the lead must not undo it.
    console.error("[register] could not record the lead", error);
  }

  const ctx = await requestContext();
  const { token, expiresAt } = await createSession({
    identityId: result.identityId,
    ...ctx,
  });

  /*
   * The confirmation.
   *
   * A signup that signs somebody in and says nothing leaves them with an
   * account they cannot prove they have. If the address was mistyped —
   * one character, and the confirmation never arrives — the account is
   * theirs and nobody knows it exists.
   *
   * The account is already open by the time this runs, so a mail
   * provider that is down must not undo the signup. The outcome is
   * logged instead: "sent" or "skipped, and why".
   */
  try {
    const { accountCreatedEmail, sendMail } = await import("@/lib/mailer");
    const nextUrl = new URL("/organisations?welcome=1", req.url).toString();
    const mail = await sendMail(
      accountCreatedEmail({
        to: result.email,
        fullName: input.yourName,
        nextUrl,
        organisationName: input.organisation,
      }),
    );

    if (mail.status === "skipped") {
      console.warn(
        `[register] the confirmation to ${result.email} was not sent: ${mail.reason}`,
      );
    }
  } catch (error) {
    console.error("[register] the confirmation could not be sent", error);
  }

  // The organisation home. The person has no organisation yet, and this
  // is where they create one — or accept an invitation into one.
  const target = new URL("/organisations?welcome=1", req.url);
  const res = seeOther(target);
  res.cookies.set(SESSION_COOKIE_NAME, token, sessionCookieOptions(expiresAt));
  return res;
}
