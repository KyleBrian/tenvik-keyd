import type { Metadata } from "next";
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
    "Three plans by subscriber count: Starter to 250 subscribers, Growth to 1,500, Scale to 5,000. KRA eTIMS certification and provider charges are excluded, and we say why.",
};

/**
 * List prices.
 *
 * These are the published prices, kept in one array so they can be changed
 * without hunting through the page. Currency is Kenyan shillings, and the
 * amounts exclude VAT.
 */
const PLANS = [
  {
    name: "Starter",
    subscribers: "Up to 250 subscribers",
    price: "KES 600",
    cadence: "per month",
    hosting: "Managed, or on your own server",
    includes: [
      "A ledger that always balances, and bills that run themselves",
      "M-Pesa collection, by push request or paybill",
      "Subscriber connections, provisioned and removed",
      "Usage tracking, and limits the network enforces",
      "SMS notifications, billed at provider cost",
      "Customer portal",
    ],
    onboarding: "Self-hosted setup is KES 5,000 once. Managed onboarding is included.",
  },
  {
    name: "Growth",
    subscribers: "Up to 1,500 subscribers",
    price: "KES 1,200",
    cadence: "per month",
    hosting: "Managed, or on your own server",
    includes: [
      "Everything in Starter",
      "WhatsApp notifications",
      "KRA eTIMS invoices, submitted for you",
      "Your own KRA device, registered against your own TIN",
      "Priority support, one business day",
      "Quarterly review of your billing configuration",
    ],
    onboarding: "Self-hosted setup is KES 12,000 once. Managed onboarding is included.",
  },
  {
    name: "Scale",
    subscribers: "Up to 5,000 subscribers",
    price: "KES 2,500",
    cadence: "per month",
    hosting: "Managed, or on your own server",
    includes: [
      "Everything in Growth",
      "Named engineer for incident response",
      "Same-day support",
      "Help with the KRA certification process, not the certificate itself",
    ],
    onboarding: "Self-hosted setup is KES 25,000 once. Managed onboarding is included.",
  },
];

const INCLUDED = [
  "The platform, including every release",
  "The ledger, invoicing, collection, provisioning, usage and notifications",
  "The customer portal",
  "Documentation and an operator runbook",
  "Migration help from your current billing export",
];

const NOT_INCLUDED = [
  "KRA eTIMS certification, which is an external process with its own cost and lead time",
  "Message provider charges, which are passed through at cost",
  "Payment provider charges, which Safaricom sets",
  "Infrastructure, if you choose to self-host",
  "Your network: routers, radios, fibre and the management of them",
];

export default function PricingPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Pricing"
        title="Three plans, and a list of what is not in them."
        lead="Priced by subscriber count, because that is what actually costs us. There is no discount timer, no struck-through anchor price, and no tier marked most popular — those are tactics for pages that cannot be checked, and this one can."
              index={[
          { label: "Starter", detail: "Up to 250 subscribers" },
          { label: "Growth", detail: "Up to 1,500 subscribers" },
          { label: "Scale", detail: "Up to 5,000 subscribers" },
          { label: "Scope", detail: "What every plan includes, and what none does" },
          { label: "Comparison", detail: "Capability by capability" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/contact">Talk to us</SiteButton>
          <SiteButton href="/docs" variant="secondary">
            Read the docs
            </SiteButton>
        </div>
      </PageHero>

      <Section eyebrow="Plans" title="What each one costs.">
        <div className="mt-14 grid gap-6 lg:grid-cols-3">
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
                {plan.hosting} · excludes VAT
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
            Priced per subscriber, and we will quote it against your actual
            usage rather than a flat guess. If you run a large network, talk
            to us — the shape of the deployment matters as much as the count.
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

      <Section
        eyebrow="Comparison"
        title="The platform, feature by feature."
      >
        <div className="mt-12">
          <FactTable
            headers={["Capability", "Starter", "Growth", "Scale"]}
            rows={[
              ["A ledger that always balances", "Included", "Included", "Included"],
              ["Recurring invoicing and proration", "Included", "Included", "Included"],
              ["M-Pesa collection", "Included", "Included", "Included"],
              ["Subscriber provisioning", "Included", "Included", "Included"],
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

      <Section
        eyebrow="Choosing"
        title="If you are not sure which one."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-10 grid gap-8 md:grid-cols-3">
          {[
            {
              title: "Start self-hosted",
              body: "The platform is one PostgreSQL database and one application process. If you already run servers, self-hosting is usually cheaper and gives you the whole thing.",
            },
            {
              title: "Start managed",
              body: "If you would rather not run it, we run it. Same code, same release, same verification. You get the database and the console, and we keep them alive.",
            },
            {
              title: "Ask first",
              body: "Not sure whether your subscriber count is the number that matters? Send us your current export and we will work it out from real usage.",
            },
          ].map((item) => (
            <div key={item.title} className="panel p-7">
              <h3 className="text-[17px] font-semibold tracking-tight text-ink">
                {item.title}
              </h3>
              <p className="mt-2.5 text-[15px] leading-relaxed text-ink-muted">
                {item.body}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <ClosingCta
        title="Tell us what you run today."
        body="Send the subscriber count, the number of plans you sell, and how you collect money. We will tell you which plan fits and what the migration would actually involve — including if the answer is that you do not need us yet."
        primary={{ href: "/contact", label: "Talk to us" }}
        secondary={{ href: "/platform", label: "See the platform" }}
      />
    </SiteShell>
  );
}
