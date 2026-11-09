import { getPrisma } from "@/lib/db";
import { classifyDatabaseFailure, type DatabaseFailure } from "@/lib/db/diagnostics";
import { hashPassword } from "@/lib/auth";
import { bootstrapTenant } from "@/lib/tenant/bootstrap";
import { normalisePhone } from "@/lib/phone";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Self-service operator registration.
 *
 * This is the product's own signup: it creates a TENANT and its first
 * administrator, and signs them in. It is not the website's evaluation
 * account, which is Clerk's job and lives at /sign-in.
 *
 * The whole thing is one transaction. A tenant without its chart of
 * accounts is a tenant whose first invoice fails, and a tenant without an
 * administrator is a tenant nobody can log into — so either both exist or
 * neither does.
 *
 * What a new operator gets:
 *   - a tenant, with a slug derived from the organisation name
 *   - an admin staff user
 *   - the chart of accounts the ledger posts into
 *   - five starter plans they can rename or delete
 *   - a 14-day trial plan, already there
 *
 * What it does NOT get: a Daraja paybill, a FreeRADIUS secret, a KRA
 * taxpayer registration or an eTIMS certificate. Those are the operator's
 * to arrange, and pretending otherwise is how a signup turns into a support
 * ticket.
 */

export interface RegisterInput {
  organisation?: string;
  yourName?: string;
  email?: string;
  password?: string;
  phone?: string;
  subscriberCount?: string;
}

export type RegisterResult =
  | { ok: true; tenantId: string; staffUserId: string; slug: string }
  | {
      ok: false;
      error: string;
      /**
       * Why it failed, so the caller can respond differently.
       *
       * "validation" is the person's mistake and is shown to them. "conflict"
       * is also their problem and is shown to them. "database" is nobody's
       * mistake, it is the deployment, and it must not be dressed up as a
       * validation error — otherwise a broken connection looks like a broken
       * form, and the operator spends an hour filling in the same form.
       */
      kind: "validation" | "conflict" | "database";
      failure?: DatabaseFailure;
    };

/** A URL-safe slug from an organisation name. */
export function slugifyOrganisation(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base.length >= 2 ? base : "operator";
}

export async function registerOperator(
  input: RegisterInput,
): Promise<RegisterResult> {
  const organisation = (input.organisation ?? "").trim();
  const yourName = (input.yourName ?? "").trim();
  const email = (input.email ?? "").trim().toLowerCase();
  const password = input.password ?? "";
  const phone = (input.phone ?? "").trim();

  if (organisation.length < 2 || organisation.length > 120) {
    return { ok: false, kind: "validation", error: "Enter your organisation's name." };
  }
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

  // THE PHONE NUMBER IS NOT OPTIONAL.
  //
  // It is how M-Pesa payment confirmations reach the operator, and it is how
  // the platform tells one operator's account from another's when a customer
  // pays. An operator account without one is an account that cannot be told
  // apart from a stranger's on a payment callback.
  //
  // It is stored in its canonical form — country code, then the national
  // digits — so that "0712345009" and "+254 712 345 009" are the same
  // handset to every comparison the platform makes.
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
  const supabase = getSupabaseAdmin();
  const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
    user_metadata: { full_name: yourName, phone: canonicalPhone, organisation },
  });

  if (authError || !authUser.user) {
    if (authError?.message.toLowerCase().includes("already registered")) {
      return {
        ok: false,
        kind: "conflict",
        error: "That email is already in use. Try signing in instead.",
      };
    }
    console.error("[register] Supabase could not create the auth identity", authError);
    return {
      ok: false,
      kind: "database",
      error: "The service is temporarily unavailable. Please try again.",
    };
  }

  try {
    // Slug has to be unique. A collision gets a numeric suffix rather than
    // being rejected — two ISPs really can be called the same thing.
    const base = slugifyOrganisation(organisation);
    let slug = base;
    for (let attempt = 2; attempt < 50; attempt++) {
      const existing = await prisma.tenant.findUnique({
        where: { slug },
        select: { id: true },
      });
      if (!existing) break;
      slug = `${base}-${attempt}`;
    }

    const created = await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: organisation,
          slug,
          mpesaEnvironment: "sandbox",
        },
        select: { id: true },
      });

      // The tenant context is set the moment the tenant exists.
      //
      // Everything after this point in the transaction is work FOR that
      // tenant — the staff row, the membership, the chart of accounts,
      // the plans — and the database enforces that with row-level
      // security. The membership in particular has a tenant-scoped
      // policy, so an insert with no tenant context is refused.
      //
      // It is set with `true`, which makes it transaction-local: it is
      // discarded when the transaction ends, so it cannot leak onto a
      // pooled connection and give the next tenant this one's view.
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;

      // The identity is reused when the email already has one.
      //
      // This is the "I already run an ISP and I am starting another one"
      // case. The person is one identity with two memberships, not two
      // identities, and the platform's sign-in flow depends on that: one
      // email, one password, several organisations.
      //
      // The lookup is case-insensitive, because the identity's email was
      // normalised when it was first written and the registration may
      // have used different capitalisation.
      const existingIdentity = await tx.identity.findUnique({
        where: { email },
        select: { id: true },
      });

      const identity =
        existingIdentity ??
        (await tx.identity.create({
          data: {
            email,
            fullName: yourName,
            phone: canonicalPhone,
          },
          select: { id: true },
        }));

      const staff = await tx.staffUser.create({
        data: {
          tenantId: tenant.id,
          identityId: identity.id,
          email,
          passwordHash,
          fullName: yourName,
          role: "admin",
          status: "active",
          phone: canonicalPhone,
        },
        select: { id: true },
      });

      // The membership is what tells the sign-in flow this person
      // belongs here, so it is written alongside the staff row.
      await tx.tenantMembership.create({
        data: {
          identityId: identity.id,
          tenantId: tenant.id,
          role: "admin",
          status: "active",
          lastUsedAt: new Date(),
        },
      });

      await bootstrapTenant(tx as never, tenant.id, { mode: "create" });

      return { tenantId: tenant.id, staffUserId: staff.id };
    });

    await supabase.auth.admin.updateUserById(authUser.user.id, {
      user_metadata: {
        full_name: yourName,
        phone: canonicalPhone,
        organisation,
        tenant_id: created.tenantId,
        staff_user_id: created.staffUserId,
      },
    });

    return { ok: true, ...created, slug };
  } catch (error) {
    await supabase.auth.admin.deleteUser(authUser.user.id).catch((cleanupError) => {
      console.error("[register] could not roll back Supabase auth identity", cleanupError);
    });
    const message = error instanceof Error ? error.message : String(error);
    // The only uniqueness constraint that can realistically fire is the
    // email, and only against the same tenant — which cannot happen here
    // because the tenant was just created.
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

    console.error("[register] failed to create operator account", error);
    return {
      ok: false,
      kind: "validation",
      error: "We could not create that account. Please try again.",
    };
  }
}
