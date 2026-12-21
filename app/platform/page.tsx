import Link from "next/link";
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

      <Section
        eyebrow="Getting started"
        title="From account creation to your first connected site."
        lead="The setup follows the order your ISP needs: choose a Tenvik plan, create your workspace, install Tenvik on a Windows computer at your site, then enrol and verify the local site runtime."
        className="border-y border-site-hair bg-site-panel/30"
      >
        <ol className="mt-10 grid gap-4 md:grid-cols-2">
          <li className="rounded-panel border border-site-hair bg-site-panel/50 p-5">
            <p className="font-mono text-[11px] text-site-accent">01 / Account</p>
            <h3 className="mt-2 text-[15px] font-semibold text-site-ink">Choose a plan and create your account</h3>
            <p className="mt-2 text-[13px] leading-6 text-site-muted">Select Starter, Growth or Scale, verify your email and create the workspace for your ISP. Your 14-day Tenvik trial starts with that workspace.</p>
          </li>
          <li className="rounded-panel border border-site-hair bg-site-panel/50 p-5">
            <p className="font-mono text-[11px] text-site-accent">02 / Install</p>
            <h3 className="mt-2 text-[15px] font-semibold text-site-ink">Install Tenvik once on Windows</h3>
            <p className="mt-2 text-[13px] leading-6 text-site-muted">Use one Tenvik desktop installer on a Windows computer connected to your private router LAN. The installer installs one Windows service that supervises router management and discovery; there is no separate connector installation.</p>
          </li>
          <li className="rounded-panel border border-site-hair bg-site-panel/50 p-5">
            <p className="font-mono text-[11px] text-site-accent">03 / Enrol</p>
            <h3 className="mt-2 text-[15px] font-semibold text-site-ink">Set up the site runtime</h3>
            <p className="mt-2 text-[13px] leading-6 text-site-muted">In Network → Remote, select the site and routers and create the site credentials. Open the desktop setup assistant, approve the Windows administrator prompt and enter the one-time credentials in the masked fields.</p>
          </li>
          <li className="rounded-panel border border-site-hair bg-site-panel/50 p-5">
            <p className="font-mono text-[11px] text-site-accent">04 / Verify</p>
            <h3 className="mt-2 text-[15px] font-semibold text-site-ink">Confirm the site is online</h3>
            <p className="mt-2 text-[13px] leading-6 text-site-muted">The assistant validates the router credentials with a read-only identity check. Return to Network → Remote and Device Discovery and confirm both site services have checked in before running network operations.</p>
          </li>
        </ol>
        <p className="mt-6 max-w-3xl text-[12px] leading-6 text-site-muted">RouterOS API access stays on the trusted private LAN. Do not expose it to the public internet or create a port-forward for it. Read the <Link href="/docs" className="text-site-accent underline underline-offset-4">Tenvik quickstart</Link> for prerequisites and the full setup sequence.</p>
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
