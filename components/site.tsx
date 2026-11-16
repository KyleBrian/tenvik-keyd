import Link from "next/link";
import { SiteNav } from "./site-nav";
import { Reveal } from "./reveal";
import { clerkEnabled as clerkIsEnabled } from "@/lib/clerk-config";

/**
 * The marketing site kit.
 *
 * The operator console has its own kit in src/components/ui.tsx, and the
 * customer portal uses that same one. This file is the site only: light
 * surfaces, an editorial serif for headlines, and hairline rules instead of
 * shadows.
 *
 * The rules these components follow live in the tenvik-brand skill. Read
 * that before adding to this file, because the point of a kit is that the
 * decisions were already made.
 */

/**
 * The navigation.
 *
 * Three links. A visitor checking whether to buy is looking for the price,
 * the integration, and how to start — and every extra page is another
 * chance to talk about something they did not come for.
 */
const NAV = [
  { href: "/pricing", label: "Pricing" },
  { href: "/integrations", label: "MikroTik" },
  { href: "/docs", label: "Quickstart" },
];

export function SiteHeader() {
  // The SAME decision the root layout makes. If the header decided on its
  // own, it would render Clerk's buttons on a page with no Clerk provider
  // above it, and the whole site would come down on a header click.
  const clerkEnabled = clerkIsEnabled();

  return (
    // The header is a MATERIAL, not a solid bar: the page scrolls under a
    // blurred, tinted strip, which is how macOS separates a window's chrome
    // from its content. `material-bone` is what it becomes when the reader
    // has asked for reduced transparency — see globals.css.
    <header className="material material-bone sticky top-0 z-50 border-b border-hair bg-bone/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-site items-center justify-between gap-6 px-gutter">
        <Link href="/" className="flex shrink-0 items-center gap-2.5">
          <TenvikMark />
          <span className="text-[15px] font-semibold tracking-tight text-ink">
            Tenvik
          </span>
        </Link>

        {/*
          The navigation owns the desktop links, the account controls and the
          phone's menu. It used to be a `<nav>` that was simply hidden below
          768px, which meant a phone had no navigation at all — the three
          pages the site is built around were unreachable from the header.
          See components/site-nav.tsx.
        */}
        <SiteNav clerkEnabled={clerkEnabled} items={NAV} />
      </div>
    </header>
  );
}

/**
 * The site shell.
 *
 * The marketing pages live at the top level of src/app rather than in a
 * route group, because the route registry maps directories to paths
 * literally and a group would put a "(site)" in every registered path.
 * Each page therefore opens with this component, which keeps the header and
 * footer in exactly one place without inventing a parallel route tree.
 */
export function SiteShell({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-bone">
      <SiteHeader />
      <main className={`flex-1 ${className}`}>{children}</main>
      <SiteFooter />
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-hair bg-paper">
      <div className="mx-auto max-w-site px-gutter py-section-tight">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Link href="/" className="flex items-center gap-2.5">
              <TenvikMark />
              <span className="text-[15px] font-semibold tracking-tight text-ink">
                Tenvik
              </span>
            </Link>
            <p className="mt-4 max-w-[34ch] text-sm leading-relaxed text-ink-muted">
              Billing infrastructure for internet service providers. Built in
              Nairobi.
            </p>
            <div className="mt-4 space-y-1 text-[13px] text-ink-faint">
              <a
                href="mailto:care@bknglabs.dev"
                className="block transition-colors duration-150 hover:text-ink"
              >
                care@bknglabs.dev
              </a>
              <a
                href="tel:+254758034649"
                className="block transition-colors duration-150 hover:text-ink"
              >
                0758 034 649
              </a>
            </div>
          </div>

          <FooterColumn
            title="Product"
            links={[
              { href: "/pricing", label: "Pricing" },
              { href: "/integrations", label: "MikroTik setup" },
              { href: "/docs", label: "Quickstart" },
            ]}
          />
          <FooterColumn
            title="Support"
            links={[
              { href: "/contact", label: "Contact" },
              { href: "/sign-up", label: "Create an account" },
            ]}
          />
          <FooterColumn
            title="Get in"
            links={[
              { href: "/portal/login", label: "Customer portal" },
              { href: "/login", label: "Operator sign-in" },
            ]}
          />
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-hair pt-6 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-ink-faint">
            © {new Date().getFullYear()} Tenvik. Nairobi, Kenya.
          </p>
          <p className="text-xs text-ink-faint">
            Prices exclude KRA eTIMS certification. Photography by Compare
            Fibre, Albert Stoynov and Ali Mkumbwa on Unsplash, and by Field
            Engineer and RDNE Stock project on Pexels.
          </p>
        </div>
      </div>
    </footer>
  );
}

function FooterColumn({
  title,
  links,
}: {
  title: string;
  links: { href: string; label: string }[];
}) {
  return (
    <div>
      <p className="eyebrow">{title}</p>
      <ul className="mt-4 space-y-2.5">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="text-sm text-ink-muted transition-colors duration-150 hover:text-ink"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The mark.
 *
 * The real Tenvik mark, shipped as the favicon set in public/ and used
 * everywhere the brand appears. It is an image rather than an inline SVG
 * because it is the artwork that was actually designed — an approximation
 * of it would be a different logo.
 *
 * On a dark surface, pass a ring so the tile does not disappear into it.
 */
export function TenvikMark({ className = "" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/android-chrome-192x192.png"
      alt=""
      width={28}
      height={28}
      className={`h-7 w-7 rounded-[7px] object-cover ${className}`}
    />
  );
}

/** The eyebrow label that opens every section. */
export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="eyebrow">{children}</p>;
}

/** A page section. The vertical rhythm is the site's main structural tool. */
export function Section({
  children,
  eyebrow,
  title,
  lead,
  className = "",
}: {
  children?: React.ReactNode;
  eyebrow?: string;
  title?: React.ReactNode;
  lead?: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`py-section ${className}`}>
      <div className="mx-auto max-w-site px-gutter">
        {/*
          The whole section arrives as one block rather than each child
          animating separately. A section is a thought; three staggered
          paragraphs inside it would read as three separate arrivals.
        */}
        <Reveal>
          {(eyebrow || title || lead) && (
            <div className="max-w-2xl">
              {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
              {title && (
                <h2 className="display mt-3 text-[32px] leading-[1.15] text-ink md:text-[40px]">
                  {title}
                </h2>
              )}
              {lead && (
                <p className="mt-4 text-[17px] leading-relaxed text-ink-muted">
                  {lead}
                </p>
              )}
            </div>
          )}
          {children}
        </Reveal>
      </div>
    </section>
  );
}

/**
 * The hero for an inner page.
 *
 * The right column is an index of what is on the page. It is not decoration:
 * an operator landing on the security page is deciding whether to keep
 * reading, and a list of the controls tells them that in one glance.
 */
export function PageHero({
  eyebrow,
  title,
  lead,
  children,
  index,
}: {
  eyebrow: string;
  title: React.ReactNode;
  lead: React.ReactNode;
  children?: React.ReactNode;
  index?: { label: string; detail?: string }[];
}) {
  return (
    <section className="border-b border-hair bg-paper">
      <div className="mx-auto max-w-site px-gutter pb-section-tight pt-section">
        <div className="grid gap-12 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
          <Reveal>
            <Eyebrow>{eyebrow}</Eyebrow>
            <h1 className="display mt-4 max-w-[16ch] text-[42px] leading-[1.08] text-ink md:text-[58px]">
              {title}
            </h1>
            <p className="mt-6 max-w-measure text-[18px] leading-relaxed text-ink-muted">
              {lead}
            </p>
            {children && <div className="mt-9">{children}</div>}
          </Reveal>

          {index && index.length > 0 && (
            // The index follows the headline by a beat, so the eye lands on
            // the claim before the list of evidence for it.
            <Reveal delay={90} className="lg:pt-3">
              <Eyebrow>On this page</Eyebrow>
              <ol className="mt-5 divide-y divide-hair border-t border-hair">
                {index.map((entry, entryIndex) => (
                  <li key={entry.label} className="py-3.5">
                    <div className="flex gap-4">
                      <span className="mt-0.5 font-mono text-[11px] text-ink-faint">
                        {String(entryIndex + 1).padStart(2, "0")}
                      </span>
                      <div>
                        <div className="text-[15px] font-medium text-ink">
                          {entry.label}
                        </div>
                        {entry.detail && (
                          <div className="mt-1 text-[13.5px] leading-relaxed text-ink-faint">
                            {entry.detail}
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </Reveal>
          )}
        </div>
      </div>
    </section>
  );
}

type Variant = "primary" | "secondary" | "ghost";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-viridian text-white hover:bg-viridian-dark shadow-[0_1px_2px_rgba(12,16,19,.08)]",
  secondary:
    "border border-hair bg-paper text-ink hover:border-ink-faint hover:bg-bone",
  ghost: "text-ink-muted hover:text-ink",
};

/** A button. One accent, one hover, 150ms. */
export function SiteButton({
  children,
  href,
  variant = "primary",
  className = "",
  type,
  disabled,
  onClick,
}: {
  children: React.ReactNode;
  href?: string;
  variant?: Variant;
  className?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
}) {
  // THE CONTROL SIZE.
  //
  // A macOS control is 22–28pt tall, because a mouse is precise and a
  // finger is not. The same button therefore needs two heights: a compact
  // one on a pointer device, and the full 44px touch target on a coarse
  // pointer. `min-h` rather than `h`, so a long label grows the button
  // instead of being clipped by it.
  //
  // `focus-ring` is the visible keyboard focus indicator. Without it a
  // keyboard user has nothing to follow.
  const classes = `focus-ring inline-flex min-h-control items-center justify-center gap-2 rounded-xl px-5 text-sm font-medium transition-all duration-150 [@media(pointer:coarse)]:min-h-control-touch ${
    VARIANTS[variant]
  } ${disabled ? "cursor-not-allowed opacity-50" : ""} ${className}`;

  if (href) {
    return (
      <Link href={href} className={classes}>
        {children}
      </Link>
    );
  }
  return (
    <button type={type} className={classes} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * A real number, with the label that makes it mean something.
 *
 * The numbers on this site are facts about the codebase. If a number cannot
 * be checked, it does not go here.
 */
export function ProofStat({
  value,
  label,
  detail,
}: {
  value: string;
  label: string;
  detail?: string;
}) {
  return (
    <div className="border-l-2 border-hair pl-5">
      <div className="font-mono text-[30px] leading-none tracking-tight text-ink tabular">
        {value}
      </div>
      <div className="mt-2.5 text-sm font-medium text-ink">{label}</div>
      {detail && (
        <div className="mt-1 text-[13px] leading-relaxed text-ink-faint">
          {detail}
        </div>
      )}
    </div>
  );
}

/** A card with a hairline and no shadow. Structure comes from the border. */
export function FeatureCard({
  eyebrow,
  title,
  children,
  className = "",
}: {
  eyebrow?: string;
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`panel p-7 ${className}`}>
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <h3 className="mt-3 text-[19px] font-semibold leading-snug tracking-tight text-ink">
        {title}
      </h3>
      <div className="mt-3 text-[15px] leading-relaxed text-ink-muted">
        {children}
      </div>
    </div>
  );
}

/**
 * A copper callout.
 *
 * Copper is the attention colour, so this is for the things that cost the
 * reader money or the operator time: a failure mode, a limit, a caveat.
 */
export function Callout({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-card border border-copper/30 bg-copper-wash p-6">
      <p className="eyebrow text-copper">{title}</p>
      <div className="mt-2.5 text-[15px] leading-relaxed text-ink-muted">
        {children}
      </div>
    </div>
  );
}

/**
 * A figure: a real artefact, framed.
 *
 * Everything inside a Figure has to be a screenshot of the actual product,
 * a diagram of the actual architecture, or a number that is actually true.
 * Nothing goes here as decoration.
 */
export function Figure({
  caption,
  children,
  className = "",
}: {
  caption: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <figure className={className}>
      <div className="overflow-hidden rounded-card border border-hair bg-paper shadow-card">
        {children}
      </div>
      <figcaption className="mt-3 text-[13px] leading-relaxed text-ink-faint">
        {caption}
      </figcaption>
    </figure>
  );
}

/** A table of facts. Hairline rows, no zebra, no vertical rules. */
export function FactTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: React.ReactNode[][];
}) {
  return (
    <div className="overflow-x-auto rounded-card border border-hair bg-paper">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-hair">
            {headers.map((header) => (
              <th
                key={header}
                className="px-5 py-3.5 font-mono text-[11px] uppercase tracking-[0.1em] text-ink-faint"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-hair">
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  className={`px-5 py-4 align-top ${
                    cellIndex === 0
                      ? "font-medium text-ink"
                      : "text-ink-muted"
                  }`}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A monospaced code or identifier, for the things that are literally code. */
export function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded-md border border-hair bg-bone px-1.5 py-0.5 font-mono text-[12.5px] text-ink">
      {children}
    </code>
  );
}

/** The closing call to action, repeated at the end of every marketing page. */
export function ClosingCta({
  title,
  body,
  primary,
  secondary,
}: {
  title: string;
  body: string;
  primary: { href: string; label: string };
  secondary?: { href: string; label: string };
}) {
  return (
    <section className="border-t border-hair bg-paper">
      <div className="mx-auto max-w-site px-gutter py-section">
        <div className="max-w-2xl">
          <h2 className="display text-[30px] leading-[1.15] text-ink md:text-[38px]">
            {title}
          </h2>
          <p className="mt-4 text-[17px] leading-relaxed text-ink-muted">
            {body}
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <SiteButton href={primary.href}>{primary.label}</SiteButton>
            {secondary && (
              <SiteButton href={secondary.href} variant="secondary">
                {secondary.label}
              </SiteButton>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
