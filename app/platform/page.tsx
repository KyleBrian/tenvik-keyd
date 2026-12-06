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
  title: "The Tenvik platform — connected ISP operations",
  description:
    "Explore how Tenvik brings subscriber management, billing, payments, network operations, hotspot services and support together.",
};

export default function PlatformPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="The platform"
        title="The everyday work of an ISP, connected."
        lead="Tenvik is designed around the way an internet provider operates: looking after customers, delivering services, collecting payments, managing network equipment and responding when something needs attention."
        index={[
          { label: "Customer operations", detail: "Customers, subscriptions and plans", href: "#customers" },
          { label: "Billing and payments", detail: "Invoices, balances and collections", href: "#finance" },
          { label: "Network and access", detail: "MikroTik, usage and hotspot workflows", href: "#network" },
          { label: "Support and visibility", detail: "Field work, inventory and reporting", href: "#operations" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/sign-up">Create an account</SiteButton>
          <SiteButton href="/docs" variant="secondary">Read the quickstart</SiteButton>
        </div>
      </PageHero>

      <Section id="customers" eyebrow="01 / Customers" title="Keep subscriber relationships organised." lead="Understand who your customers are, which services they use and what has happened on their accounts.">
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <FeatureCard title="Customer records">Maintain customer details and a useful view of their service relationship.</FeatureCard>
          <FeatureCard title="Subscriptions and plans">Organise service packages, subscription status, changes and renewals.</FeatureCard>
          <FeatureCard title="Customer self-service">Support customer-facing journeys for reviewing account details, bills, usage and requests.</FeatureCard>
        </div>
      </Section>

      <Section id="finance" eyebrow="02 / Finance" title="Follow the money from invoice to collection." lead="Bring billing and payment activity together so staff can understand what is due, what has been paid and what needs follow-up." className="border-y border-site-hair bg-site-panel/30">
        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <FeatureCard title="Billing and invoicing">Manage recurring and prepaid charges, invoices, balances and account adjustments.</FeatureCard>
          <FeatureCard title="Payment collection">Work with supported payment methods, including M-Pesa workflows where configured, and review collection activity.</FeatureCard>
        </div>
      </Section>

      <Section id="network" eyebrow="03 / Network" title="Bring service delivery into the same workflow." lead="Connect subscriber operations with supported network-management workflows, including MikroTik environments.">
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <FeatureCard title="Router operations">Manage supported MikroTik connections and review relevant network status and operations.</FeatureCard>
          <FeatureCard title="Usage and fair use">Monitor available usage information and apply configured service limits and fair-use policies.</FeatureCard>
          <FeatureCard title="Hotspot access">Manage prepaid vouchers, packages and customer-facing hotspot experiences.</FeatureCard>
        </div>
      </Section>

      <Section id="operations" eyebrow="04 / Operations" title="Make the rest of the work visible." lead="A provider does more than provision a connection. Tenvik also helps organise the people, equipment and follow-up that keep customers online." className="border-y border-site-hair bg-site-panel/30">
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <FeatureCard title="Support and work orders">Organise customer issues, installations, repairs and assigned work.</FeatureCard>
          <FeatureCard title="Equipment and stock">Keep track of equipment and inventory activity relevant to service delivery.</FeatureCard>
          <FeatureCard title="Reports and oversight">Review operational and business information to support better decisions.</FeatureCard>
        </div>
      </Section>

      <Section eyebrow="Designed to grow" title="One platform that can evolve with your operation." lead="We are continuing to improve onboarding, operational visibility, billing accuracy and the connection between customer accounts and network service. Product capabilities and integrations depend on the current release and your organisation’s configuration.">
        <div className="mt-8">
          <SiteButton href="/contact" variant="secondary">Discuss your requirements</SiteButton>
        </div>
      </Section>

      <ClosingCta
        title="See how Tenvik fits your operation."
        body="Start exploring the platform or speak with the team about your ISP’s needs."
        primary={{ href: "/sign-up", label: "Create an account" }}
        secondary={{ href: "/contact", label: "Contact us" }}
      />
    </SiteShell>
  );
}
