import type { Metadata } from "next";
import {
  ClosingCta,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";

export const metadata: Metadata = {
  title: "Quickstart — Tenvik",
  description:
    "Create your ISP workspace, install Tenvik once on Windows, enrol the site runtime and verify your MikroTik connection.",
};

const REQUIREMENTS = [
  {
    title: "A Windows computer at the site",
    detail:
      "Install Tenvik on a Windows computer connected to the same trusted private LAN as the MikroTik routers you intend to manage.",
  },
  {
    title: "A supported MikroTik router",
    detail:
      "Have the router's management address, RouterOS username and password available. Confirm that the RouterOS API is enabled only on the private management network.",
  },
  {
    title: "A site and router record in Tenvik",
    detail:
      "Create the site and register the intended router in your workspace before enrolling the local runtime.",
  },
  {
    title: "Payment-provider setup when you are ready to collect",
    detail:
      "You can create the workspace and complete network setup before configuring your ISP's own M-Pesa Paybill or other collection provider.",
  },
];

const STEPS = [
  {
    n: "01",
    title: "Choose your Tenvik plan and create an account",
    body:
      "Select Starter, Growth or Scale on the pricing page. Create your operator account, verify your email and create the ISP workspace. The selected plan is carried into that workspace and its 14-day Tenvik trial.",
    check:
      "The workspace opens in the Tenvik console with the plan you selected.",
  },
  {
    n: "02",
    title: "Install Tenvik once on Windows",
    body:
      "Download the Tenvik Windows desktop installer from the official releases page and install it on a computer connected to the site's private router LAN. The desktop installer installs one Windows service that supervises the RouterOS management runtime and discovery agent. Do not install a separate connector or a separate Node.js runtime.",
    check:
      "Tenvik is installed and the local site-service panel is available in the desktop app.",
  },
  {
    n: "03",
    title: "Create the site runtime credentials",
    body:
      "In the Tenvik console, open Network → Remote and choose Set up one Tenvik site runtime. Select the site and the routers this computer is allowed to manage. Tenvik creates the management and discovery identities and displays each one-time token. Copy them securely; they cannot be retrieved later.",
    check:
      "The site runtime and discovery identities are created for the correct workspace, site and router selection.",
  },
  {
    n: "04",
    title: "Complete setup in the desktop assistant",
    body:
      "In Tenvik desktop, choose Open setup assistant. Approve the Windows administrator prompt. Enter the management and discovery tokens in their masked fields, then provide the RouterOS credentials when prompted. The assistant stores secrets using Windows DPAPI and validates the router with a read-only identity request before asking you to confirm the binding.",
    check:
      "The assistant confirms the local service is enrolled and the router identity matches the router selected in Tenvik.",
  },
  {
    n: "05",
    title: "Verify both services before managing subscribers",
    body:
      "Return to Network → Remote and Device Discovery. Confirm the management connector and discovery collector both report recent check-ins. If either is offline, stop and review the local service diagnostics before attempting router operations.",
    check:
      "The management and discovery components are online, and the intended router is bound to the site.",
  },
  {
    n: "06",
    title: "Configure your ISP services",
    body:
      "Create the internet packages and service policies your ISP sells, add subscribers, and configure billing and customer-portal settings. Connect your own payment-provider account when you are ready to collect payments. These ISP customer packages and collections are separate from the Tenvik plan you selected at signup.",
    check:
      "Your own packages and policies are configured, and a controlled test subscriber can be provisioned after the router acceptance checks pass.",
  },
];

export default function DocsPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Quickstart"
        title="Set up Tenvik at your ISP site."
        lead="One account, one Tenvik Windows installation, and a guided site-enrolment process. The local runtime connects to Tenvik over outbound HTTPS and manages routers from inside your private network."
        index={[
          { label: "What you need", detail: "Before you install", href: "#requirements" },
          { label: "Setup sequence", detail: "Six steps from account to site", href: "#steps" },
          { label: "Network safety", detail: "Keep router access private", href: "#safety" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/sign-up">Create your account</SiteButton>
          <SiteButton href="https://github.com/KyleBrian/tenvik-keyd/releases" variant="secondary">Tenvik releases</SiteButton>
        </div>
      </PageHero>

      <Section
        id="requirements"
        eyebrow="Before you begin"
        title="What you need at the site."
        lead="Have these ready before starting the local network setup."
      >
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {REQUIREMENTS.map((item) => (
            <article key={item.title} className="rounded-panel border border-site-hair bg-site-panel/40 p-5">
              <h2 className="text-[15px] font-semibold text-site-ink">{item.title}</h2>
              <p className="mt-2 text-[13px] leading-6 text-site-muted">{item.detail}</p>
            </article>
          ))}
        </div>
      </Section>

      <Section
        id="steps"
        eyebrow="The setup"
        title="Follow the steps in this order."
        lead="The desktop installer includes the local site runtime. You do not download or install a separate connector."
        className="border-y border-site-hair bg-site-panel/30"
      >
        <ol className="mt-8 space-y-4">
          {STEPS.map((step) => (
            <li key={step.n} className="grid gap-4 rounded-panel border border-site-hair bg-site-ground/50 p-5 md:grid-cols-[4rem_1fr] md:p-6">
              <p className="font-mono text-[12px] text-site-accent">{step.n}</p>
              <div>
                <h2 className="text-[16px] font-semibold text-site-ink">{step.title}</h2>
                <p className="mt-2 text-[13px] leading-7 text-site-muted">{step.body}</p>
                <p className="mt-3 border-t border-site-hair pt-3 text-[12px] leading-6 text-site-ink">
                  <span className="font-semibold">Check:</span> {step.check}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section
        id="safety"
        eyebrow="Network safety"
        title="Keep RouterOS access on the private LAN."
        lead="The Windows runtime initiates outbound HTTPS to Tenvik. RouterOS management traffic stays between the Windows computer and the router on the local network."
      >
        <div className="mt-8 max-w-3xl space-y-4 text-[14px] leading-7 text-site-muted">
          <p>
            Do not expose the RouterOS API to the public internet, create a
            router port-forward for it, or allow management traffic across an
            untrusted network. The current local RouterOS transport requires
            an isolated, trusted private LAN and explicit confirmation in the
            setup process.
          </p>
          <p>
            Installation and discovery do not authorise arbitrary router
            changes. Start with read-only identity verification. Run write
            operations only after the router, site and intended change have
            been checked.
          </p>
          <p>
            If the runtime or discovery collector does not check in, stop.
            Check Windows service status, outbound HTTPS reachability and the
            redacted local diagnostics. Do not repeatedly enrol or reinstall
            over an existing site identity.
          </p>
        </div>
      </Section>

      <ClosingCta
        title="Start with your first ISP workspace."
        body="Choose the Tenvik plan that fits your subscriber book, create your account and follow the site setup sequence."
        primary={{ href: "/pricing", label: "Compare Tenvik plans" }}
        secondary={{ href: "/contact", label: "Get setup help" }}
      />
    </SiteShell>
  );
}
