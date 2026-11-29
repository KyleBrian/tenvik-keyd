import type { Metadata } from "next";
import Link from "next/link";
import { ColumnLines, Eyebrow, SiteButton, SiteShell } from "@/components/site";

export const metadata: Metadata = {
  title: "Not found — Tenvik",
  description: "That page does not exist. Here is where everything is.",
  robots: { index: false, follow: false },
};

/**
 * THE 404.
 *
 * The site had none, which meant a mistyped URL or a dead link landed on
 * Next.js's bare error page — a white page with a stack of English that
 * belongs to the framework, not to the product. On a dark site that is
 * worse than a missing page: it is a hole in the middle of the design.
 *
 * So this is a real page, in the site's own material, that says what
 * happened and offers the four places everything actually lives.
 *
 * The wordmark sits behind it at the top, as it does on the landing page,
 * because a page that says "you are lost" should at least look like it
 * belongs to the same place.
 */
export default function NotFound() {
  return (
    <SiteShell>
      <section className="relative isolate flex min-h-[calc(100svh-4rem)] flex-col overflow-hidden bg-site-ground">
        <ColumnLines fade />

        <div className="pointer-events-none absolute inset-x-0 top-0 z-0 flex h-[42%] justify-center overflow-hidden pt-[3vh]">
          <div
            aria-hidden="true"
            className="select-none px-gutter font-display text-[clamp(3.25rem,12vw,10rem)] font-extrabold leading-[0.82] tracking-[-0.04em] text-transparent"
            style={{
              WebkitTextStroke: "1px rgba(255,255,255,0.42)",
            }}
          >
            404
          </div>
        </div>

        <div className="relative z-10 mt-auto mx-auto w-full max-w-site px-gutter pb-16 pt-24">
          <Eyebrow>Not found</Eyebrow>
          <h1 className="display mt-4 max-w-[16ch] text-[32px] leading-[1.1] text-site-ink md:text-[42px]">
            That page is not here.
          </h1>
          <p className="mt-5 max-w-[46ch] text-[16.5px] leading-relaxed text-site-muted">
            It may have moved when the site was reorganised, or the link that
            brought you here may be older than the site. Everything that
            exists is four links away.
          </p>

          <div className="mt-8 flex flex-wrap gap-3">
            <SiteButton href="/">Back to the start</SiteButton>
            <SiteButton href="/platform" variant="secondary">
              The platform
            </SiteButton>
          </div>

          <ul className="mt-12 grid max-w-2xl gap-x-8 gap-y-3 border-t border-site-hair pt-6 sm:grid-cols-2">
            {[
              { href: "/pricing", label: "Pricing" },
              { href: "/docs", label: "Quickstart" },
              { href: "/contact", label: "Contact" },
              { href: "/login", label: "Sign in" },
            ].map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="text-[15px] text-site-muted transition-colors duration-150 hover:text-site-ink"
                >
                  {link.label} →
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </SiteShell>
  );
}
