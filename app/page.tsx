import type { Metadata } from "next";
import {
  ClosingCta,
  ColumnLines,
  Eyebrow,
  Marquee,
  OutlineList,
  Section,
  SiteButton,
  SiteShell,
  Wordmark,
} from "@/components/site";
import { NetworkCanvas } from "@/components/network-canvas";
import { MetricRing } from "@/components/metric-ring";
import { MODULES } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "Tenvik — billing software for internet service providers",
  description:
    "Billing, M-Pesa collection, hotspot vouchers and MikroTik provisioning for ISPs. From KES 600 a month, no per-subscriber fee. Connect your router in one press.",
};

/**
 * THE STRIP.
 *
 * The names of the things the product is actually made of. A reader who
 * knows what FreeRADIUS or daraja is has just decided this product was
 * built for them, and that takes less than a second of reading.
 */
const STRIP = [
  "M-Pesa Daraja",
  "MikroTik API",
  "FreeRADIUS",
  "Double-entry ledger",
  "KRA eTIMS",
  "PPPoE",
  "Hotspot vouchers",
  "Row-level security",
  "Proration",
  "STK push",
  "DHCP",
  "Walled garden",
];

/**
 * THE PRICES.
 *
 * On the page, because a visitor checks the price and what comes with it,
 * and then they leave to look at somebody else's.
 */
const PLANS = [
  {
    name: "Starter",
    price: "KES 600",
    subscribers: "Up to 250 subscribers",
    includes: [
      "A ledger that always balances",
      "M-Pesa collection",
      "MikroTik provisioning",
      "Hotspot vouchers and portal",
      "Customer portal",
    ],
  },
  {
    name: "Growth",
    price: "KES 1,200",
    subscribers: "Up to 1,500 subscribers",
    includes: [
      "Everything in Starter",
      "WhatsApp notifications",
      "KRA eTIMS invoices",
      "Priority support",
    ],
    featured: true,
  },
  {
    name: "Scale",
    price: "KES 2,500",
    subscribers: "Up to 5,000 subscribers",
    includes: [
      "Everything in Growth",
      "A named engineer",
      "Same-day support",
    ],
  },
];

/**
 * THE CHIP COLOURS.
 *
 * One colour per module, and the same colour on the chip, on the outline
 * row and in the bundle of fibre behind them. A page where the accent
 * means one thing in one place and something else in another is a page
 * with no visual language.
 */
const CHIP_COLOURS: Record<
  string,
  { border: string; text: string; dot: string }
> = {
  accent: {
    border: "border-site-accent/40",
    text: "text-site-accent",
    dot: "bg-site-accent",
  },
  blue: {
    border: "border-site-blue/40",
    text: "text-site-blue",
    dot: "bg-site-blue",
  },
  magenta: {
    border: "border-site-magenta/40",
    text: "text-site-magenta",
    dot: "bg-site-magenta",
  },
  amber: {
    border: "border-site-amber/40",
    text: "text-site-amber",
    dot: "bg-site-amber",
  },
};

/** Keep feature callouts in one quiet, readable rail beside the hero visual. */
const CALLOUT_ACCENTS: Record<string, string> = {
  accent: "bg-site-accent",
  blue: "bg-site-blue",
  magenta: "bg-site-magenta",
  amber: "bg-site-amber",
};

export default function HomePage() {
  return (
    <SiteShell showAuth={false}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: "Tenvik",
            applicationCategory: "BusinessApplication",
            operatingSystem: "Web",
            url: "https://tenvik.co.ke",
            description:
              "Billing software for internet service providers: recurring invoicing, M-Pesa collection, MikroTik provisioning, hotspot vouchers and a customer portal, on a ledger that always balances.",
            featureList: [
              "Automatic MikroTik discovery and one-press connection",
              "Recurring invoicing with proration",
              "M-Pesa collection by push request and paybill",
              "Hotspot portal with vouchers, packets and phone-number restore",
              "Fair-use enforcement on the live session",
              "KRA eTIMS fiscal invoicing",
            ],
            offers: {
              "@type": "Offer",
              price: "600",
              priceCurrency: "KES",
              description: "Starter plan, up to 250 subscribers, per month",
            },
            publisher: {
              "@type": "Organization",
              name: "Tenvik",
              email: "care@bknglabs.dev",
              telephone: "+254758034649",
              address: {
                "@type": "PostalAddress",
                addressLocality: "Nairobi",
                addressCountry: "KE",
              },
            },
          }),
        }}
      />

      {/* -------------------------------------------------------------------
          THE HERO.

          One frame. The name is behind everything, in the top half only.
          The fibre bundle is in the middle. The words and the call to
          action are in the bottom-left. Everything below the fold is a
          different kind of page.

          The lower half of the frame is deliberately empty. A hero that
          fills every corner is a hero with nothing to say; the emptiness
          is what makes the bundle and the wordmark read as two separate
          things — a name and a network — instead of one composition.
          ------------------------------------------------------------------- */}
      <section className="relative isolate flex min-h-[calc(100svh-4rem)] flex-col overflow-hidden bg-site-ground">
        <ColumnLines fade />

        {/* THE NAME.

            The top half of the frame, and nothing below it. Set as an
            outline rather than a solid, because it is a background and a
            background that is solid is a foreground. */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-0 flex h-[34%] justify-center overflow-hidden pt-[3vh] sm:h-[38%]">
          <Wordmark align="center" className="w-full" />
        </div>

        {/* THE VISUAL.

            The centre of the frame, and the centre of the page. The
            canvas is the full hero, and the bundle is scaled inside it,
            so it stays whole on a phone and fills a wide screen.

            ON A PHONE IT IS NOT THE SAME ARRANGEMENT.

            A 390px screen cannot hold a centred visual AND a headline
            under it without the two fighting for the same pixels. So on
            a phone the bundle takes the top half of the frame and the
            words sit underneath it in the flow, and the hero grows to fit
            both. The arrangement is the same idea — name above, network in
            the middle, words at the bottom — at a size that can carry it.
            */}
        <div className="absolute inset-x-0 top-[34%] z-10 flex h-[30%] items-center justify-center sm:top-[29%] sm:h-[70%]">
          <NetworkCanvas className="h-full w-full" />
        </div>

        {/* The network features sit in a single rail, not scattered over the
            name, visual or headline. Each card gets a quiet pointer toward
            the fibre bundle so the relationship stays clear without clutter. */}
        <div className="pointer-events-none absolute right-[max(2rem,calc((100vw-80rem)/2))] top-[16%] z-20 hidden w-[min(19rem,22vw)] flex-col gap-3 lg:flex">
          {MODULES.map((module, index) => {
            const colour = CHIP_COLOURS[module.colour];
            return (
              <a
                key={module.name}
                href={`/platform#${module.anchor}`}
                className={`pointer-events-auto group relative rounded-xl border border-site-hair bg-site-ground/90 px-4 py-3.5 shadow-[0_12px_40px_rgba(0,0,0,.24)] backdrop-blur-sm transition-colors hover:border-site-accent/40 ${colour.text}`}
                style={{
                  animation: `site-chip-in 700ms cubic-bezier(.16,.84,.28,1) ${120 + index * 90}ms both`,
                }}
              >
                <span aria-hidden="true" className={`absolute -left-5 top-1/2 h-px w-5 ${CALLOUT_ACCENTS[module.colour]} opacity-50`} />
                <span aria-hidden="true" className={`absolute -left-[1.55rem] top-[calc(50%-3px)] h-1.5 w-1.5 rounded-full ${CALLOUT_ACCENTS[module.colour]}`} />
                <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em]">
                  <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${colour.dot}`} />
                  {module.name}
                  <span className="ml-auto text-site-faint transition-transform group-hover:-translate-x-1" aria-hidden="true">←</span>
                </span>
                <span className="mt-1.5 block text-[12px] leading-relaxed text-site-muted">{module.claim}</span>
              </a>
            );
          })}
        </div>

        {/* THE WORDS.

            Bottom-left. The headline is one line and the paragraph is one
            sentence, because the wordmark above is already doing the work
            of making the page look like something.

            The scrim is under them and over the bundle: a soft pool of
            the ground colour in the corner where the words sit, so the
            copy is never read against a fibre that happens to be
            crossing it. It is the same trick as a photo's darkening in a
            corner, and it is the reason the words can be large without
            needing a box around them. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] h-[58%] bg-[linear-gradient(to_bottom,transparent,rgba(5,6,10,.88)_34%,rgba(5,6,10,.97))] lg:z-[25] lg:h-[56%] lg:w-[62%] lg:bg-[radial-gradient(115%_100%_at_0%_100%,rgba(5,6,10,.97),rgba(5,6,10,.88)_38%,rgba(5,6,10,.4)_66%,transparent_78%)]"
        />
        <div className="relative mt-auto sm:absolute sm:inset-x-0 sm:bottom-0 sm:mt-0">
          <div className="mx-auto max-w-site px-gutter pb-9 pt-10 sm:pb-12 sm:pt-28">
            <div className="relative z-30 w-fit max-w-[38rem]">
              <h1 className="display mt-4 max-w-[15ch] text-[34px] font-extrabold leading-[1.1] text-site-ink sm:text-[40px] md:text-[46px]">
                Everything an ISP runs on.
              </h1>

              <p className="mt-5 max-w-[46ch] text-[16px] leading-relaxed text-site-muted">
                Bills, M-Pesa collection, MikroTik provisioning and a ledger that
                balances.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <SiteButton href="/sign-up">Get started</SiteButton>
                <SiteButton href="/login" variant="secondary">
                  Sign in
                </SiteButton>
              </div>

              <p className="mt-5 font-mono text-[11px] uppercase tracking-[0.16em] text-site-faint">
                KES 600 a month · no per-subscriber fee
              </p>

              {/* The modules, on a phone. */}
              <div className="mt-7 flex flex-wrap gap-2 lg:hidden">
                {MODULES.map((module) => {
                  const colour = CHIP_COLOURS[module.colour];
                  return (
                    <span
                      key={module.name}
                      className={`site-chip border ${colour.border} ${colour.text}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 rounded-full ${colour.dot}`}
                      />
                      {module.name}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* The strip. What the product is made of, in one line. */}
      <Marquee items={STRIP} />

      {/* -------------------------------------------------------------------
          THE OUTLINE.

          What is on the page, in the page's own order. The same list the
          chips name, so a reader who clicks a chip lands on the section
          it stands for.
          ------------------------------------------------------------------- */}
      <Section>
        <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-20">
          <div>
            <Eyebrow>Outline</Eyebrow>
            <h2 className="display mt-4 max-w-[13ch] text-[30px] leading-[1.1] text-site-ink md:text-[38px]">
              The five parts.
            </h2>
            <p className="mt-5 max-w-[44ch] text-[16.5px] leading-relaxed text-site-muted">
              Pick one to see what it does and how it fails.
            </p>
            <div className="mt-8">
              <SiteButton href="/platform" variant="secondary">
                See the platform →
              </SiteButton>
            </div>
          </div>

          <OutlineList
            items={MODULES.map((module) => ({
              label: module.name,
              detail: module.claim,
              href: `/platform#${module.anchor}`,
            }))}
          />
        </div>
      </Section>

      {/* -------------------------------------------------------------------
          THE LEDGER.
          ------------------------------------------------------------------- */}
      <section className="relative border-y border-site-hair bg-site-panel/40">
        <ColumnLines fade />
        <div className="relative mx-auto max-w-site px-gutter py-section">
          <div className="grid items-start gap-12 lg:grid-cols-2 lg:gap-16">
            <div>
              <Eyebrow>The ledger</Eyebrow>
              <h2 className="display mt-4 max-w-[15ch] text-[30px] leading-[1.1] text-site-ink md:text-[38px]">
                Every shilling has two sides.
              </h2>
              <p className="mt-5 max-w-[46ch] text-[16.5px] leading-relaxed text-site-muted">
                Every invoice, collection and adjustment is recorded through
                double-entry accounting. Debits and credits must balance before
                the database accepts a posting.
              </p>
              <p className="mt-4 max-w-[46ch] text-[16.5px] leading-relaxed text-site-muted">
                Corrections are recorded as reversals, preserving the original
                transaction and its audit trail.
              </p>
              <div className="mt-8">
                <SiteButton href="/platform#billing" variant="secondary">
                  How billing works →
                </SiteButton>
              </div>
            </div>

            <div className="rounded-[14px] border border-site-hair bg-site-panel p-6 sm:p-8">
              <Eyebrow>Double-entry accounting</Eyebrow>
              <div className="mt-6 grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-site-hair p-4">
                  <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-site-faint">Debit</p>
                  <p className="mt-2 text-sm text-site-ink">Account receiving the entry</p>
                </div>
                <div className="rounded-lg border border-site-hair p-4">
                  <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-site-faint">Credit</p>
                  <p className="mt-2 text-sm text-site-ink">Corresponding account</p>
                </div>
              </div>
              <div className="mt-4 border-t border-site-hair pt-4">
                <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-site-faint">Database constraint</p>
                <p className="mt-2 text-lg text-site-ink">Total debits = total credits</p>
                <p className="mt-2 text-sm leading-relaxed text-site-muted">
                  Unbalanced journal entries are rejected at commit.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------------
          WHAT YOU GET.

          The dashboard screenshot used to sit here. A picture of the product
          is worth having on the platform page, where a reader is deciding
          whether to look, and worth nothing on the home page, where they
          are deciding whether to stay — it is 300 KB of pixels saying
          something four sentences say better.

          These four lines are the whole product, and they are honest about
          the part of it that is not finished.
          ------------------------------------------------------------------- */}
      <section className="relative border-y border-site-hair bg-site-panel/30">
        <ColumnLines fade />
        <div className="relative mx-auto max-w-site px-gutter py-section">
          <Eyebrow>What you get</Eyebrow>
          <h2 className="display mt-4 max-w-[16ch] text-[30px] leading-[1.1] text-site-ink md:text-[38px]">
            What you get on day one.
          </h2>

          <ul className="mt-10 divide-y divide-site-hair border-y border-site-hair">
            {[
              "A ledger that balances, or an entry that is refused.",
              "Isolation enforced by the database, not by the screen.",
              "M-Pesa collection, MikroTik provisioning and a portal of your own.",
              "A named list of what is not built yet.",
            ].map((line, index) => (
              <li
                key={line}
                className="flex items-baseline gap-4 py-5 text-[16.5px] leading-relaxed text-site-ink"
              >
                <span className="font-mono text-[11px] text-site-faint">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="text-site-muted">{line}</span>
              </li>
            ))}
          </ul>

          <div className="mt-10">
            <SiteButton href="/platform" variant="secondary">
              See the platform →
            </SiteButton>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------------
          THE RING.

          The one instrument on the page. The number in the middle is the
          product's whole claim, and the light going round it is the only
          ornament the page allows itself.
          ------------------------------------------------------------------- */}
      <section className="relative overflow-hidden border-y border-site-hair bg-site-panel/40">
        <ColumnLines fade />
        <div className="relative mx-auto max-w-site px-gutter py-section">
          <div className="grid items-center gap-12 lg:grid-cols-[1fr_auto_1fr] lg:gap-16">
            <div className="lg:text-right">
              <Eyebrow>Balance</Eyebrow>
              <p className="mt-4 text-[17px] leading-relaxed text-site-muted">
                A correction is a reversal, not an edit. The wrong entry stays
                on the record.
              </p>
            </div>

            <MetricRing
              value="100%"
              label="Ledger integrity"
              size={280}
              className="mx-auto"
            />

            <div>
              <Eyebrow>Enforced</Eyebrow>
              <p className="mt-4 text-[17px] leading-relaxed text-site-muted">
                The check is in the database. An unbalanced entry is refused at
                commit.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------------
          THE PRICE.
          ------------------------------------------------------------------- */}
      <Section
        eyebrow="Pricing"
        title="Three plans, priced by subscriber count."
        className="border-b border-site-hair"
      >
        <div className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {PLANS.map((plan) => (
            <div
              key={plan.name}
              className={`flex flex-col rounded-[14px] border p-7 ${
                plan.featured
                  ? "border-site-accent/40 bg-site-panel shadow-site-glow"
                  : "border-site-hair bg-site-panel/50"
              }`}
            >
              <Eyebrow>{plan.subscribers}</Eyebrow>
              <h3 className="display mt-3 text-[26px] leading-tight text-site-ink">
                {plan.name}
              </h3>
              <div className="mt-5 flex items-baseline gap-2">
                <span className="font-mono text-[30px] leading-none tracking-tight text-site-ink tabular">
                  {plan.price}
                </span>
                <span className="text-sm text-site-faint">per month</span>
              </div>

              <ul className="mt-6 space-y-2.5 border-t border-site-hair pt-5">
                {plan.includes.map((item) => (
                  <li
                    key={item}
                    className="flex gap-2.5 text-[14.5px] leading-relaxed text-site-muted"
                  >
                    <span
                      aria-hidden="true"
                      className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-site-accent"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-auto pt-7">
                <SiteButton
                  href="/sign-up"
                  variant={plan.featured ? "primary" : "secondary"}
                  className="w-full"
                >
                  Start with {plan.name}
                </SiteButton>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-8 text-[13.5px] text-site-faint">
          Excludes KRA eTIMS certification and provider charges.{" "}
          <a
            href="/pricing"
            className="font-medium text-site-muted underline underline-offset-2 hover:text-site-ink"
          >
            What is and is not included
          </a>
          .
        </p>
      </Section>

      <ClosingCta
        title="Start with one subscriber."
        body="Create an account and look around the console first. There is nothing to pay."
        primary={{ href: "/sign-up", label: "Create an account" }}
        secondary={{ href: "/pricing", label: "See pricing" }}
      />
    </SiteShell>
  );
}
