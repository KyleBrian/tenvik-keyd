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
  title: "Tenvik — one connected workspace for internet service providers",
  description:
    "Manage ISP customers, subscriptions, billing, payments, network operations, hotspot services and support in one connected platform.",
};

export default function HomePage() {
  return (
    <SiteShell showAuth={false}>
      <PageHero
        eyebrow="ISP operations, connected"
        title="Run your internet business from one place."
        lead="Tenvik brings customer management, service plans, billing, collections, network operations and customer support into one workspace—so your team can spend less time switching tools and more time keeping people connected."
        index={[
          { label: "Customers & services", detail: "Keep subscribers, plans and service history together", href: "#customers" },
          { label: "Billing & payments", detail: "Follow invoices, balances and collections", href: "#billing" },
          { label: "Network operations", detail: "Work with supported MikroTik equipment and service policies", href: "#network" },
          { label: "The people building Tenvik", detail: "Meet the team", href: "#team" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/sign-up">Create an account</SiteButton>
          <SiteButton href="/platform" variant="secondary">Explore the platform</SiteButton>
        </div>
      </PageHero>

      <Section
        id="customers"
        eyebrow="Your customers"
        title="Know the customer, the service and the history."
        lead="Keep customer records, subscriptions, packages and service activity connected. Give your team a clearer view of who is connected, what they receive and what needs attention."
      >
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <FeatureCard eyebrow="01 / Customer records" title="One customer view">
            Find account details, active services, payments and support activity without piecing the story together from separate tools.
          </FeatureCard>
          <FeatureCard eyebrow="02 / Service plans" title="Packages that make sense">
            Organise the internet packages you sell, the prices you charge and the service rules attached to each plan.
          </FeatureCard>
          <FeatureCard eyebrow="03 / Customer experience" title="A place for subscribers">
            Give customers access to supported self-service journeys for account information, bills, usage and service requests.
          </FeatureCard>
        </div>
      </Section>

      <Section
        id="billing"
        eyebrow="Your finances"
        title="Make billing and collections easier to follow."
        lead="Bring invoices, payment activity, balances and collection follow-up into the same operational picture. Tenvik supports mobile-money workflows, including M-Pesa, where configured."
        className="border-y border-site-hair bg-site-panel/30"
      >
        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <FeatureCard title="Billing and account balances">
            Manage recurring and prepaid services, review invoices and keep track of what customers owe.
          </FeatureCard>
          <FeatureCard title="Payment visibility">
            Follow incoming payments and their status, and make it easier for staff to understand what has been collected and what still needs attention.
          </FeatureCard>
        </div>
      </Section>

      <Section
        id="network"
        eyebrow="Your network"
        title="Connect business operations to service delivery."
        lead="Tenvik brings network operations closer to subscriber and billing workflows, with support for MikroTik environments and configurable access services."
      >
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <FeatureCard title="MikroTik operations">
            Work with supported router connections, network status and service-management tasks from the Tenvik workspace.
          </FeatureCard>
          <FeatureCard title="Usage and fair use">
            Review subscriber usage and manage configured usage limits and fair-use policies.
          </FeatureCard>
          <FeatureCard title="Hotspot services">
            Organise prepaid access, vouchers, packages and customer-facing hotspot journeys.
          </FeatureCard>
        </div>
        <div className="mt-8">
          <SiteButton href="/docs" variant="secondary">Read the setup guide</SiteButton>
        </div>
      </Section>

      <Section
        eyebrow="More than connectivity"
        title="Keep the work around the network organised."
        lead="From support requests and field work to equipment, reporting and day-to-day administration, Tenvik is designed to give growing providers a more connected view of their operation."
        className="border-y border-site-hair bg-site-panel/30"
      >
        <div className="mt-10 grid gap-5 md:grid-cols-3">
          <FeatureCard title="Support and field work">
            Track customer issues, installations, repairs and the work that keeps services running.
          </FeatureCard>
          <FeatureCard title="Equipment and inventory">
            Keep operational equipment and stock activity easier to account for.
          </FeatureCard>
          <FeatureCard title="Reports and oversight">
            Review business activity and operational information in one place.
          </FeatureCard>
        </div>
      </Section>

      <Section
        id="team"
        eyebrow="The people behind Tenvik"
        title="Built by people who care about the work ISPs do."
        lead="Tenvik is shaped by hands-on product development, engineering and clear communication. We are building it with the people who operate networks in mind."
      >
        <div className="mt-10 grid gap-8 rounded-2xl border border-site-hair bg-site-panel/50 p-6 md:grid-cols-[180px_1fr] md:items-center md:p-8">
          <div
            role="img"
            aria-label="Portrait placeholder for Bridget Daniels Mumbi"
            className="flex aspect-square w-full max-w-[180px] items-center justify-center rounded-xl border border-dashed border-site-rule bg-site-raised font-display text-4xl font-semibold tracking-tight text-site-faint"
          >
            BDM
          </div>
          <div>
            <p className="site-label">Content & Development</p>
            <h3 className="mt-3 text-2xl font-semibold tracking-tight text-site-ink">
              Bridget Daniels Mumbi
            </h3>
            <p className="mt-3 max-w-[58ch] text-[15.5px] leading-relaxed text-site-muted">
              Bridget leads Tenvik’s content and contributes to product development. She helps shape how we explain the product and how the platform grows.
            </p>
            <p className="mt-4 text-xs text-site-faint">
              Team portrait to be added.
            </p>
          </div>
        </div>
      </Section>

      <ClosingCta
        title="A clearer way to run your ISP."
        body="Explore Tenvik, see how its workflows fit your operation and tell us what your team needs."
        primary={{ href: "/sign-up", label: "Create an account" }}
        secondary={{ href: "/contact", label: "Talk to the team" }}
      />
    </SiteShell>
  );
}
