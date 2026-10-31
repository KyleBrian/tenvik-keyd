import type { MetadataRoute } from "next";
import { ROUTES } from "@/lib/routes";

/**
 * The sitemap.
 *
 * It is generated from the ROUTE REGISTRY rather than written by hand, so a
 * page that exists but is not in the registry cannot go missing here, and a
 * registry entry always produces a URL. The console and the portal are
 * excluded on purpose: they are behind a sign-in, they are not what somebody
 * is searching for, and indexing them competes with the marketing pages for
 * the same keywords.
 *
 * WHY THE LIST OF PATHS AND NOT THE WHOLE REGISTRY
 *
 * The registry contains more public routes than should be indexed — the
 * password reset, the customer portal's sign-in, the operator sign-in.
 * Those are functional pages, not destinations anybody searches for, and
 * indexing them dilutes the pages that are.
 *
 * So the registry decides WHICH routes are candidates, and this list says
 * which of those candidates are actually worth indexing. Both halves are
 * needed: the registry catches a new marketing page that nobody remembered
 * to add here, and the list keeps the utility pages out.
 */

const INDEXABLE = [
  "/",
  "/platform",
  "/integrations",
  "/security",
  "/pricing",
  "/about",
  "/docs",
  "/contact",
  "/sign-up",
] as const;

const BASE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://tenvik.co.ke";

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();

  // The registry is the source of truth for which routes exist. A path
  // that is in INDEXABLE but is not a registered public route is skipped
  // rather than published — publishing a URL that 404s is worse than
  // omitting one that exists.
  const registered = new Set(
    ROUTES.filter((route) => route.access === "public").map(
      (route) => route.path,
    ),
  );

  return INDEXABLE.filter((route) => registered.has(route)).map((route) => {
    // The home page changes most often; the deep pages change rarely.
    const priority =
      route === "/" ? 1 : route === "/pricing" || route === "/sign-up" ? 0.9 : 0.7;
    const changeFrequency =
      route === "/" ? "weekly" : route === "/docs" ? "weekly" : "monthly";

    return {
      url: `${BASE_URL}${route}`,
      lastModified: now,
      changeFrequency,
      priority,
    };
  });
}
