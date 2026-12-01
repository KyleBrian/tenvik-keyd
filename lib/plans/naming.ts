/**
 * The names a plan carries.
 *
 * A plan is the operator's own product, and the platform helps with two
 * of its names:
 *
 *   slug        the plan's own identifier in a URL
 *   radiusGroup the name the plan becomes on the network — the profile on
 *               the MikroTik, the group in FreeRADIUS
 *
 * Both are derived from the plan's NAME, because a name is what the
 * operator already chose and what they will recognise when they see it on
 * a router.
 *
 * WHY THEY LIVE HERE AND NOT IN THE ROUTE
 *
 * A Next.js route file may only export the HTTP methods and a handful of
 * configuration values. A helper exported from one is a build failure, and
 * the failure arrives at the end of a long build — so the naming lives in
 * a module, where it can be used by the API, the console and the tests
 * without the framework objecting.
 */

/**
 * A name, as a slug.
 *
 * The same words, lowercased, with anything that is not a letter or a
 * digit turned into a dash. A name in Swahili, or a product code like
 * "5M-Bundle", survives the trip.
 */
import { withTenant } from "@/lib/db";

export function slugify(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return cleaned.length > 0 ? cleaned.slice(0, 60) : "plan";
}

/**
 * The RADIUS group a plan gets when the operator does not name one.
 *
 * The group's name is the plan's name with the spaces turned into
 * dashes, because that is what the group becomes on the router and the
 * operator should recognise it there.
 */
export function groupNameFor(name: string): string {
  const slug = slugify(name);
  return slug === "plan" ? "default" : slug;
}

/**
 * A slug for the plan, unique inside this operator's tenant.
 *
 * The name is the source and the suffix is the disambiguator, because
 * "home-5mbps" and "home-5mbps-2" are both recognisable and a random
 * identifier is not.
 */
export async function uniqueSlug(
  tenantId: string,
  name: string,
): Promise<string> {
  const base = slugify(name);
  let candidate = base;

  for (let attempt = 1; attempt < 50; attempt += 1) {
    const taken = await withTenant(tenantId, (tx) =>
      tx.plan.findFirst({
        where: { tenantId, slug: candidate },
        select: { id: true },
      }),
    );
    if (!taken) return candidate;
    candidate = `${base}-${attempt + 1}`;
  }

  return `${base}-${Date.now()}`;
}
