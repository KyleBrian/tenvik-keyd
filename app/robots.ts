import type { MetadataRoute } from "next";

/**
 * robots.txt
 *
 * The marketing pages are for search engines. The console, the portal and
 * the API are not: they are behind a sign-in, they hold subscriber data, and
 * a search engine indexing them buys nothing.
 */
export default function robots(): MetadataRoute.Robots {
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://tenvik.co.ke";

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/platform", "/integrations", "/security", "/pricing", "/about", "/docs", "/contact", "/sign-up", "/sign-in"],
        disallow: ["/api/", "/dashboard", "/portal", "/account", "/login", "/reset-password", "/forgot-password"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
    host: baseUrl,
  };
}
