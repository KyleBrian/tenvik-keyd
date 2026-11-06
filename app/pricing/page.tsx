import type { Metadata } from "next";
import Image from "next/image";
import {
  Callout,
  ClosingCta,
  Eyebrow,
  FactTable,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";

export const metadata: Metadata = {
  title: "Pricing — Tenvik",
  description:
    "Three plans by subscriber count: Starter to 250 subscribers, Growth to 1,500, Scale to 5,000. No per-subscriber fee. What is included, and what is not.",
};

/**
 * List prices.
 *
 * One array, so they can be changed without hunting through the page.
 * Currency is Kenyan shillings, and the amounts exclude VAT.
 */
const PLANS = [
  {
    name: "Starter",
    subscribers: "Up to 250 subscribers",
    price: "KES 600",
    cadence: "per month",
    includes: [
      "A ledger that always balances, and bills that run themselves",
      "M-Pesa collection, by push request or paybill",
      "MikroTik discovery, connection and provisioning",
      "Hotspot vouchers, packets and a portal on your own domain",
      "Usage tracking, and limits the network enforces",
      "Customer portal",
    ],
    onboarding: "Self-hosted setup is KES 5,000 once. Managed setup is included.",
  },
  {
    name: "Growth",
    subscribers: "Up to 1,500 subscribers",
    price: "KES 1,200",
    cadence: "per month",
    includes: [
      "Everything in Starter",
      "WhatsApp notifications",
      "KRA eTIMS invoices, submitted for you",
      "Your own KRA device, registered against your own TIN",
      "Priority support, one business day",
    ],
    onboarding: "Self-hosted setup is KES 12,000 once. Managed setup is included.",
  },
  {
    name: "Scale",
    subscribers: "Up to 5,000 subscribers",
    price: "KES 2,500",
    cadence: "per month",
    includes: [
      "Everything in Growth",
      "A named engineer for incidents",
      "Same-day support",
      "Help with the KRA certification process",
    ],
    onboarding: "Self-hosted setup is KES 25,000 once. Managed setup is included.",
  },
];

const INCLUDED = [
  "The platform, including every release",
  "Invoicing, collection, provisioning, usage and notifications",
  "The hotspot portal on your own domain",
  "The customer portal",
  "A migration plan for your current billing export",
];

const NOT_INCLUDED = [
  "KRA eTIMS certification, which is an external process with its own cost and lead time",
  "Message provider charges, passed through at cost",
  "Payment provider charges, which Safaricom sets",
  "Infrastructure, if you choose to self-host",
  "Your network: routers, radios, fibre and the management of them",
];

/**
 * What happens after somebody signs up.
 *
 * This is the question the pricing page is really being asked, and the
 * answer belongs next to the price. An ISP operator is not comparing
 * features; they are deciding whether this thing will be running by
 * Friday.
 */
const FIRST_DAY = [
  {
    when: "Minute 1",
    title: "Create the account",
    body: "Your organisation, your administrator, your chart of accounts and five starter packages. One transaction.",
  },
  {
    when: "Minute 5",
    title: "Find the router",
    body: "Tenvik sweeps your network, finds the MikroTiks, and shows you which one is which before you type a password.",
  },
  {
    when: "Minute 8",
    title: "Connect it",
    body: "One press points the router at your RADIUS server and reads the wiring back, with the timings on the report.",
  },
  {
    when: "Minute 12",
    title: "Sell something",
    body: "Add a subscriber, or a package on the hotspot portal, and the account is on the router before the form closes.",
  },
];

export default function PricingPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Pricing"
        title="Three plans, and a list of what is not in them."
        lead="Priced by subscriber count, because that is what it costs us. No per-subscriber fee, no discount timer, no struck-through anchor price."
        index={[
          { label: "Plans", detail: "What each one costs, and what is in it" },
          { label: "Scope", detail: "What every plan includes, and what none does" },
          { label: "Comparison", detail: "Capability by capability" },
          { label: "Your first day", detail: "What happens after you sign up" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/sign-up">Create an account</SiteButton>
          <SiteButton href="/integrations" variant="secondary">
            See the MikroTik procedure
          </SiteButton>
        </div>
      </PageHero>

      <Section eyebrow="Plans" title="What each one costs.">
        <div className="relative mb-10 overflow-hidden rounded-card">
          <Image
            src="/img/server-room.jpg"
            alt="A data centre aisle between racks of servers"
            width={1600}
            height={900}
            className="h-[260px] w-full object-cover sm:h-[320px]"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-ink/80 via-ink/40 to-transparent" />
          <div className="absolute inset-y-0 left-0 flex max-w-md flex-col justify-center p-7 md:p-10">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-white/60">
              One price, every subscriber
            </p>
            <p className="mt-3 text-[22px] leading-snug text-white md:text-[26px]">
              The price does not go up when your customer base does.
            </p>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          {PLANS.map((plan) => (
            <div
              key={plan.name}
              className="flex flex-col rounded-card border border-hair bg-paper p-7 shadow-card"
            >
              <Eyebrow>{plan.subscribers}</Eyebrow>
              <h2 className="display mt-3 text-[30px] leading-tight text-ink">
                {plan.name}
              </h2>
              <div className="mt-6 flex items-baseline gap-2">
                <span className="font-mono text-[30px] leading-none tracking-tight text-ink tabular">
                  {plan.price}
                </span>
                <span className="text-sm text-ink-faint">{plan.cadence}</span>
              </div>
              <p className="mt-2 text-[13px] text-ink-faint">
                Excludes VAT. No per-subscriber fee.
              </p>

              <ul className="mt-7 space-y-2.5 border-t border-hair pt-6">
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

              <p className="mt-7 border-t border-hair pt-5 text-[13px] leading-relaxed text-ink-faint">
                {plan.onboarding}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-10">
          <Callout title="Above 5,000 subscribers">
            Priced per subscriber, and quoted against your actual usage rather
            than a flat guess. Send the count and the plan mix and we will
            tell you what it is.
          </Callout>
        </div>
      </Section>

      <Section
        eyebrow="Scope"
        title="Included, and not included."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12 grid gap-10 lg:grid-cols-2 lg:gap-14">
          <div>
            <Eyebrow>Every plan includes</Eyebrow>
            <ul className="mt-5 space-y-3.5">
              {INCLUDED.map((item) => (
                <li
                  key={item}
                  className="flex gap-3 text-[15.5px] leading-relaxed text-ink-muted"
                >
                  <span
                    aria-hidden="true"
                    className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-viridian"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <Eyebrow>No plan includes</Eyebrow>
            <ul className="mt-5 space-y-3.5">
              {NOT_INCLUDED.map((item) => (
                <li
                  key={item}
                  className="flex gap-3 text-[15.5px] leading-relaxed text-ink-muted"
                >
                  <span
                    aria-hidden="true"
                    className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-copper"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      <Section eyebrow="Comparison" title="The platform, feature by feature.">
        <div className="mt-12">
          <FactTable
            headers={["Capability", "Starter", "Growth", "Scale"]}
            rows={[
              ["A ledger that always balances", "Included", "Included", "Included"],
              ["Recurring invoicing and proration", "Included", "Included", "Included"],
              ["M-Pesa collection", "Included", "Included", "Included"],
              ["MikroTik discovery and connection", "Included", "Included", "Included"],
              ["Hotspot portal and vouchers", "Included", "Included", "Included"],
              ["Usage tracking and fair-use limits", "Included", "Included", "Included"],
              ["SMS notifications", "At provider cost", "At provider cost", "At provider cost"],
              ["Customer portal", "Included", "Included", "Included"],
              ["WhatsApp notifications", "—", "Included", "Included"],
              ["KRA eTIMS invoices", "—", "Included", "Included"],
              ["KRA eTIMS certification", "Not included", "Not included", "Not included"],
              ["Hosting", "Your server or managed", "Your server or managed", "Your server or managed"],
              ["Support", "Business days", "Priority, one business day", "Named engineer, same day"],
            ]}
          />
        </div>
      </Section>

      {/* The first day. This is the part the page is really selling, and it
          belongs next to the price rather than on a page of its own. */}
      <Section
        eyebrow="Your first day"
        title="What happens after you sign up."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12 grid gap-6 md:grid-cols-4">
          {FIRST_DAY.map((step) => (
            <div key={step.title} className="rounded-card border border-hair p-6">
              <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-viridian">
                {step.when}
              </div>
              <h3 className="mt-3 text-[17px] font-semibold tracking-tight text-ink">
                {step.title}
              </h3>
              <p className="mt-2 text-[14.5px] leading-relaxed text-ink-muted">
                {step.body}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-8 text-[13.5px] text-ink-faint">
          The timings are the honest ones: the platform is not the slow part
          of your day. Getting the router onto your desk is.
        </p>
      </Section>

      <ClosingCta
        title="Open an account and connect a router."
        body="No card, no sales call, no migration project. If it does not do what you need, tell us what is missing."
        primary={{ href: "/sign-up", label: "Create an account" }}
        secondary={{ href: "/docs", label: "Read the quickstart" }}
      />
    </SiteShell>
  );
}
