import { getPrisma } from "@/lib/db";
import { classifyDatabaseFailure, type DatabaseFailure } from "@/lib/db/diagnostics";
import { hashPassword } from "@/lib/auth";
import { normalisePhone } from "@/lib/phone";
import { normaliseEmail } from "@/lib/identity";

/**
 * Account registration.
 *
 * WHAT AN ACCOUNT IS
 *
 * An account is a PERSON: an identity, with one credential, and nothing
 * else. It is not an organisation, and it is not a set of staff rows.
 *
 * That is the whole change. The old signup created a tenant, an
 * administrator staff row and a chart of accounts, and the person was
 * the third thing in that list — a way to reach the first two.
 *
 * Now the person is the first thing, and the organisation is created
 * afterwards, by the person, at /organisations. So:
 *
 *   sign up  ->  land on /organisations  ->  create an organisation
 *   ->  enter the console
 *
 * A signup that creates an organisation as a side effect cannot be
 * undone, cannot be called from anywhere else, and forces every new
 * account into a shape. A signup that creates a person can be
 * followed by as many organisations as they like, and each one is
 * created by the same code path.
 *
 * THE PHONE NUMBER IS NOT OPTIONAL
 *
 * It is how M-Pesa payment confirmations reach the operator, and it is
 * how the platform tells one operator's account from another's when a
 * customer pays. An operator account without one is an account that
 * cannot be told apart from a stranger's on a payment callback.
 *
 * It is stored in its canonical form — country code, then the national
 * digits — so that "0712345009" and "+254 712 345 009" are the same
 * handset to every comparison the platform makes.
 */

export interface RegisterInput {
  yourName?: string;
  email?: string;
  password?: string;
  phone?: string;
  /** Sales information. Recorded on the lead, not on the account. */
  organisation?: string;
  subscriberCount?: string;
}

export type RegisterResult =
  | { ok: true; identityId: string; email: string }
  | {
      ok: false;
      error: string;
      /**
       * Why it failed, so the caller can respond differently.
       *
       * "validation" is the person's mistake and is shown to them.
       * "conflict" is also their problem and is shown to them.
       * "database" is nobody's mistake, it is the deployment, and it
       * must not be dressed up as a validation error — otherwise a
       * broken connection looks like a broken form, and the operator
       * spends an hour filling in the same form.
       */
      kind: "validation" | "conflict" | "database";
      failure?: DatabaseFailure;
    };

export async function registerIdentity(
  input: RegisterInput,
): Promise<RegisterResult> {
  const yourName = (input.yourName ?? "").trim();
  const email = normaliseEmail(input.email ?? "");
  const password = input.password ?? "";
  const phone = (input.phone ?? "").trim();

  if (yourName.length < 2 || yourName.length > 120) {
    return { ok: false, kind: "validation", error: "Enter your name." };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    return { ok: false, kind: "validation", error: "That email address does not look right." };
  }
  if (password.length < 8) {
    return {
      ok: false,
      kind: "validation",
      error: "Choose a password of at least eight characters.",
    };
  }
  if (password.length > 200) {
    return { ok: false, kind: "validation", error: "That password is too long." };
  }
  if (phone.length === 0) {
    return {
      ok: false,
      kind: "validation",
      error: "Enter the phone number M-Pesa will reach you on.",
    };
  }
  const phoneDigits = phone.replace(/\D/g, "");
  if (phoneDigits.length < 9 || phoneDigits.length > 15) {
    return {
      ok: false,
      kind: "validation",
      error: "That phone number does not look right.",
    };
  }
  const canonicalPhone = normalisePhone(phone);

  const prisma = getPrisma();
  const passwordHash = await hashPassword(password);

  try {
    // An existing identity is reused, and the credential on it is
    // REPLACED.
    //
    // This is the "I already have an account, I just run another ISP"
    // case, and it is also what somebody who mistyped their email on
    // signup hits the second time. The person is one identity with
    // several memberships, not several identities — the platform's
    // sign-in flow depends on that: one email, one password, several
    // organisations.
    //
    // The address is normalised on the way in, so "Aisha@Example.com"
    // and "aisha@example.com" are one account and not two.
    const existing = await prisma.identity.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      const updated = await prisma.identity.update({
        where: { id: existing.id },
        data: { fullName: yourName, phone: canonicalPhone, passwordHash },
        select: { id: true, email: true },
      });

      return { ok: true, identityId: updated.id, email: updated.email };
    }

    const created = await prisma.identity.create({
      data: {
        email,
        fullName: yourName,
        phone: canonicalPhone,
        passwordHash,
        // The address has not been proven yet. The person proved they
        // can sign in, which is a different thing. Proof of the mailbox
        // comes from a token read out of it.
      },
      select: { id: true, email: true },
    });

    return { ok: true, identityId: created.id, email: created.email };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    if (message.includes("Unique constraint")) {
      return {
        ok: false,
        kind: "conflict",
        error: "That email is already in use. Try signing in instead.",
      };
    }

    // A connection failure is not a validation error. It used to be reported
    // as "We could not create that account. Please try again.", which is
    // indistinguishable from a rejected password and sends the operator
    // looking in the wrong place.
    const failure = classifyDatabaseFailure(error);
    if (failure.kind !== "unknown") {
      console.error("[register] the database refused the request", {
        kind: failure.kind,
        message,
      });
      return {
        ok: false,
        kind: "database",
        error: "The service is temporarily unavailable. Please try again.",
        failure,
      };
    }

    console.error("[register] failed to create the account", error);
    return {
      ok: false,
      kind: "validation",
      error: "We could not create that account. Please try again.",
    };
  }
}
