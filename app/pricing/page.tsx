import type { Metadata } from "next";
import {
  ClosingCta,
  FeatureCard,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";

export const metadata: Metadata = {
  title: "Pricing — Tenvik",
  description:
    "Talk with the Tenvik team about the right setup for your internet service provider.",
};

export default function PricingPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Pricing"
        title="A setup that fits the way your ISP works."
        lead="The right Tenvik setup depends on the size of your operation, the services you use and the integrations you need. Speak with the team for current pricing and a clear explanation of what is included."
        index={[
          { label: "Platform scope", detail: "Understand the workflows available", href: "#scope" },
          { label: "Your environment", detail: "Discuss hosting and network requirements", href: "#environment" },
          { label: "Talk to us", detail: "Get current pricing information", href: "#contact" },
        ]}
      >
        <SiteButton href="/contact">Request pricing information</SiteButton>
      </PageHero>

      <Section id="scope" eyebrow="What the platform brings together" title="The core work of your ISP in one workspace." lead="Tenvik is designed to connect customer management, service plans, billing, payments, network operations, hotspot services, support and reporting. The exact capabilities available depend on your current release and configuration.">
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <FeatureCard title="Customer and service operations">Subscriber records, service packages, subscriptions and customer-facing workflows.</FeatureCard>
          <FeatureCard title="Billing and collections">Invoices, balances, payment activity and supported mobile-money integrations.</FeatureCard>
          <FeatureCard title="Network operations">Supported MikroTik workflows, usage visibility, configured access policies and hotspot services.</FeatureCard>
        </div>
      </Section>

      <Section id="environment" eyebrow="Your environment" title="Let's understand what you need before quoting." lead="We will discuss your subscriber base, current billing process, network equipment, payment methods and preferred operating setup. That helps us explain the right scope without promising features or service levels that have not been agreed." className="border-y border-site-hair bg-site-panel/30">
        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <FeatureCard title="Your network and integrations">Tell us about your routers, access methods, payment providers and any existing tools you need to work alongside.</FeatureCard>
          <FeatureCard title="Your team and operations">Explain how your staff handle customers, collections, support and field work so we can discuss a practical rollout.</FeatureCard>
        </div>
      </Section>

      <Section id="contact" eyebrow="Current pricing" title="Get a clear, current quote." lead="Pricing, onboarding scope and any third-party provider charges should be confirmed directly with the Tenvik team. We are updating our public plans to reflect the current product and will not publish outdated prices or unsupported service guarantees.">
        <div className="mt-8">
          <SiteButton href="/contact">Talk to the Tenvik team</SiteButton>
        </div>
      </Section>

      <ClosingCta
        title="Tell us about your ISP."
        body="Share a little about your operation and the team can help you understand the available setup."
        primary={{ href: "/contact", label: "Contact Tenvik" }}
        secondary={{ href: "/platform", label: "Explore the platform" }}
      />
    </SiteShell>
  );
}
