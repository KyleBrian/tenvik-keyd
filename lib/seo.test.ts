/**
 * SEO and discoverability checks.
 *
 * A marketing site that nobody can find, or that gets indexed for the wrong
 * thing, is a marketing site that does not work. These checks are cheap and
 * they catch the mistakes that are easy to make and hard to notice: a page
 * that lost its title, a favicon that was never copied, a sitemap that fell
 * behind the route registry.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import sitemap from "../app/sitemap";
import robots from "../app/robots";
import { ROUTES } from "./routes";

const PUBLIC_DIR = join(process.cwd(), "public");
const APP_DIR = join(process.cwd(), "src", "app");

describe("brand assets", () => {
  it("ships the favicon set", () => {
    for (const file of [
      "favicon.ico",
      "favicon-16x16.png",
      "favicon-32x32.png",
      "apple-touch-icon.png",
      "android-chrome-192x192.png",
      "android-chrome-512x512.png",
      "site.webmanifest",
    ]) {
      expect(existsSync(join(PUBLIC_DIR, file)), `${file} is missing`).toBe(true);
    }
  });

  it("ships the Next.js file-based icons", () => {
    expect(existsSync(join(APP_DIR, "icon.png"))).toBe(true);
    expect(existsSync(join(APP_DIR, "apple-icon.png"))).toBe(true);
  });

  it("the web manifest names the icons it ships", () => {
    const manifest = JSON.parse(
      readFileSync(join(PUBLIC_DIR, "site.webmanifest"), "utf8"),
    ) as { icons?: { src: string }[] };
    expect(Array.isArray(manifest.icons)).toBe(true);
    for (const icon of manifest.icons ?? []) {
      expect(existsSync(join(PUBLIC_DIR, icon.src)), icon.src).toBe(true);
    }
  });
});

describe("sitemap", () => {
  const entries = sitemap();

  it("has entries", () => {
    expect(entries.length).toBeGreaterThan(5);
  });

  it("covers every public marketing route", () => {
    const urls = entries.map((entry) => new URL(entry.url).pathname);
    const publicRoutes = ROUTES.filter(
      (route) =>
        route.access === "public" &&
        !route.hidden &&
        ["/", "/platform", "/integrations", "/security", "/pricing", "/about", "/docs", "/contact"].includes(route.path),
    ).map((route) => route.path);

    for (const path of publicRoutes) {
      expect(urls, `${path} is not in the sitemap`).toContain(path);
    }
  });

  it("never lists a page behind a sign-in", () => {
    const urls = entries.map((entry) => new URL(entry.url).pathname);
    for (const path of urls) {
      expect(path.startsWith("/dashboard")).toBe(false);
      expect(path.startsWith("/portal")).toBe(false);
      expect(path.startsWith("/api")).toBe(false);
    }
  });

  it("uses absolute URLs", () => {
    for (const entry of entries) {
      expect(entry.url.startsWith("http")).toBe(true);
    }
  });
});

describe("robots", () => {
  const rules = robots();

  it("points at the sitemap", () => {
    expect(rules.sitemap).toContain("/sitemap.xml");
  });

  it("keeps the console and the portal out of the index", () => {
    const list = Array.isArray(rules.rules) ? rules.rules : [rules.rules];
    const rule = list[0] as { disallow?: string | string[] };
    const blocked = Array.isArray(rule.disallow)
      ? rule.disallow.join(" ")
      : (rule.disallow ?? "");
    for (const path of ["/dashboard", "/portal", "/api/", "/account"]) {
      expect(blocked).toContain(path);
    }
  });
});

describe("page metadata", () => {
  const pages = [
    "page.tsx",
    "platform/page.tsx",
    "integrations/page.tsx",
    "security/page.tsx",
    "pricing/page.tsx",
    "about/page.tsx",
    "docs/page.tsx",
    "contact/page.tsx",
    "sign-up/page.tsx",
  ];

  it("every public page has a title and a description", () => {
    for (const page of pages) {
      const source = readFileSync(join(APP_DIR, page), "utf8");
      const title = /title:\s*"([^"]+)"/.exec(source)?.[1] ?? "";
      const description = /description:\s*"([^"]+)"/.exec(source)?.[1] ?? "";

      expect(title.length, `${page} has no title`).toBeGreaterThan(5);
      expect(description.length, `${page} has no description`).toBeGreaterThan(40);
    }
  });

  it("the root layout declares the icons and the social card", () => {
    const layout = readFileSync(join(APP_DIR, "layout.tsx"), "utf8");
    expect(layout).toContain("manifest:");
    expect(layout).toContain("apple-touch-icon.png");
    expect(layout).toContain("summary_large_image");
    expect(existsSync(join(APP_DIR, "opengraph-image.tsx"))).toBe(true);
  });
});
