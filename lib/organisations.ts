/**
 * Organisations.
 *
 * The platform-level operations on an organisation, for somebody who is
 * not necessarily inside one.
 *
 * WHERE THIS SITS
 *
 * lib/identity.ts is about the PERSON: who they are, what they may
 * enter, and the one primitive that writes a membership. This file is
 * about the ORGANISATION: creating it, summarising it, archiving it.
 *
 * The two are kept apart because they answer to different rules. The
 * person is platform-level; the organisation is tenant-scoped, and
 * everything that reads inside one goes through withTenant().
 *
 * THE COUNTS ARE COMPUTED THE HARD WAY, ON PURPOSE
 *
 * The organisation home shows how many members, sites and subscribers
 * each of your organisations has. Those numbers live in tenant-scoped
 * tables, and a platform-level session has no tenant context — so
 * there is no single query that answers the question.
 *
 * The answer is built the slow, correct way: iterate the caller's own
 * memberships, and for each one call withTenant() and read inside it.
 * That is one transaction per organisation the caller belongs to, and
 * it cannot read an organisation they do not belong to, because the
 * iteration is over THEIR memberships and not over the table.
 *
 * The fast alternative — a platform-wide count across every tenant —
 * is exactly the thing that must not exist here.
 */

import { getPrisma, withTenant } from "@/lib/db";
import { bootstrapTenant } from "@/lib/tenant/bootstrap";
import { addToOrganisationWithin, normaliseEmail } from "@/lib/identity";
import { normalisePhone } from "@/lib/phone";
import { writeAudit } from "@/lib/audit";
import { platformTrialWindow } from "@/lib/platform/trial";
import { billableSubscriberCountWithin } from "@/lib/platform/metering";

/**
 * A URL-safe slug from an organisation name.
 *
 * Two ISPs really can be called the same thing, so a collision gets a
 * numeric suffix rather than being rejected. The slug is the
 * organisation's permanent address — /organisations/[slug] — and it does
 * not change.
 */
export function isOrganisationOperational(status: string): boolean {
  return status === "active";
}

export function slugifyOrganisation(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base.length >= 2 ? base : "operator";
}

export interface OrganisationSummary {
  tenantId: string;
  slug: string;
  name: string;
  /** The caller's role in this organisation. */
  role: string;
  /** The membership status: active or disabled. */
  status: string;
  /** The organisation's own status: active or archived. */
  tenantStatus: string;
  lastUsedAt: Date | null;
  members: number;
  sites: number;
  subscribers: number;
  /** Distinct customer accounts with an active or grace service. */
  billableSubscribers: number;
}

/**
 * Every organisation the caller belongs to, with its counts.
 *
 * Iterates the caller's OWN memberships. There is no path here that
 * reads the memberships table as a whole.
 */
export async function organisationSummaries(
  identityId: string,
): Promise<OrganisationSummary[]> {
  const prisma = getPrisma();

  const memberships = await prisma.tenantMembership.findMany({
    where: { identityId },
    include: { tenant: true },
    orderBy: [{ lastUsedAt: "desc" }, { tenant: { slug: "asc" } }],
  });

  const summaries: OrganisationSummary[] = [];

  for (const membership of memberships) {
    const counts = await withTenant(membership.tenantId, async (tx) => {
      const [members, sites, subscribers, billableSubscribers] = await Promise.all([
        tx.tenantMembership.count({
          where: { tenantId: membership.tenantId, status: "active" },
        }),
        tx.site.count({ where: { tenantId: membership.tenantId } }),
        tx.subscription.count({
          where: {
            tenantId: membership.tenantId,
            status: { not: "cancelled" },
          },
        }),
        billableSubscriberCountWithin(tx),
      ]);

      return { members, sites, subscribers, billableSubscribers };
    });

    summaries.push({
      tenantId: membership.tenantId,
      slug: membership.tenant.slug,
      name: membership.tenant.name,
      role: membership.role,
      status: membership.status,
      tenantStatus: membership.tenant.status,
      lastUsedAt: membership.lastUsedAt,
      ...counts,
    });
  }

  return summaries;
}

/**
 * One organisation, by its slug.
 *
 * The slug is looked up in the tenant table and then checked against
 * the caller's memberships. A slug that exists but that the caller does
 * not belong to returns null, not a 403 with the organisation's name in
 * it: the page must not confirm that an organisation they cannot see
 * exists.
 */
export async function organisationForMember(
  identityId: string,
  slug: string,
): Promise<OrganisationSummary | null> {
  const prisma = getPrisma();

  const membership = await prisma.tenantMembership.findFirst({
    where: { identityId, tenant: { slug: slug } },
    include: { tenant: true },
  });

  if (!membership) return null;

  const counts = await withTenant(membership.tenantId, async (tx) => {
    const [members, sites, subscribers, billableSubscribers] = await Promise.all([
      tx.tenantMembership.count({
        where: { tenantId: membership.tenantId, status: "active" },
      }),
      tx.site.count({ where: { tenantId: membership.tenantId } }),
      tx.subscription.count({
        where: { tenantId: membership.tenantId, status: { not: "cancelled" } },
      }),
      billableSubscriberCountWithin(tx),
    ]);

    return { members, sites, subscribers, billableSubscribers };
  });

  return {
    tenantId: membership.tenantId,
    slug: membership.tenant.slug,
    name: membership.tenant.name,
    role: membership.role,
    status: membership.status,
    tenantStatus: membership.tenant.status,
    lastUsedAt: membership.lastUsedAt,
    ...counts,
  };
}

/**
 * The caller's membership in the organisation named by a slug.
 *
 * The platform routes are reachable by a session that is in NO
 * organisation, so "is this person allowed to see this organisation?"
 * cannot be answered from the session. It is answered from the
 * membership.
 *
 * Returns null when the slug names no organisation, or names one the
 * caller does not belong to. The two are deliberately the same answer:
 * a page must not confirm that an organisation somebody cannot see
 * exists.
 */
export async function membershipForSlug(
  identityId: string,
  slug: string,
): Promise<{ tenantId: string; role: string; tenantName: string; tenantSlug: string } | null> {
  const prisma = getPrisma();

  const membership = await prisma.tenantMembership.findFirst({
    where: { identityId, status: "active", tenant: { slug } },
    select: {
      role: true,
      tenant: { select: { id: true, name: true, slug: true } },
    },
  });

  if (!membership) return null;

  return {
    tenantId: membership.tenant.id,
    role: membership.role,
    tenantName: membership.tenant.name,
    tenantSlug: membership.tenant.slug,
  };
}

export type CreateOrganisationResult =
  | { ok: true; tenantId: string; slug: string }
  | {
      ok: false;
      kind: "validation" | "conflict" | "database";
      error: string;
    };

/**
 * Create an organisation.
 *
 * The tenant, the membership, the staff row and the structural ledger
 * accounts are written in ONE transaction. A tenant without a chart of accounts is a
 * tenant whose first invoice fails; a tenant without an administrator
 * is a tenant nobody can log into — so either both exist or neither
 * does.
 *
 * The membership is written through addToOrganisationWithin(), which is
 * the same primitive the invitation acceptance uses. There is no second
 * way to write a membership in this codebase.
 *
 * What a new organisation gets:
 *   - a tenant, with a slug derived from the organisation name
 *   - an administrator staff row, and the membership that grants it
 *   - the chart of accounts the ledger posts into
 *
 * It gets NO packages, sample subscribers, vouchers, or assumed service
 * limits. The operator creates the products and policies their business sells.
 *
 * What it does NOT get: a Daraja paybill, a FreeRADIUS secret, a KRA
 * taxpayer registration or an eTIMS certificate. Those are the operator's
 * to arrange, and pretending otherwise is how a signup turns into a
 * support ticket.
 */
export async function createOrganisation(params: {
  identityId: string;
  name: string;
  email: string;
  fullName: string;
  phone?: string | null;
  role?: string;
  planCode: "starter" | "growth" | "scale";
  planVersion: number;
}): Promise<CreateOrganisationResult> {
  const name = params.name.trim();
  const email = normaliseEmail(params.email);
  const role = params.role ?? "admin";

  if (name.length < 2 || name.length > 120) {
    return {
      ok: false,
      kind: "validation",
      error: "Enter your organisation's name.",
    };
  }

  const prisma = getPrisma();

  try {
    const created = await prisma.$transaction(async (tx) => {
      // The slug has to be unique. A collision gets a numeric suffix
      // rather than being rejected — two ISPs really can be called the
      // same thing.
      const base = slugifyOrganisation(name);
      let slug = base;
      for (let attempt = 2; attempt < 50; attempt++) {
        const existing = await tx.tenant.findUnique({
          where: { slug },
          select: { id: true },
        });
        if (!existing) break;
        slug = `${base}-${attempt}`;
      }

      const tenant = await tx.tenant.create({
        data: { name, slug, mpesaEnvironment: "sandbox" },
        select: { id: true },
      });

      // The tenant context is set the moment the tenant exists.
      //
      // Everything after this point in the transaction is work FOR that
      // tenant — the staff row, the membership, and the chart of accounts
      // — and the database enforces that with row-level
      // security.
      //
      // It is set with `true`, which makes it transaction-local: it is
      // discarded when the transaction ends, so it cannot leak onto a
      // pooled connection and give the next tenant this one's view.
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;

      // Start the organisation's Tenvik trial in the same transaction as
      // tenant creation. This is not the ISP-customer trial on Subscription.
      const trial = platformTrialWindow();
      await tx.platformTrial.create({
        data: {
          tenantId: tenant.id,
          startedAt: trial.startedAt,
          endsAt: trial.endsAt,
        },
      });

      // The public pricing CTA selects the package for this 14-day trial.
      // Resolve only an active, published version; never trust a client price
      // or entitlement document.
      const selectedPlan = await tx.platformPlanVersion.findFirst({
        where: {
          code: params.planCode,
          version: params.planVersion,
          status: "active",
        },
        select: { id: true },
      });
      if (!selectedPlan) {
        throw new Error("The selected published Tenvik plan is unavailable.");
      }

      await tx.platformSubscription.create({
        data: {
          tenantId: tenant.id,
          planVersionId: selectedPlan.id,
          status: "trialing",
          activatedAt: trial.startedAt,
          currentPeriodStart: trial.startedAt,
          currentPeriodEnd: trial.endsAt,
        },
      });

      // The membership and the staff row. The same primitive the
      // invitation acceptance uses — there is no other way in.
      await addToOrganisationWithin(tx as never, {
        identityId: params.identityId,
        tenantId: tenant.id,
        role,
        email,
        fullName: params.fullName,
        phone: params.phone ?? null,
      });

      await bootstrapTenant(tx as never, tenant.id, { mode: "create" });

      // The audit row goes in the same transaction as the organisation.
      //
      // "Who created this organisation, and when" is the first question
      // anybody asks about one that turns out to be a problem, and a
      // row written after the fact is a row that might not be there.
      await writeAudit(
        tx as never,
        {
          tenantId: tenant.id,
          actorIdentityId: params.identityId,
          actorStaffId: null,
          actorRole: role,
          ip: null,
          userAgent: null,
          requestId: null,
        },
        "organisation.created",
        "tenant",
        tenant.id,
        { after: { name, slug, role, platformPlanCode: params.planCode, platformPlanVersion: params.planVersion } },
      );

      return { tenantId: tenant.id, slug };
    });

    return { ok: true, ...created };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Unique constraint")) {
      return {
        ok: false,
        kind: "conflict",
        error: "That organisation name is already taken. Try another.",
      };
    }

    console.error("[organisations] could not create the organisation", error);
    return {
      ok: false,
      kind: "database",
      error: "We could not create that organisation. Please try again.",
    };
  }
}

/**
 * Archive an organisation.
 *
 * A SOFT delete, and on purpose.
 *
 * Archiving stops the work and keeps the record: the members lose the
 * console, the organisation stops appearing as a place to do things, and
 * its sites, subscribers, invoices, payments and ledger entries stay
 * exactly where they are.
 *
 * A hard delete would destroy a billing history. An ISP's ledger is
 * what it is audited against — by the tax authority, by its own
 * directors, by the people who need to know what was owed in March.
 * Destroying it because somebody archived the organisation would be a
 * decision no platform should make on a person's behalf.
 *
 * Unarchiving is one column.
 */
export async function archiveOrganisation(tenantId: string): Promise<void> {
  await getPrisma().tenant.update({
    where: { id: tenantId },
    data: { status: "archived", archivedAt: new Date() },
  });
}

/**
 * Bring an organisation back.
 */
export async function restoreOrganisation(tenantId: string): Promise<void> {
  await getPrisma().tenant.update({
    where: { id: tenantId },
    data: { status: "active", archivedAt: null },
  });
}

/**
 * The phone number, normalised, for the account.
 *
 * It is how M-Pesa payment confirmations reach the operator, so it is
 * required rather than optional, and it is stored in one canonical form
 * so that "0712345009" and "+254 712 345 009" are the same handset to
 * every comparison the platform makes.
 */
export function canonicalPhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 9 || digits.length > 15) return null;
  return normalisePhone(phone);
}
