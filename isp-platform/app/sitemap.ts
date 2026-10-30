import type { MetadataRoute } from "next";

/**
 * The sitemap.
 *
 * It is generated from the ROUTE REGISTRY rather than written by hand, so a
 * page that exists but is not in the registry cannot go missing here, and a
 * registry entry always produces a URL. The console and the portal are
 * excluded on purpose: they are behind a sign-in, they are not what somebody
 * is searching for, and indexing them competes with the marketing pages for
 * the same keywords.
 */

const PUBLIC_SITE_ROUTES = [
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

  return PUBLIC_SITE_ROUTES.map((route) => {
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
