/**
 * Which operator's portal is this?
 *
 * Every business table in this platform is protected by row-level security
 * bound to `app.tenant_id`, so a customer cannot be looked up before the
 * tenant is known. The customer-facing sign-in therefore resolves the
 * operator first, and everything after that happens inside withTenant().
 *
 * The operator is identified by its slug — "demo-isp" in the seeded build.
 * The sign-in form asks for it only when there is more than one operator,
 * because a customer should not have to know which company they are signing
 * in to when there is only one.
 */

import { getPrisma } from "@/lib/db";

export interface PortalTenant {
  id: string;
  name: string;
  slug: string;
}

/**
 * The operator whose portal is being used.
 *
 * With a slug, it is that operator. Without one, the default operator from
 * the environment, and if there is exactly one operator then that one.
 */
export async function resolvePortalTenant(
  slug?: string | null,
): Promise<PortalTenant | null> {
  const prisma = getPrisma();

  if (slug && slug.trim() !== "") {
    const tenant = await prisma.tenant.findUnique({
      where: { slug: slug.trim().toLowerCase() },
      select: { id: true, name: true, slug: true },
    });
    return tenant ?? null;
  }

  const configured = process.env.PORTAL_DEFAULT_TENANT_SLUG?.trim();
  if (configured) {
    const tenant = await prisma.tenant.findUnique({
      where: { slug: configured.toLowerCase() },
      select: { id: true, name: true, slug: true },
    });
    return tenant ?? null;
  }

  // No slug and no configured default. With exactly one operator there is
  // no ambiguity, so use it. With several, refuse rather than guess — a
  // customer who lands on the wrong operator's portal sees nothing useful.
  const tenants = await prisma.tenant.findMany({
    select: { id: true, name: true, slug: true },
    orderBy: { slug: "asc" },
    take: 2,
  });

  if (tenants.length === 1) return tenants[0]!;
  return null;
}

/** Whether the platform has more than one operator, so the form asks. */
export async function portalNeedsOperator(): Promise<boolean> {
  const count = await getPrisma().tenant.count();
  return count > 1;
}
