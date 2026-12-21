import Link from "next/link";
import type { Metadata } from "next";
import {
  Callout,
  ClosingCta,
  FactTable,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";
import { formatMoney } from "@/lib/analytics";
import { ADDITIONAL_COSTS, PLATFORM_TIERS, GRACE_DAYS } from "@/lib/platform/plans";

export const metadata: Metadata = {
  title: "Pricing — Tenvik",
  description:
    "Three plans by subscriber count: Starter to 250 subscribers, Growth to 1,500, Scale to 5,000. No per-subscriber fee. What is included, and what is not.",
};

/**
 * The prices are public because they are decided.
 *
 * One array holds them (lib/platform/plans.ts), and the allowance on this
 * page is the same number the platform enforces. A page that quotes one
 * limit while the product allows another is a page that lies.
 */
export default function PricingPage() {
  const growth = PLATFORM_TIERS[1]!;
  const scale = PLATFORM_TIERS[2]!;
  const included = (tier: (typeof PLATFORM_TIERS)[number], key: string) =>
    tier.entitlements.features[key] === true ? "Included" : "—";

  return (
    <SiteShell>
      <PageHero
        eyebrow="Pricing"
        title="Priced by the size of your book."
        lead="One monthly price per plan, by subscriber count. No per-subscriber fee, no charge for a second staff member, and no surprise on the invoice."
        index={[
          { label: "The plans", detail: "Three tiers, by subscriber count", href: "#plans" },
          { label: "Plan comparison", detail: "Exact inclusions by tier", href: "#included" },
          { label: "Additional costs", detail: "Outside the monthly plan", href: "#additional-costs" },
          { label: "Over the allowance", detail: `A ${GRACE_DAYS}-day grace`, href: "#grace" },
        ]}
      >
        <SiteButton href="/sign-up?plan=starter&version=1">Start with Starter</SiteButton>
      </PageHero>

      <Section
        id="plans"
        eyebrow="The plans"
        title="Pick the plan that covers the book you have."
        lead="Prices are in Kenyan shillings, per month, and exclude VAT. Move up when your book outgrows the allowance."
      >
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          {PLATFORM_TIERS.map((tier) => (
            <Link
              key={tier.code}
              href={`/sign-up?plan=${tier.code}&version=${tier.version}`}
              aria-label={`Choose ${tier.name}: ${tier.includedSubscribers.toLocaleString("en-KE")} subscribers for ${formatMoney(tier.priceMinor)} per month. Start a 14-day trial.`}
              className="group flex rounded-panel outline-none transition-transform duration-200 hover:-translate-y-1 focus-visible:ring-2 focus-visible:ring-site-accent focus-visible:ring-offset-4 focus-visible:ring-offset-site-ground"
            >
              <article className="flex w-full flex-col rounded-panel border border-site-hair bg-site-panel/40 p-6 transition-colors group-hover:border-site-accent/60 group-hover:bg-site-panel/70">
                <h2 className="text-[15px] font-semibold text-site-ink">{tier.name}</h2>
                <p className="mt-1 text-[13px] leading-6 text-site-muted">{tier.summary}</p>

                <p className="mt-5 font-display text-[34px] font-semibold leading-none text-site-ink">
                  {formatMoney(tier.priceMinor)}
                </p>
                <p className="mt-1 text-[12px] text-site-muted">per month, excluding VAT</p>

                <p className="mt-5 border-t border-site-hair pt-4 font-mono text-[12px] text-site-muted">
                  Up to {tier.includedSubscribers.toLocaleString("en-KE")} subscribers
                </p>

                <ul className="mt-4 space-y-2 text-[13px] leading-6 text-site-ink">
                  {tier.includes.map((line) => (
                    <li key={line} className="flex gap-2">
                      <span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>

                <p className="mt-auto pt-5 text-[12px] leading-5 text-site-muted">
                  {tier.onboarding}
                </p>
                <span className="mt-5 inline-flex w-full items-center justify-center rounded-full bg-site-accent px-5 py-3 text-[13px] font-semibold text-site-ground transition-colors group-hover:bg-[#5BEBB8]">
                  Start 14-day {tier.name} trial <span aria-hidden="true" className="ml-2">→</span>
                </span>
              </article>
            </Link>
          ))}
        </div>

        <Callout title="Going over the allowance is not a surprise">
          You get a {GRACE_DAYS}-day grace period when your subscriber count
          exceeds your plan&apos;s allowance. We email the address you signed up
          with and send a message to your phone. Everything keeps working
          during the grace period. After it, new subscribers are refused until
          you remove some or move up a plan.
          Nobody is disconnected.
        </Callout>
      </Section>

      <Section
        id="included"
        eyebrow="Plan comparison"
        title="Compare what each plan includes."
        lead="The inclusions are specific to each plan. Select a card above to start a 14-day trial on that exact plan."
        className="border-y border-site-hair bg-site-panel/30"
      >
        <div className="mt-10">
          <FactTable
            headers={["By plan", ...PLATFORM_TIERS.map((tier) => tier.name)]}
            rows={[
              [
                "Subscribers included",
                ...PLATFORM_TIERS.map((tier) => tier.includedSubscribers.toLocaleString("en-KE")),
              ],
              [
                "Monthly price",
                ...PLATFORM_TIERS.map((tier) => formatMoney(tier.priceMinor)),
              ],
              [
                "Invoicing",
                ...PLATFORM_TIERS.map((tier) => included(tier, "billing.invoices")),
              ],
              [
                "MikroTik / RADIUS operations",
                ...PLATFORM_TIERS.map((tier) => included(tier, "network.radius")),
              ],
              [
                "Hotspot portal",
                ...PLATFORM_TIERS.map((tier) => included(tier, "hotspot.portal")),
              ],
              [
                "Report exports",
                ...PLATFORM_TIERS.map((tier) => included(tier, "reports.export")),
              ],
              [
                "WhatsApp notifications",
                ...PLATFORM_TIERS.map((tier) => included(tier, "notifications.whatsapp")),
              ],
              [
                "Priority support",
                ...PLATFORM_TIERS.map((tier) => included(tier, "support.priority")),
              ],
            ]}
          />
        </div>
        <p className="mt-5 max-w-3xl text-[12px] leading-6 text-site-muted">
          Each card above lists the plan&apos;s additional services and onboarding
          terms. Third-party messaging and payment-provider charges are separate
          from the monthly Tenvik subscription.
        </p>
      </Section>

      <Section
        id="additional-costs"
        eyebrow="Outside the subscription"
        title="Costs that sit outside the monthly plan."
        lead="These charges do not change which Tenvik tier you select. They are separate third-party, infrastructure or network costs."
        className="border-y border-site-hair bg-site-panel/30"
      >
        <ul className="mt-8 grid gap-3 md:grid-cols-2">
          {ADDITIONAL_COSTS.map((item) => (
            <li key={item} className="rounded-panel border border-site-hair bg-site-ground/50 p-5 text-[13px] leading-6 text-site-muted">
              {item}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="grace"
        eyebrow="Over the allowance"
        title="You get a 7-day grace period."
      >
        <ol className="mt-8 grid gap-4 md:grid-cols-3">
          <li className="rounded-panel border border-site-hair bg-site-panel/40 p-5">
            <p className="font-mono text-[11px] text-site-muted">Day 1</p>
            <p className="mt-2 text-[14px] font-semibold text-site-ink">You cross the limit</p>
            <p className="mt-1 text-[13px] leading-6 text-site-muted">
              {GRACE_DAYS} days of grace start. We email you and send an SMS to
              the number on the account.
            </p>
          </li>
          <li className="rounded-panel border border-site-hair bg-site-panel/40 p-5">
            <p className="font-mono text-[11px] text-site-muted">Days 1–{GRACE_DAYS}</p>
            <p className="mt-2 text-[14px] font-semibold text-site-ink">Everything works</p>
            <p className="mt-1 text-[13px] leading-6 text-site-muted">
              Billing, provisioning, the portal and support carry on as normal.
              Nothing is switched off.
            </p>
          </li>
          <li className="rounded-panel border border-site-hair bg-site-panel/40 p-5">
            <p className="font-mono text-[11px] text-site-muted">Day {GRACE_DAYS + 1}</p>
            <p className="mt-2 text-[14px] font-semibold text-site-ink">New subscribers are refused</p>
            <p className="mt-1 text-[13px] leading-6 text-site-muted">
              Existing subscribers keep working. Remove some, or move up to{" "}
              {growth.name} at {formatMoney(growth.priceMinor)}, and the door opens again.
            </p>
          </li>
        </ol>
        <p className="mt-6 max-w-2xl text-[13px] leading-6 text-site-muted">
          {scale.name} covers {scale.includedSubscribers.toLocaleString("en-KE")} subscribers
          at {formatMoney(scale.priceMinor)} a month. Above that, talk to us: the same
          platform runs a book of any size.
        </p>
      </Section>

      <ClosingCta
        title="Start small, grow without a migration."
        body="The plan you buy is the plan you keep until your book outgrows it. Moving up adds subscribers; it never moves your data."
        primary={{ href: "/sign-up?plan=starter&version=1", label: "Start with Starter" }}
        secondary={{ href: "/contact", label: "Talk to the team" }}
      />
    </SiteShell>
  );
}
