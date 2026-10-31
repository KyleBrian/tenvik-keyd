import type { Metadata } from "next";
import {
  ClosingCta,
  Eyebrow,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";
import { ConsoleMockup, NetworkTopology, PortalMockup } from "@/components/visuals";

export const metadata: Metadata = {
  title: "Tenvik — billing software for internet service providers",
  description:
    "Invoices, M-Pesa collection, subscriber provisioning and a customer portal in one system, with a ledger that balances. Start a free trial or sign in.",
};

const SURFACES = [
  {
    eyebrow: "For operators",
    title: "The console",
    body: "Subscribers, plans, invoices, payments, network, reports. One screen for the thing you do every morning.",
    href: "/login" as const,
    cta: "Operator sign-in",
  },
  {
    eyebrow: "For subscribers",
    title: "The customer portal",
    body: "Balance, invoices, usage, and paying a bill by M-Pesa — without ringing the office.",
    href: "/portal/login" as const,
    cta: "Subscriber sign-in",
  },
  {
    eyebrow: "For developers",
    title: "The API",
    body: "Every endpoint the console uses, with a runbook and an integration gate you can run yourself.",
    href: "/docs" as const,
    cta: "Read the docs",
  },
];

const CAPABILITIES = [
  ["Invoicing", "Recurring bills, prorated to the day, posted automatically."],
  ["M-Pesa collection", "Push requests and paybill payments, reconciled for you."],
  ["Subscriber access", "Turn connections on and off, on the live session."],
  ["Usage and fair use", "Hourly usage, and limits the network actually enforces."],
  ["Notifications", "SMS and WhatsApp for bills, arrears and suspensions."],
  ["KRA invoices", "Fiscal invoice packing and a customer portal."],
];

const PROMISES = [
  [
    "It balances.",
    "Every shilling lands in a journal entry, and the debits always equal the credits. Mistakes are reversed, never edited.",
  ],
  [
    "It collects.",
    "A subscriber is told before their access ends, and it actually ends. No notice, no cut-off, no dispute.",
  ],
  [
    "It separates.",
    "One operator never sees another operator's subscribers. Not by policy — by the database.",
  ],
];

const PLANS = [
  { name: "Starter", price: "KES 600", note: "Up to 250 subscribers" },
  { name: "Growth", price: "KES 1,200", note: "Up to 1,500 subscribers" },
  { name: "Scale", price: "KES 2,500", note: "Up to 5,000 subscribers" },
];

export default function HomePage() {
  return (
    <SiteShell>
      {/**
       * Structured data. There is no aggregateRating and no review count,
       * because there are no reviews yet, and a rating that nobody wrote is
       * a lie that a search engine will happily repeat.
       */}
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
              "Billing software for internet service providers: recurring invoicing, M-Pesa collection, subscriber provisioning, usage and fair-use enforcement, and a customer portal, on a ledger that always balances.",
            featureList: [
              "Recurring invoicing with proration",
              "M-Pesa collection by push request and paybill",
              "Subscriber provisioning and disconnection",
              "Usage tracking and fair-use enforcement",
              "SMS and WhatsApp notifications",
              "KRA eTIMS fiscal invoicing",
              "Customer self-service portal",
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

      {/* Hero — one idea, two actions, and the product itself.
          The picture is not decoration: a visitor who has never heard of
          Tenvik cannot tell from the headline whether it is a spreadsheet
          or a system. The console does that faster than a paragraph can,
          so the console is the first thing after the promise. */}
      <section className="border-b border-hair bg-paper">
        <div className="mx-auto max-w-site px-6 pb-16 pt-16 md:pb-20 md:pt-24">
          <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
            <div>
              <Eyebrow>Billing software for ISPs</Eyebrow>
              <h1 className="display mt-5 max-w-[15ch] text-[42px] leading-[1.05] text-ink sm:text-[52px] md:text-[62px]">
                Get paid, every month, automatically.
              </h1>
              <p className="mt-6 max-w-[52ch] text-[18px] leading-relaxed text-ink-muted md:text-[19px]">
                Tenvik bills your subscribers, takes their M-Pesa payments,
                provisions their connections and answers their questions — with a
                ledger that balances to the shilling.
              </p>
              <div className="mt-9 flex flex-wrap items-center gap-3">
                <SiteButton href="/sign-up">Create an account</SiteButton>
                <SiteButton href="/login" variant="secondary">
                  Operator sign-in
                </SiteButton>
              </div>
              <p className="mt-5 text-[13px] text-ink-faint">
                No card. No sales call. Talk to us if you want one.
              </p>
            </div>

            {/* The console, drawn. It is the same structure the operator
                sees, so the picture cannot drift away from the product. */}
            <div className="relative">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-6 rounded-[28px] bg-gradient-to-br from-viridian-wash via-transparent to-transparent"
              />
              <ConsoleMockup className="relative w-full drop-shadow-lift" />
            </div>
          </div>
        </div>
      </section>

      {/* What you get — three surfaces, three links. */}
      <Section className="py-16 md:py-20">
        <div className="mx-auto max-w-site px-6">
          <Eyebrow>What you get</Eyebrow>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {SURFACES.map((surface) => (
              <div
                key={surface.title}
                className="flex flex-col rounded-card border border-hair bg-paper p-7"
              >
                <Eyebrow>{surface.eyebrow}</Eyebrow>
                <h3 className="mt-3 text-[20px] font-semibold tracking-tight text-ink">
                  {surface.title}
                </h3>
                <p className="mt-2.5 flex-1 text-[15px] leading-relaxed text-ink-muted">
                  {surface.body}
                </p>
                <SiteButton
                  href={surface.href}
                  variant="ghost"
                  className="mt-5 -ml-1 self-start px-1"
                >
                  {surface.cta} →
                </SiteButton>
              </div>
            ))}
          </div>
        </div>
      </Section>

      {/* Capabilities — one line each, no exposition. */}
      <Section
        eyebrow="It does"
        title="Everything a billing system is supposed to do."
        className="border-t border-hair bg-paper py-16 md:py-20"
      >
        <div className="mx-auto max-w-site px-6">
          <div className="mt-10 grid gap-x-10 gap-y-7 md:grid-cols-2">
            {CAPABILITIES.map(([name, detail]) => (
              <div key={name} className="flex gap-4">
                <span
                  aria-hidden="true"
                  className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-viridian"
                />
                <div>
                  <div className="text-[16px] font-medium text-ink">{name}</div>
                  <div className="mt-1 text-[15px] leading-relaxed text-ink-muted">
                    {detail}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* The topology. The relationships are the product, and they are
              clearer as a diagram than as a paragraph — especially the one
              that matters most, which is that a subscriber's traffic never
              reaches Tenvik. */}
          <div className="mt-16 overflow-hidden rounded-card border border-hair bg-bone p-6 md:p-10">
            <NetworkTopology className="mx-auto w-full max-w-[720px]" />
          </div>
        </div>
      </Section>

      {/* What you are actually buying. Three promises, in the order they
          matter — not a count of our own test suite, which is a fact about
          us and not about the reader. */}
      <Section className="py-16 md:py-20">
        <div className="mx-auto max-w-site px-6">
          <Eyebrow>What you are buying</Eyebrow>
          <div className="mt-10 grid gap-8 md:grid-cols-3">
            {PROMISES.map(([title, detail]) => (
              <div key={title}>
                <h3 className="display text-[22px] leading-tight text-ink">
                  {title}
                </h3>
                <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                  {detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      </Section>

      {/* The subscriber's side of it. An operator buys the console, but
          the subscriber is who actually touches the product every month,
          and a portal they do not enjoy produces a support call. */}
      <Section
        eyebrow="For subscribers"
        title="A bill they can check without ringing the office."
        className="border-t border-hair bg-paper py-16 md:py-20"
      >
        <div className="mx-auto max-w-site px-6">
          <div className="grid items-center gap-12 lg:grid-cols-[1fr_0.85fr] lg:gap-16">
            <div>
              <p className="max-w-[46ch] text-[16px] leading-relaxed text-ink-muted">
                The portal is the brand&apos;s front door. A subscriber can
                see their balance, their plan, their usage and their
                invoices, and pay a bill by M-Pesa from a phone — without a
                call, without a queue, and without asking a human to read
                a number out of a database.
              </p>
              <ul className="mt-8 space-y-3.5">
                {[
                  "Balance, plan and usage on one screen",
                  "Every invoice, and a receipt for each one",
                  "Pay by M-Pesa without leaving the page",
                  "Swahili, because Kenya has two official languages",
                ].map((item) => (
                  <li key={item} className="flex gap-3.5">
                    <span
                      aria-hidden="true"
                      className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-viridian"
                    />
                    <span className="text-[15px] leading-relaxed text-ink-muted">
                      {item}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-8">
                <SiteButton href="/portal/login" variant="secondary">
                  See the subscriber portal →
                </SiteButton>
              </div>
            </div>

            <div className="flex justify-center">
              <PortalMockup className="w-[260px] drop-shadow-lift sm:w-[300px]" />
            </div>
          </div>
        </div>
      </Section>

      {/* Pricing teaser. */}
      <Section
        eyebrow="Pricing"
        title="Three plans, priced by subscriber count."
        className="border-t border-hair bg-paper py-16 md:py-20"
      >
        <div className="mx-auto max-w-site px-6">
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {PLANS.map((plan) => (
              <div
                key={plan.name}
                className="rounded-card border border-hair p-7"
              >
                <Eyebrow>{plan.note}</Eyebrow>
                <h3 className="mt-3 text-[19px] font-semibold tracking-tight text-ink">
                  {plan.name}
                </h3>
                <div className="mt-4 font-mono text-[26px] leading-none text-ink tabular">
                  {plan.price}
                </div>
                <div className="mt-2 text-[13px] text-ink-faint">per month</div>
              </div>
            ))}
          </div>
          <div className="mt-8">
            <SiteButton href="/pricing" variant="secondary">
              See what is included
            </SiteButton>
          </div>
        </div>
      </Section>

      {/* Close. */}
      <ClosingCta
        title="Start with one subscriber, then five hundred."
        body="Create an account and look around the console. If it is not what you need, tell us what is missing and we will either build it or say it is not for you."
        primary={{ href: "/sign-up", label: "Create an account" }}
        secondary={{ href: "/login", label: "Operator sign-in" }}
      />
    </SiteShell>
  );
}
