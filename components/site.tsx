import Link from "next/link";
import { SiteNav } from "./site-nav";
import { Reveal } from "./reveal";
import { SITE_FOOTER, SITE_NAV } from "@/lib/site-content";

/**
 * THE MARKETING SITE KIT.
 *
 * The operator console has its own kit in components/ui.tsx and the
 * customer portal uses that same one. This file is the public site.
 *
 * THE SITE'S MATERIAL
 *
 * A near-black ground, hairline structure, and one luminous accent used
 * only where something happens. The colours are Tailwind's `site` scale —
 * one block in tailwind.config.ts — so the whole site can be re-coloured
 * from a single edit, and no page owns a colour of its own.
 *
 * THE RULES THESE COMPONENTS FOLLOW
 *
 *   * A rule is a hairline, never a shadow.
 *   * A label is mono, uppercase and tracked. It is the connective
 *     tissue of the site.
 *   * A statement is set in the display face, heavy, and balanced.
 *   * An accent is spent on one thing per screen.
 */

/**
 * The navigation.
 *
 * Four links, flat. A visitor checking whether to buy is looking for what
 * it does, what it costs, how to start and how to reach a human — and
 * every extra page is another chance to talk about something they did not
 * come for.
 */
const NAV = SITE_NAV;

export function SiteHeader({
  /**
   * Whether the header offers the account controls.
   *
   * The landing page says no. Its hero carries the call to action in the
   * bottom-left of the frame, so the header does not repeat it — a page
   * that says "get started" twice in the first screen says it once too
   * many times. Every other page says yes, because on a page that is not
   * the homepage the header is the only thing that is always there.
   */
  showAuth = true,
}: {
  showAuth?: boolean;
}) {
  return (
    // The header is a MATERIAL, not a solid bar: the page scrolls under a
    // blurred strip, which is how macOS separates a window's chrome from
    // its content. On a dark ground the blur is what keeps the navigation
    // legible over the moving visual behind it.
    <header className="sticky top-0 z-50 border-b border-site-hair bg-site-ground/80 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-site items-center justify-between gap-6 px-gutter">
        {/* The mark alone. A wordmark next to the mark said the name twice
            in the first 60 pixels of every page; the mark is the home link
            and it is enough. */}
        <Link href="/" aria-label="Tenvik home" className="flex shrink-0 items-center">
          <TenvikMark />
        </Link>

        <SiteNav items={NAV} showAuth={showAuth} />
      </div>
    </header>
  );
}

/**
 * The site shell.
 *
 * The marketing pages live at the top level of app rather than in a route
 * group, because the route registry maps directories to paths literally
 * and a group would put a "(site)" in every registered path. Each page
 * therefore opens with this component, which keeps the header and the
 * footer in exactly one place without inventing a parallel route tree.
 */
export function SiteShell({
  children,
  className = "",
  /** Hides the header's account controls — see SiteHeader. */
  showAuth = true,
}: {
  children: React.ReactNode;
  className?: string;
  showAuth?: boolean;
}) {
  return (
    <div
      className={`site-grain relative flex min-h-screen flex-col bg-site-ground text-site-ink ${className}`}
    >
      <SiteHeader showAuth={showAuth} />
      <main className="relative z-10 flex-1">{children}</main>
      <SiteFooter />
    </div>
  );
}

export function SiteFooter() {
  return (
    <footer className="relative z-10 border-t border-site-hair bg-site-ground">
      <div className="mx-auto max-w-site px-gutter py-section-tight">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Link href="/" className="flex items-center gap-2.5">
              <TenvikMark />
              <span className="text-[15px] font-semibold tracking-tight text-site-ink">
                Tenvik
              </span>
            </Link>
            <p className="mt-4 max-w-[34ch] text-sm leading-relaxed text-site-muted">
              One connected workspace for internet service providers. Built in
              Nairobi.
            </p>
            <div className="mt-4 space-y-1 text-[13px] text-site-faint">
              <a
                href="mailto:care@bknglabs.dev"
                className="block transition-colors duration-150 hover:text-site-ink"
              >
                care@bknglabs.dev
              </a>
              <a
                href="tel:+254758034649"
                className="block transition-colors duration-150 hover:text-site-ink"
              >
                0758 034 649
              </a>
            </div>
          </div>

          {SITE_FOOTER.map((column) => (
            <FooterColumn key={column.title} title={column.title} links={column.links} />
          ))}
        </div>

        {/* The oversized wordmark fills the open space beneath the link
            columns, like a quiet sign-off rather than a second footer row. */}
        <Wordmark className="-mx-gutter pointer-events-none mt-12 select-none opacity-[0.12]" />

        <div className="mt-8 flex flex-col gap-3 border-t border-site-hair pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
            <p className="text-xs text-site-faint">
              © {new Date().getFullYear()} Tenvik. Nairobi, Kenya.
            </p>
            {/* The two legal pages. They sit with the copyright rather than
                in a link column: a visitor looks for them at the bottom of
                the page, not in the middle of the product links. */}
            <nav aria-label="Legal" className="flex items-center gap-4 text-xs text-site-faint">
              <Link href="/privacy" className="transition-colors duration-150 hover:text-site-ink">
                Privacy notice
              </Link>
              <Link href="/terms" className="transition-colors duration-150 hover:text-site-ink">
                Terms
              </Link>
            </nav>
          </div>
          <p className="text-xs text-site-faint">
            Photography by Compare Fibre, Albert Stoynov and Ali Mkumbwa on
            Unsplash, and by Field Engineer and RDNE Stock project on Pexels.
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
      <p className="site-label">{title}</p>
      <ul className="mt-4 space-y-2.5">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="text-sm text-site-muted transition-colors duration-150 hover:text-site-ink"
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
 * THE MARK.
 *
 * The real Tenvik mark, shipped as the favicon set in public/ and used
 * everywhere the brand appears. It is an image rather than an inline SVG
 * because it is the artwork that was actually designed — an approximation
 * of it would be a different logo.
 *
 * On the dark ground it gets a hairline ring, so the tile does not
 * dissolve into the page.
 */
export function TenvikMark({ className = "" }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/android-chrome-192x192.png"
      alt=""
      width={28}
      height={28}
      className={`h-7 w-7 rounded-[7px] object-cover ring-1 ring-white/15 ${className}`}
    />
  );
}

/**
 * THE WORDMARK.
 *
 * The name, set large enough to be a wall rather than a label. It is the
 * background of the hero and the last thing on the page, and it is never
 * interactive and never in the way — it is set behind everything, at a
 * contrast you can see and then forget.
 *
 * The face is the display face at its normal width, because a wordmark is
 * a name first and a shape second. A condensed setting makes the letters
 * into a graphic, and then the reader is looking at the artwork instead
 * of reading the company that made it.
 */
export function Wordmark({
  className = "",
  align = "left",
  children = "TENVIK",
}: {
  className?: string;
  align?: "left" | "center";
  children?: React.ReactNode;
}) {
  return (
    <div
      aria-hidden="true"
      className={`select-none overflow-hidden px-gutter ${className}`}
    >
      <div
        className={`font-display text-[clamp(3.25rem,12vw,10rem)] font-extrabold leading-[0.9] tracking-[-0.035em] text-transparent ${
          align === "center" ? "text-center" : ""
        }`}
        style={{
          WebkitTextStroke: "1px rgba(255,255,255,0.42)",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * THE COLUMN LINES.
 *
 * The six-column grid the page is drawn on, visible as hairlines running
 * the full height. They are what makes a dark page look composed rather
 * than empty: the eye can see the measure the words are sitting in.
 *
 * The lines are drawn at the column edges of the content container, so
 * they line up with the layout rather than approximating it.
 */
export function ColumnLines({
  className = "",
  fade = false,
}: {
  className?: string;
  fade?: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 ${fade ? "site-columns-fade" : ""} ${className}`}
    >
      {/* The gutter is on the OUTER box and the gradient is on the inner
          one, so the lines land on the content's column edges rather than
          on six slices of the padded container. A grid that does not line
          up with the text is worse than no grid. */}
      <div className="mx-auto h-full max-w-site px-gutter">
        <div className="site-columns h-full" />
      </div>
    </div>
  );
}

/** The eyebrow label that opens every section. */
export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="site-label">{children}</p>;
}

/** A page section. The vertical rhythm is the site's main structural tool. */
export function Section({
  children,
  eyebrow,
  title,
  lead,
  className = "",
  id,
}: {
  children?: React.ReactNode;
  eyebrow?: string;
  title?: React.ReactNode;
  lead?: React.ReactNode;
  className?: string;
  /** An anchor for the table of contents to point at. */
  id?: string;
}) {
  return (
    <section id={id} className={`relative scroll-mt-24 py-section ${className}`}>
      <ColumnLines fade />
      <div className="relative mx-auto max-w-site px-gutter">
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
                <h2 className="display mt-4 text-[30px] leading-[1.14] text-site-ink md:text-[38px]">
                  {title}
                </h2>
              )}
              {lead && (
                <p className="mt-5 text-[17px] leading-relaxed text-site-muted">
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
 * an operator landing on the platform page is deciding whether to keep
 * reading, and a list of the modules tells them that in one glance.
 */
export function PageHero({
  eyebrow,
  title,
  lead,
  children,
  index,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  lead: React.ReactNode;
  children?: React.ReactNode;
  index?: { label: string; detail?: string; href?: string }[];
}) {
  return (
    <section className="relative overflow-hidden border-b border-site-hair bg-site-ground">
      <ColumnLines fade />
      <div className="relative mx-auto max-w-site px-gutter pb-section-tight pt-section">
        <div className="grid gap-12 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
          <Reveal>
            {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
            <h1 className="display mt-4 max-w-[16ch] text-[38px] leading-[1.08] text-site-ink md:text-[52px]">
              {title}
            </h1>
            <p className="mt-6 max-w-measure text-[18px] leading-relaxed text-site-muted">
              {lead}
            </p>
            {children && <div className="mt-9">{children}</div>}
          </Reveal>

          {index && index.length > 0 && (
            // The index follows the headline by a beat, so the eye lands on
            // the claim before the list of evidence for it.
            <Reveal delay={90} className="lg:pt-3">
              <Eyebrow>On this page</Eyebrow>
              <ol className="mt-5 divide-y divide-site-hair border-t border-site-hair">
                {index.map((entry, entryIndex) => {
                  const number = String(entryIndex + 1).padStart(2, "0");
                  const body = (
                    <>
                      <span className="mt-0.5 font-mono text-[11px] text-site-faint">
                        {number}
                      </span>
                      <div>
                        <div className="text-[15px] font-medium text-site-ink">
                          {entry.label}
                        </div>
                        {entry.detail && (
                          <div className="mt-1 text-[13.5px] leading-relaxed text-site-faint">
                            {entry.detail}
                          </div>
                        )}
                      </div>
                    </>
                  );

                  /* An index entry that links is an index: it is a
                     table of contents, and a table of contents you
                     cannot use is a list. */
                  return entry.href ? (
                    <li key={entry.label}>
                      <Link
                        href={entry.href}
                        className="group -mx-3 flex gap-4 rounded-lg px-3 py-3.5 transition-colors duration-150 hover:bg-white/[0.03]"
                      >
                        {body}
                        <span
                          aria-hidden="true"
                          className="mt-0.5 shrink-0 text-site-faint transition-transform duration-150 group-hover:translate-x-1"
                        >
                          →
                        </span>
                      </Link>
                    </li>
                  ) : (
                    <li key={entry.label} className="flex gap-4 py-3.5">
                      {body}
                    </li>
                  );
                })}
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
  /* The accent is a fill on a dark ground, so the label is the ground
     colour — the inverse of a button on paper, and it is why the accent
     can be so bright without becoming a shout. */
  primary:
    "bg-site-accent text-site-ground hover:bg-[#5BEBB8] shadow-[0_0_28px_-6px_rgba(59,224,164,.45)]",
  secondary:
    "border border-site-rule bg-transparent text-site-ink hover:border-site-faint hover:bg-white/[0.03]",
  ghost: "text-site-muted hover:text-site-ink",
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
    <div className="border-l border-site-rule pl-5">
      <div className="font-mono text-[30px] leading-none tracking-tight text-site-ink tabular">
        {value}
      </div>
      <div className="mt-2.5 text-sm font-medium text-site-ink">{label}</div>
      {detail && (
        <div className="mt-1 text-[13px] leading-relaxed text-site-faint">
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
    <div className={`site-panel p-7 ${className}`}>
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <h3 className="mt-3 text-[19px] font-semibold leading-snug tracking-tight text-site-ink">
        {title}
      </h3>
      <div className="mt-3 text-[15px] leading-relaxed text-site-muted">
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
    <div className="rounded-[14px] border border-site-copper/30 bg-site-copper/[0.07] p-6">
      <p className="site-label text-site-copper">{title}</p>
      <div className="mt-2.5 text-[15px] leading-relaxed text-site-muted">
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
      <div className="overflow-hidden rounded-[14px] border border-site-hair bg-site-panel">
        {children}
      </div>
      <figcaption className="mt-3 text-[13px] leading-relaxed text-site-faint">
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
    <div className="overflow-x-auto rounded-[14px] border border-site-hair bg-site-panel">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-site-hair">
            {headers.map((header) => (
              <th
                key={header}
                className="px-5 py-3.5 font-mono text-[11px] uppercase tracking-[0.1em] text-site-faint"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-site-hair">
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  className={`px-5 py-4 align-top ${
                    cellIndex === 0
                      ? "font-medium text-site-ink"
                      : "text-site-muted"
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
    <code className="rounded-md border border-site-hair bg-site-raised px-1.5 py-0.5 font-mono text-[12.5px] text-site-ink">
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
    <section className="relative overflow-hidden border-t border-site-hair bg-site-ground">
      <ColumnLines fade />
      <div className="relative mx-auto max-w-site px-gutter py-section">
        <div className="max-w-2xl">
          <Eyebrow>Start here</Eyebrow>
          <h2 className="display mt-4 text-[30px] leading-[1.12] text-site-ink md:text-[38px]">
            {title}
          </h2>
          <p className="mt-5 text-[17px] leading-relaxed text-site-muted">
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

/**
 * THE OUTLINE.
 *
 * A numbered index of what is on the page, in the form of the section
 * headings themselves. It is the site's table of contents, and it doubles
 * as the one place where the modules are named — the same list the chips
 * around the hero visual name, in the same order.
 */
export function OutlineList({
  items,
  className = "",
}: {
  items: { label: string; detail?: string; href?: string; colour?: string }[];
  className?: string;
}) {
  return (
    <div className={`divide-y divide-site-hair border-y border-site-hair ${className}`}>
      {items.map((item, index) => {
        const body = (
          <>
            <span className="font-mono text-[11px] text-site-faint">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span className="flex-1">
              <span className="block text-[17px] font-medium tracking-tight text-site-ink">
                {item.label}
              </span>
              {item.detail && (
                <span className="mt-1 block text-[14px] leading-relaxed text-site-muted">
                  {item.detail}
                </span>
              )}
            </span>
            {item.href && (
              <span
                aria-hidden="true"
                className="mt-1 shrink-0 text-site-faint transition-transform duration-150 group-hover:translate-x-1"
              >
                →
              </span>
            )}
          </>
        );

        return item.href ? (
          <Link
            key={item.label}
            href={item.href}
            className="group flex items-start gap-5 py-6 transition-colors duration-150 hover:bg-white/[0.02]"
          >
            {body}
          </Link>
        ) : (
          <div key={item.label} className="flex items-start gap-5 py-6">
            {body}
          </div>
        );
      })}
    </div>
  );
}

/**
 * THE MARQUEE.
 *
 * A single line of mono text, scrolling. It carries the names of the
 * things the product actually is — the integrations, the standards, the
 * ledger — which is the fastest possible proof that this is a product for
 * people who work with those things.
 *
 * The content is duplicated once and the strip is translated by -50%, so
 * the loop has no seam. The mask fades both ends, so the text reads as
 * continuing past the edge of the page.
 */
export function Marquee({
  items,
  className = "",
}: {
  items: string[];
  className?: string;
}) {
  const row = [...items, ...items];
  return (
    <div
      className={`site-marquee relative flex overflow-hidden border-y border-site-hair bg-site-panel/40 py-3.5 ${className}`}
    >
      <div className="flex w-max animate-marquee items-center gap-10 whitespace-nowrap pr-10">
        {row.map((item, index) => (
          <span key={`${item}-${index}`} className="site-label flex items-center gap-10">
            {item}
            <span aria-hidden="true" className="text-site-rule">
              ✦
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
