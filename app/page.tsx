import type { Metadata } from "next";
import Image from "next/image";
import {
  ClosingCta,
  Eyebrow,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";
import { HotspotPortalMockup } from "@/components/visuals";

export const metadata: Metadata = {
  title: "Tenvik — billing software for internet service providers",
  description:
    "Billing, M-Pesa collection, hotspot vouchers and MikroTik provisioning for ISPs. From KES 600 a month, no per-subscriber fee. Connect your router in one press.",
};

/**
 * The pricing, on the home page.
 *
 * A visitor checks the price and what comes with it, and then they leave to
 * look at somebody else's. So the price is on the first screen and the
 * features are next to it, rather than three clicks away.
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
 * What the product is made of.
 *
 * Counted from the repository on the day this page was written, and
 * checked by a test that counts them again — so the page cannot claim a
 * number the code stopped having.
 */
const PROOFS: ReadonlyArray<readonly [string, string]> = [
  ["742", "tests, all passing"],
  ["55", "tables under row-level security"],
  ["75", "API routes"],
  ["15", "migrations, applied in order"],
];

/**
 * The three steps.
 *
 * This is the answer to "how long does this take", and the answer is three
 * steps. Every ISP platform's onboarding is a project; this one is a
 * Tuesday.
 */
const STEPS = [
  {
    n: "01",
    title: "Find your router",
    body: "Tenvik sweeps your own network and lists every MikroTik it finds, with the model and the version already on the card. You pick the one you want.",
    image: "/img/technician.jpg",
    alt: "A technician working on a network rack threaded with patch cables",
  },
  {
    n: "02",
    title: "Connect it",
    body: "One press: log in, save it, point it at your RADIUS server, and read the wiring back. You get the timings with the report.",
    image: "/img/mikrotik-router.jpg",
    alt: "A router with network cables plugged into its ports and its status lights on",
  },
  {
    n: "03",
    title: "Start billing",
    body: "Add a subscriber, choose fibre or wireless, pick their site, and the account is on the router before the form closes.",
    image: "/img/payment.jpg",
    alt: "A shop owner taking a customer's payment at her counter",
  },
];

export default function HomePage() {
  return (
    <SiteShell>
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

      {/* The hero.
          A visitor who has never heard of Tenvik cannot tell from a
          headline whether it is a spreadsheet or a system. The console
          settles it faster than a paragraph can — so the console is a real
          screenshot of the real console, not a drawing of one. */}
      <section className="border-b border-hair bg-paper">
        <div className="mx-auto max-w-site px-6 pb-16 pt-14 md:pb-24 md:pt-20">
          <div className="max-w-[760px]">
            <Eyebrow>Billing software for ISPs</Eyebrow>
            <h1 className="display mt-5 max-w-[15ch] text-[40px] leading-[1.04] text-ink sm:text-[52px] md:text-[62px]">
              Your subscribers, online and paid for.
            </h1>
            <p className="mt-6 max-w-[46ch] text-[18px] leading-relaxed text-ink-muted md:text-[19px]">
              Tenvik bills your subscribers, takes their M-Pesa payments,
              and puts them online through your MikroTik — on a ledger that
              balances to the shilling.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <SiteButton href="/sign-up">Create an account</SiteButton>
              <SiteButton href="/pricing" variant="secondary">
                See what is included
              </SiteButton>
            </div>

            {/* The price, on the first screen. */}
            <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-hair pt-6">
              <div>
                <div className="font-mono text-[26px] leading-none tracking-tight text-ink tabular">
                  KES 600
                </div>
                <div className="mt-1.5 text-[13px] text-ink-faint">
                  per month, up to 250 subscribers
                </div>
              </div>
              <div className="h-10 w-px bg-hair" />
              <p className="max-w-[30ch] text-[13.5px] leading-relaxed text-ink-muted">
                No per-subscriber fee. No setup call. No card.
              </p>
            </div>
          </div>

          {/* The product. The accent wash behind it is the only decoration
              on this page: a wide, soft field of the brand colour, so the
              dark console sits in a pool of light rather than on a flat
              white page. */}
          <figure className="relative mt-14 md:mt-20">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-x-10 -inset-y-8 rounded-[40px] bg-[radial-gradient(120%_100%_at_50%_0%,rgba(30,111,92,0.16),transparent_70%)]"
            />
            <div className="relative overflow-hidden rounded-card border border-hair bg-ink shadow-lift">
              <Image
                src="/img/console-dashboard.png"
                alt="The Tenvik console: active subscribers, monthly revenue, outstanding invoices, subscriber growth and the subscriber mix, for a live Kenyan operator"
                width={1920}
                height={545}
                sizes="(max-width: 1200px) 100vw, 1200px"
                className="block w-full"
                priority
              />
            </div>
            <figcaption className="mt-3 text-center font-mono text-[11px] uppercase tracking-[0.14em] text-ink-faint">
              The console, with the numbers of a live operator
            </figcaption>
          </figure>
        </div>
      </section>

      {/* Three steps. The whole of the integration, on one screen. */}
      <Section className="py-16 md:py-20">
        <div className="mx-auto max-w-site px-6">
          <Eyebrow>How long it takes</Eyebrow>
          <h2 className="display mt-3 max-w-[18ch] text-[30px] leading-[1.12] text-ink md:text-[40px]">
            From nothing to billing in three steps.
          </h2>

          <div className="mt-12 grid gap-6 md:grid-cols-3">
            {STEPS.map((step) => (
              <article
                key={step.n}
                className="flex flex-col overflow-hidden rounded-card border border-hair bg-paper"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-bone">
                  <Image
                    src={step.image}
                    alt={step.alt}
                    fill
                    sizes="(max-width: 768px) 100vw, 33vw"
                    className="object-cover"
                  />
                  <span className="absolute left-4 top-4 rounded-lg bg-bone/90 px-2.5 py-1 font-mono text-[11px] tracking-[0.12em] text-ink-muted backdrop-blur">
                    {step.n}
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-6">
                  <h3 className="text-[19px] font-semibold tracking-tight text-ink">
                    {step.title}
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-ink-muted">
                    {step.body}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </Section>

      {/* What it is made of. Real numbers, counted from the repository —
          not adjectives. A prospect reading this is deciding whether the
          people who built it are the kind of people who finish things. */}
      <section className="bg-ink py-12 md:py-16">
        <div className="mx-auto max-w-site px-6">
          <div className="grid gap-10 md:grid-cols-[minmax(0,26ch)_1fr] md:items-center md:gap-16">
            <p className="text-[17px] leading-relaxed text-bone/80">
              Every number below is counted from the code that runs this
              product, not from a brochure.
            </p>
            <dl className="grid grid-cols-2 gap-x-8 gap-y-8 md:grid-cols-4">
              {PROOFS.map(([figure, label]) => (
                <div key={label}>
                  <dt className="font-mono text-[30px] leading-none tracking-tight text-bone tabular md:text-[34px]">
                    {figure}
                  </dt>
                  <dd className="mt-2.5 text-[13.5px] leading-relaxed text-bone/60">
                    {label}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      {/* The hotspot portal. The customer-facing half of the product, which
          is the half an ISP operator has never been able to show a
          customer. */}
      <Section className="border-t border-hair bg-paper py-16 md:py-20">
        <div className="mx-auto max-w-site px-6">
          <div className="grid items-center gap-12 lg:grid-cols-[1fr_0.9fr] lg:gap-16">
            <div>
              <Eyebrow>Your customer, on their phone</Eyebrow>
              <h2 className="display mt-3 max-w-[16ch] text-[30px] leading-[1.12] text-ink md:text-[40px]">
                A login page that is yours, not MikroTik&apos;s.
              </h2>
              <p className="mt-5 max-w-[48ch] text-[16.5px] leading-relaxed text-ink-muted">
                Point your hotspot at it and your customers get a page on
                your domain, in your colours, with your packages on it.
              </p>

              <ul className="mt-8 space-y-4">
                {[
                  [
                    "I have a code",
                    "They bought a voucher at the counter, they type it in, they are online.",
                  ],
                  [
                    "Buy internet",
                    "They pick a package and pay with M-Pesa. No code to collect, no queue.",
                  ],
                  [
                    "I paid before",
                    "Their session dropped and all they have is their phone number. That is enough to get them back on.",
                  ],
                ].map(([title, body]) => (
                  <li key={title} className="flex gap-4">
                    <span
                      aria-hidden="true"
                      className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-viridian"
                    />
                    <div>
                      <div className="text-[16px] font-medium text-ink">
                        {title}
                      </div>
                      <div className="mt-1 text-[15px] leading-relaxed text-ink-muted">
                        {body}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="mt-8">
                <SiteButton href="/integrations" variant="secondary">
                  See the MikroTik procedure →
                </SiteButton>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-6">
              <HotspotPortalMockup className="w-[240px] drop-shadow-lift sm:w-[270px]" />
              <div className="relative hidden aspect-[4/5] w-[190px] overflow-hidden rounded-card sm:block">
                <Image
                  src="/img/customer-phone.jpg"
                  alt="A customer in a café connecting her phone to the wifi"
                  fill
                  sizes="190px"
                  className="object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </Section>

      {/* The pricing, with what is in it. */}
      <Section
        eyebrow="Pricing"
        title="Three plans, priced by subscriber count."
        className="border-t border-hair bg-paper py-16 md:py-20"
      >
        <div className="mx-auto max-w-site px-6">
          <div className="mt-10 grid gap-6 lg:grid-cols-3">
            {PLANS.map((plan) => (
              <div
                key={plan.name}
                className={`flex flex-col rounded-card border p-7 ${
                  plan.featured
                    ? "border-viridian/40 bg-bone shadow-card"
                    : "border-hair bg-paper"
                }`}
              >
                <Eyebrow>{plan.subscribers}</Eyebrow>
                <h3 className="display mt-3 text-[26px] leading-tight text-ink">
                  {plan.name}
                </h3>
                <div className="mt-5 flex items-baseline gap-2">
                  <span className="font-mono text-[30px] leading-none tracking-tight text-ink tabular">
                    {plan.price}
                  </span>
                  <span className="text-sm text-ink-faint">per month</span>
                </div>

                <ul className="mt-6 space-y-2.5 border-t border-hair pt-5">
                  {plan.includes.map((item) => (
                    <li
                      key={item}
                      className="flex gap-2.5 text-[14.5px] leading-relaxed text-ink-muted"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-viridian"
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

          <p className="mt-8 text-[13.5px] text-ink-faint">
            Excludes KRA eTIMS certification and provider charges.{" "}
            <a
              href="/pricing"
              className="font-medium text-ink-muted underline underline-offset-2 hover:text-ink"
            >
              What is and is not included
            </a>
            .
          </p>
        </div>
      </Section>

      {/* The band. One picture, four facts, no adjectives. */}
      <section className="relative isolate overflow-hidden border-t border-hair">
        <Image
          src="/img/patch-cords.jpg"
          alt=""
          fill
          sizes="100vw"
          className="-z-10 object-cover"
        />
        <div className="bg-ink/65">
          <div className="mx-auto max-w-site px-6 py-16 md:py-20">
            <div className="grid gap-10 md:grid-cols-4">
              {[
                ["A ledger that balances", "Every shilling is a journal entry, and the debits equal the credits."],
                ["M-Pesa, collected", "Push requests and paybill payments, reconciled for you."],
                ["MikroTik, provisioned", "Connections opened and closed on the live session."],
                ["Hotspot, sold", "Vouchers, packets and a portal your customers can use themselves."],
              ].map(([title, body]) => (
                <div key={title}>
                  <h3 className="text-[17px] font-semibold text-white">{title}</h3>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-white/70">
                    {body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <ClosingCta
        title="Start with one subscriber, then five hundred."
        body="Create an account and look around the console. It is your router, your subscribers and your money — and you can see all of it before you pay anything."
        primary={{ href: "/sign-up", label: "Create an account" }}
        secondary={{ href: "/pricing", label: "See pricing" }}
      />
    </SiteShell>
  );
}
