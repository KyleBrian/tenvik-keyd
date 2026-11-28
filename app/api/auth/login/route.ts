import { landingFor } from "@/lib/landing";
import { z } from "zod";
import {
  verifyPassword,
  createSession,
  sessionCookieOptions,
  SESSION_COOKIE_NAME,
  ORGANISATION_COOKIE_NAME,
  requestContext,
} from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { classifyDatabaseFailure } from "@/lib/db/diagnostics";
import { databaseUnavailable, json, requestId, seeOther } from "@/lib/http";
import { limit, BUDGETS, clientAddress } from "@/lib/rate-limit";
import { recordLoginAttempt } from "@/lib/audit";
import {
  chooseOrganisation,
  findIdentityByEmail,
  recordOrganisationUse,
  staffRowsForEmail,
  verifyPasswordAcrossOrganisations,
  type Organisation,
} from "@/lib/identity";

const Body = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  next: z.string().optional(),
  tenantSlug: z.string().optional(),
});

/**
 * Login endpoint.
 *
 * ONE EMAIL, SEVERAL ORGANISATIONS
 *
 * The person signs in with one email and one password. Which
 * organisation they land in is a separate question, and the platform
 * answers it here:
 *
 *   1. The organisation they asked for, with a tenant slug.
 *   2. The one they used most recently.
 *   3. The first one by slug.
 *
 * When the choice is genuinely ambiguous — several organisations and no
 * signal — the person is sent to a picker rather than being dropped
 * somewhere arbitrary. "I was in the wrong account" is a support
 * question the platform should never create.
 *
 * THE PASSWORD IS CHECKED ACROSS EVERY ORGANISATION
 *
 * Because the identity layer gives a person ONE password, whichever
 * organisation they are signing into. The existing staff rows each carry
 * their own hash, so the check runs against all of them and the first
 * match wins.
 *
 * The work is done against EVERY row even after a match, so the response
 * time does not reveal which organisation matched — a platform that
 * leaks that through timing leaks which organisations somebody belongs
 * to.
 *
 * Failure responses are deliberately uniform: the same message and
 * roughly the same work for "no such user" and "wrong password", so the
 * response does not reveal which staff accounts exist.
 */
/**
 * The organisation the cookie names.
 *
 * Read from the request's own cookie header. A missing or unreadable
 * cookie is not an error — it just means the person has not chosen one.
 *
 * The header is passed in rather than read from somewhere shared,
 * because a module-level variable holding the current request's headers
 * is a race: two sign-ins arriving together would read each other's
 * cookies, and one of them would land in the wrong organisation.
 */
function organisationSlugFromCookie(header: string | null): string | null {
  if (!header) return null;

  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === ORGANISATION_COOKIE_NAME) {
      try {
        return decodeURIComponent(rest.join("=")) || null;
      } catch {
        // A malformed cookie is not worth failing the sign-in over.
        return null;
      }
    }
  }

  return null;
}

export async function POST(req: Request) {
  const id = requestId();

  // The sign-in form posts form-encoded fields. A client that sends JSON
  // instead gets a 400 that says so, rather than a 500 from a parser that
  // threw. The failure was never the caller's fault, and it did not stop
  // the attempt from being recorded.
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    await recordLoginAttempt({
      email: null,
      ip: clientAddress(req),
      userAgent: req.headers.get("user-agent"),
      ok: false,
      reason: "bad_request",
    });
    return json({ error: "send the sign-in fields as a form" }, { status: 400 });
  }

  const parsed = Body.safeParse({
    email: form.get("email"),
    password: form.get("password"),
    next: form.get("next") ?? undefined,
    tenantSlug: form.get("tenantSlug") ?? undefined,
  });

  const fail = (msg: string) =>
    seeOther(new URL(`/login?error=${encodeURIComponent(msg)}`, req.url));

  if (!parsed.success) return fail("Enter a valid email and password.");

  const { email, password } = parsed.data;
  const prisma = getPrisma();

  // The organisation the person asked for.
  //
  // Two sources, in this order:
  //
  //   1. The tenant slug in the form — an explicit request, from the
  //      person who was told the email belongs to more than one
  //      organisation.
  //   2. The organisation cookie — the one they were last working in.
  //
  // The cookie is what makes the choice stick. Without it, a person who
  // switched to Westlands would be moved back to Kisingi the next time
  // they signed in, and "which organisation am I in" would never have a
  // stable answer.
  const tenantSlug =
    parsed.data.tenantSlug ??
    organisationSlugFromCookie(req.headers.get("cookie"));

  // Brute-force protection.
  //
  // The two limits — one per address, one per email — are applied BEFORE the
  // password is checked, so the cost of every attempt is paid by the
  // attacker, not by the operator's server.
  const limited = await limit(req, BUDGETS.login, { email });
  if (limited) {
    await recordLoginAttempt({
      email,
      ip: clientAddress(req),
      userAgent: req.headers.get("user-agent"),
      ok: false,
      reason: "rate_limited",
    });

    // A BROWSER GETS A PAGE BACK.
    //
    // The limit is a 429 with a JSON body, which is right for an API. But
    // this endpoint is also a plain form POST, and a browser that is sent a
    // 429 document lands on a wall of JSON: "Too many requests", no form,
    // no way back. An operator who mistyped their password a few times was
    // thrown out of the sign-in page into a debugging artefact.
    //
    // So a browser is sent back to the login page with the reason spelled
    // out, exactly like every other failure on this route. A client that
    // asked for JSON still gets its JSON.
    const wantsJson = (req.headers.get("accept") ?? "").includes(
      "application/json",
    );
    const askedForHtml = (req.headers.get("accept") ?? "").includes(
      "text/html",
    );
    if (wantsJson && !askedForHtml) return limited;

    const retryAfter = limited.headers.get("retry-after");
    return fail(
      retryAfter
        ? `Too many sign-in attempts. Try again in ${retryAfter} seconds.`
        : "Too many sign-in attempts. Wait a moment and try again.",
    );
  }

  // Resolve the person across every organisation.
  //
  // This is the one cross-tenant read in the platform, and it is
  // unavoidable: the email is how a person signs in, and which
  // organisations they belong to is not known until the email resolves.
  //
  // It returns only what the sign-in needs. Nothing about another
  // organisation's data is exposed — only the fact that the person has
  // a membership there.
  let rows;
  try {
    rows = await staffRowsForEmail(email);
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

  const active = rows.filter((row) => row.status === "active");

  if (active.length === 0) {
    // Do the work anyway so timing does not reveal account existence.
    await verifyPassword(password, "scrypt$00$00");
    await recordLoginAttempt({
      email,
      ip: clientAddress(req),
      userAgent: req.headers.get("user-agent"),
      ok: false,
      reason: "unknown_email",
    });
    return fail("Invalid email or password.");
  }

  const passwordOk = await verifyPasswordAcrossOrganisations(active, password);

  if (!passwordOk) {
    // Recorded so the platform can tell one person mistyping a password
    // from somebody working through a list. The rate limiter counts
    // requests; only this can tell the difference between a clumsy
    // operator and an attack.
    await recordLoginAttempt({
      tenantId: active[0]!.tenantId,
      email,
      ip: clientAddress(req),
      userAgent: req.headers.get("user-agent"),
      ok: false,
      reason: "bad_password",
    });
    return fail("Invalid email or password.");
  }

  // The person is authenticated. Which organisation is a separate
  // question, and the organisations come from the memberships — not
  // from the staff rows, because a staff row without a membership is a
  // legacy row the identity layer does not know about.
  const identity = await findIdentityByEmail(email);

  const organisations: Organisation[] = identity
    ? identity.organisations
    : active.map((row) => ({
        tenantId: row.tenantId,
        tenantName: row.tenantName,
        tenantSlug: row.tenantSlug,
        role: row.role,
        status: "active",
        lastUsedAt: null,
      }));

  const chosen = chooseOrganisation(organisations, tenantSlug);

  if (!chosen) {
    await recordLoginAttempt({
      email,
      ip: clientAddress(req),
      userAgent: req.headers.get("user-agent"),
      ok: false,
      reason: "no_organisation",
    });
    return fail(
      "Your account is not active in any organisation. Ask an administrator to restore it.",
    );
  }

  // The staff row the session points at.
  const staff =
    rows.find(
      (row) => row.tenantId === chosen.tenantId && row.status === "active",
    ) ?? rows.find((row) => row.tenantId === chosen.tenantId);

  if (!staff) {
    // The membership exists but there is no staff row to authorise
    // against. The person is not signed in.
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

    // The organisation they used is remembered, so the next sign-in
    // lands them where they left off.
    if (identity) {
      await recordOrganisationUse(identity.identityId, chosen.tenantId);
    }

    // The success is recorded too. "Who signed in and when" is the first
    // question asked after a suspected compromise, and there is no other
    // place the answer lives.
    await recordLoginAttempt({
      tenantId: chosen.tenantId,
      email,
      ip: clientAddress(req),
      userAgent: req.headers.get("user-agent"),
      ok: true,
    });

    // An explicit destination always wins — the operator asked for a
    // particular page. Otherwise: the router step first if there is no
    // router yet, and the dashboard once there is.
    const target = parsed.data.next?.startsWith("/")
      ? parsed.data.next
      : await landingFor(staff.tenantId);
    const res = seeOther(new URL(target, req.url));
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
