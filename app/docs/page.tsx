import type { Metadata } from "next";
import {
  ClosingCta,
  ColumnLines,
  Eyebrow,
  FactTable,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";

export const metadata: Metadata = {
  title: "Quickstart — Tenvik",
  description:
    "Create your ISP workspace, install Tenvik once on Windows, enrol the local site runtime, and configure MikroTik through the currently supported management paths.",
};

/**
 * The quickstart.
 *
 * WHAT THIS PAGE IS
 *
 * The five steps, in the order they happen, with the one thing that can go
 * wrong at each of them. The local Windows runtime handles discovery and
 * the RouterOS operations supported by the current connector release.
 * Some legacy console actions still use the hosted RouterOS API client and
 * require a private routed management path. Then the optional RADIUS
 * procedure in full — its values, ports, settings and checks.
 *
 * The long reference — the endpoint list, the data model, the deployment
 * runbook — is not here. It belongs to the people running an operator
 * account, and it is handed to them when they sign in. Publishing a map of
 * the inside of the platform helps nobody decide whether to buy it.
 *
 * So this page is short on purpose. If you are evaluating Tenvik, this is
 * the page to read. If you are running one, the console has the rest.
 */

/**
 * THE VALUES THE PROCEDURE TAKES.
 *
 * The first three values are used by the local Windows runtime to reach
 * the router on its private LAN. The remaining values are for optional
 * RADIUS authentication and accounting.
 */
const INPUTS: { input: string; what: string; from: string }[] = [
  {
    input: "Router address",
    what: "The router's management IP address or hostname, reachable from the Windows computer running Tenvik.",
    from: "Your private LAN. This address is used locally by the site runtime; it is not exposed as a public router endpoint.",
  },
  {
    input: "RouterOS username",
    what: "A RouterOS account that can read the router identity and perform the management operations you approve.",
    from: "Your router's local administration. Use a dedicated account with only the permissions the selected operations require.",
  },
  {
    input: "RouterOS password",
    what: "The password for that local RouterOS account. Enter it in the Tenvik desktop setup assistant.",
    from: "It is protected locally using Windows DPAPI. Do not paste it into the public console or share it with support.",
  },
  {
    input: "RADIUS shared secret",
    what: "A secret of your choosing. The same secret has to sit on the router and on your RADIUS server.",
    from: "You choose it. It is the single most common cause of a failed integration.",
  },
  {
    input: "RADIUS server address",
    what: "Where your RADIUS server runs. The router is pointed at this.",
    from: "Your server.",
  },
  {
    input: "CoA port",
    what: "The port your router accepts change-of-authority on. 3799 unless you say otherwise.",
    from: "You choose it, and it has to match your firewall rule.",
  },
];

/** WHAT HAS TO BE REACHABLE, AND FROM WHERE. */
const PORTS: { from: string; to: string; port: string; why: string }[] = [
  {
    from: "Windows site runtime",
    to: "Tenvik cloud",
    port: "443 / HTTPS",
    why: "Outbound control channel for enrolment, heartbeats, discovery and approved operations. No inbound port-forward is required.",
  },
  {
    from: "Windows site runtime",
    to: "Your router",
    port: "8728",
    why: "Local RouterOS API traffic on the trusted private LAN. The cloud does not connect directly to this port.",
  },
  {
    from: "Your router",
    to: "Your RADIUS server",
    port: "1812",
    why: "Authentication. The router checks a subscriber against the RADIUS server before it lets them on.",
  },
  {
    from: "Your RADIUS server",
    to: "Your router",
    port: "3799",
    why: "Change of authority. This is how a subscriber is disconnected or throttled while they are online.",
  },
  {
    from: "Tenvik hosted API (legacy setup routes)",
    to: "Your router",
    port: "8728",
    why: "Some existing hotspot and router-setup actions still use the hosted RouterOS client rather than the local runtime. They require a private routed management path; never expose this API publicly.",
  },
];

/** THE SETTINGS TENVIK WRITES, AND THE EXACT ROUTEROS PATHS. */
const SETTINGS: { path: string; why: string }[] = [
  {
    path: "/radius/add  =address=<your RADIUS server>  =secret=<shared secret>  =use-radius=yes  =radius-version=2",
    why: "Manual RouterOS configuration. The current local connector does not automatically apply this RADIUS client setting.",
  },
  {
    path: "/ppp/aaa/set  =use-radius=yes",
    why: "Manual RouterOS configuration. Enables RADIUS authentication for PPPoE subscribers.",
  },
  {
    path: "/ip/hotspot/profile/set  =name=default  =use-radius=yes",
    why: "Manual RouterOS configuration. Enables RADIUS authentication on the active hotspot profile; use the profile name configured on your router.",
  },
  {
    path: "/radius/incoming/set  =accept=yes  =port=3799",
    why: "Manual RouterOS configuration. Enables the CoA listener; allow your RADIUS server to reach the router on the configured port.",
  },
];

/** THE THINGS THAT GO WRONG, AND WHAT TO DO ABOUT EACH. */
const FAILURES: { symptom: string; cause: string; fix: string }[] = [
  {
    symptom: "Nothing is found by the sweep",
    cause: "The range is wrong, or the router's API is not on 8728.",
    fix: "Check the private-LAN address and discovery range. Confirm the Windows runtime is on the same routed management network and the RouterOS API is enabled only for that trusted network.",
  },
  {
    symptom: "The scan cannot log in.",
    cause:
      "The address is right, but the RouterOS credentials are not, or the account may not read the configuration.",
    fix: "Check the host, API port and local RouterOS account. Confirm the account can read /system/resource and has only the permissions needed for the operations you intend to run.",
  },
  {
    symptom: "Subscribers sign in, and the platform never sees them.",
    cause:
      "The router is authenticating subscribers locally instead of against the RADIUS server.",
    fix: "In RouterOS, enable /ppp/aaa use-radius=yes and verify the RADIUS server and shared secret. This can fail silently while the router still looks healthy.",
  },
  {
    symptom: "Hotspot logins are not checked.",
    cause: "The default hotspot profile is not using RADIUS.",
    fix: "In RouterOS, enable use-radius=yes on the active hotspot profile and confirm that the profile points to the intended RADIUS server.",
  },
  {
    symptom: "A subscriber is not disconnected when they should be.",
    cause:
      "The router is not accepting change-of-authority, usually because of a firewall rule.",
    fix: "Enable the incoming RADIUS listener in RouterOS and allow the RADIUS server to reach the router on the configured CoA port.",
  },
  {
    symptom: "The access request is rejected, or times out.",
    cause:
      "The shared secret on the two sides differs, or the RADIUS server is not answering on the port.",
    fix: "A router that answers the port and rejects the request is the usual answer here, and it is a secret mismatch. Check both sides against the value you registered.",
  },
  {
    symptom: "The password is refused",
    cause: "The RouterOS user needs the API group, not just the read group.",
    fix: "Use a dedicated RouterOS account with the API permission required by the local runtime; do not expose that account or API port publicly.",
  },
  {
    symptom: "Sign-in works, and usage never arrives.",
    cause:
      "Authentication and accounting are separate services, and only one of them is being pointed at the platform.",
    fix: "Point the accounting side at the platform as well. Sign-in keeps working while accounting is broken, so nothing looks wrong until the bill is wrong.",
  },
  {
    symptom: "The portal does not appear",
    cause:
      "The browser cannot reach the portal, or the router has no http-server set.",
    fix: "Open your portal address from a phone on the wifi. If it works there, the router needs the portal address set again.",
  },
];

const NEEDS = [
  {
    name: "A Windows computer at the site",
    detail:
      "Install Tenvik once on a Windows computer connected to the same trusted private LAN as the MikroTik routers. The installer includes the local management runtime and discovery agent; there is no separate connector installation.",
  },
  {
    name: "A MikroTik router",
    detail:
      "RouterOS 7 is what we test against. RouterOS 6 works, but the hotspot portal needs 7.",
  },
  {
    name: "Optional: a RADIUS server",
    detail:
      "Only if you want central authentication. FreeRADIUS, with accounting switched on. You do not need one to start: subscriber accounts can be written to the MikroTik through the existing private routed management path. The local connector does not yet write subscriber credentials or RADIUS profiles.",
  },
  {
    name: "Your ISP's M-Pesa collection account (optional)",
    detail:
      "Your own Safaricom Paybill and Daraja credentials are used for collecting payments from your ISP customers. You can create the workspace and complete network setup before configuring collections. This is separate from Tenvik's own subscription billing.",
  },
];

const STEPS = [
  {
    n: "1",
    title: "Choose a plan and create the account",
    body: "Choose Starter, Growth or Scale on the pricing page, create your operator account, verify your email and create the ISP workspace. The exact plan you selected is assigned to the workspace and its 14-day Tenvik trial begins.",
    check: "You are signed in and the workspace shows the same Tenvik plan you selected.",
  },
  {
    n: "2",
    title: "Install Tenvik once on Windows",
    body: "Install the unified Tenvik Windows desktop app on a computer connected to the site's private router LAN. It installs one Windows service that supervises router management and discovery. There is no separate connector download, PowerShell setup or Node.js installation.",
    check: "The desktop app is installed and its local site-service panel is available.",
  },
  {
    n: "3",
    title: "Enrol the site and verify the router",
    body: "In Network → Remote, choose Set up one Tenvik site runtime, select the site and routers, and create the one-time management and discovery credentials. Open the desktop setup assistant, approve the Windows administrator prompt and enter those tokens in their masked fields. Add the RouterOS credentials; the assistant stores them locally and verifies the router with a read-only identity check before you confirm the binding. Optional RADIUS settings are documented below for manual RouterOS configuration; the current local connector does not apply them automatically.",
    check:
      "Network → Remote and Device Discovery show recent check-ins, and the approved router identity matches the router selected in your workspace.",
  },
  {
    n: "4",
    title: "Configure the hotspot and customer portal",
    body: "The hotspot setup screen currently uses the hosted RouterOS API path, not the local runtime. Use it only when the router has a private routed management path to Tenvik; never expose the API publicly. If your router is private-LAN-only, configure the hotspot server and walled garden manually in RouterOS until this operation is moved to the local runtime.",
    check:
      "A customer joining your Wi-Fi sees your portal, not the MikroTik default login page, and the router API remains private.",
  },
  {
    n: "5",
    title: "Configure packages and serve your first subscriber",
    body: "Create the internet packages your ISP sells, add a subscriber with their site and access type, or generate a batch of voucher codes. These are your ISP's customer packages, separate from the Tenvik Starter, Growth or Scale platform subscription.",
    check:
      "Your first test subscriber or voucher is created and its router provisioning completes through an approved private management path.",
  },
];

/**
 * THE PROCEDURE.
 *
 * The console runs these in exactly this order. Each step is idempotent,
 * so running it twice on a wired router changes nothing and says so.
 */
const PROCEDURE = [
  {
    n: "1",
    title: "Create the site runtime identities",
    body: "In Network → Remote, choose Set up one Tenvik site runtime, select the site and the routers this computer may manage, then create the management and discovery identities together.",
    detail:
      "Tenvik displays one-time tokens for the two identities. Copy them securely; they cannot be retrieved later. They are scoped to the workspace, site and router selection.",
  },
  {
    n: "2",
    title: "Install and enrol the local runtime",
    body: "Install the Tenvik Windows desktop app once, open its setup assistant and approve the administrator prompt. Enter the management and discovery tokens in their masked fields.",
    detail:
      "One Windows service supervises the RouterOS management runtime and discovery agent. The local service initiates outbound HTTPS to Tenvik; no inbound port-forward or separate connector install is required.",
  },
  {
    n: "3",
    title: "Verify and bind the router",
    body: "Enter the router's private-LAN address and RouterOS credentials in the assistant. The local runtime performs a read-only system-identity request, then asks you to confirm that the returned identity matches the router selected in Tenvik.",
    detail:
      "RouterOS credentials are protected locally with Windows DPAPI. Do not expose the API port publicly. The router binding is not confirmed until the cloud identity and local router identity agree.",
  },
  {
    n: "4",
    title: "Configure optional RADIUS manually",
    body: "The current local connector does not write RADIUS profiles, PPP AAA settings or firewall listeners. If you use RADIUS, apply the four reference commands below yourself in WinBox or the RouterOS terminal, then read the settings back and verify each one.",
    detail:
      "Do not interpret a successful connector heartbeat as proof that RADIUS is configured. Authentication, accounting and change-of-authority each need their own test.",
  },
  {
    n: "5",
    title: "Verify and test",
    body: "Read the four RADIUS settings back from the router, then run the RADIUS authentication test from the console. Confirm the result is accepted, rejected or no response before moving production subscribers onto the configuration.",
    detail:
      "The check is deliberately reported per setting and per test. A successful local API connection alone does not prove that subscriber authentication, accounting or CoA works end to end.",
  },
];

export default function DocsPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Quickstart"
        title="An afternoon, start to finish."
        lead="Five steps, then the MikroTik procedure in full."
        index={[
          {
            label: "What you need",
            detail: "Four things",
            href: "#needs",
          },
          {
            label: "The five steps",
            detail: "In the order they happen",
            href: "#steps",
          },
          {
            label: "The MikroTik procedure",
            detail: "Values, ports, settings, checks",
            href: "#mikrotik",
          },
          {
            label: "When it goes wrong",
            detail: "Nine problems and their fixes",
            href: "#trouble",
          },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/pricing">Choose a Tenvik plan</SiteButton>
          <SiteButton href="#mikrotik" variant="secondary">
            The MikroTik procedure
          </SiteButton>
        </div>
      </PageHero>

      <Section id="needs" eyebrow="What you need" title="Four things.">
        <div className="mt-10 grid gap-6 md:grid-cols-2 xl:grid-cols-4">
          {NEEDS.map((item) => (
            <div key={item.name} className="site-panel p-6">
              <h3 className="text-[18px] font-semibold tracking-tight text-site-ink">
                {item.name}
              </h3>
              <p className="mt-2.5 text-[14.5px] leading-relaxed text-site-muted">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        id="steps"
        eyebrow="The five steps"
        title="In the order they happen."
        className="border-t border-site-hair"
      >
        <ol className="mt-12 space-y-8">
          {STEPS.map((step) => (
            <li key={step.n} className="grid gap-4 md:grid-cols-[72px_1fr]">
              <div className="font-mono text-[13px] tracking-[0.14em] text-site-accent">
                {String(step.n).padStart(2, "0")}
              </div>
              <div>
                <h3 className="text-[21px] font-semibold tracking-tight text-site-ink">
                  {step.title}
                </h3>
                <p className="mt-2.5 max-w-[62ch] text-[16px] leading-relaxed text-site-muted">
                  {step.body}
                </p>
                <p className="mt-3 flex gap-2.5 text-[14px] leading-relaxed text-site-faint">
                  <span
                    aria-hidden="true"
                    className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-site-copper"
                  />
                  <span>
                    <span className="font-medium text-site-muted">
                      You know it worked when:{" "}
                    </span>
                    {step.check}
                  </span>
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      {/* -------------------------------------------------------------------
          THE MIKROTIK PROCEDURE.

          The local runtime setup and optional RADIUS reference,
          in one place. The connector handles discovery and the RouterOS
          operations supported by the current release. Some existing setup
          screens still use the hosted RouterOS client and need a private
          routed management path.
          ------------------------------------------------------------------- */}
      <section
        id="mikrotik"
        className="relative scroll-mt-24 border-y border-site-hair bg-site-panel/30"
      >
        <ColumnLines fade />
        <div className="relative mx-auto max-w-site px-gutter py-section">
          <Eyebrow>The MikroTik procedure</Eyebrow>
          <h2 className="display mt-4 max-w-[18ch] text-[30px] leading-[1.08] text-site-ink md:text-[42px]">
            Connect your router.
          </h2>
          <p className="mt-5 max-w-[52ch] text-[16.5px] leading-relaxed text-site-muted">
            The local runtime uses outbound HTTPS for discovery and the
            RouterOS operations supported by the current connector release.
            Some legacy hotspot and router-setup routes still use the hosted
            RouterOS client and need a private routed path. The RADIUS
            configuration below is optional; local MikroTik accounts need
            none of it.
          </p>

          <ol className="mt-12 space-y-6">
            {PROCEDURE.map((step) => (
              <li
                key={step.n}
                className="site-panel grid gap-4 p-6 md:grid-cols-[72px_1fr]"
              >
                <div className="font-mono text-[13px] tracking-[0.14em] text-site-accent">
                  {String(step.n).padStart(2, "0")}
                </div>
                <div>
                  <h3 className="text-[19px] font-semibold tracking-tight text-site-ink">
                    {step.title}
                  </h3>
                  <p className="mt-2.5 max-w-[62ch] text-[16px] leading-relaxed text-site-muted">
                    {step.body}
                  </p>
                  <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-site-faint">
                    {step.detail}
                  </p>
                </div>
              </li>
            ))}
          </ol>

          <div className="mt-14 grid gap-10 lg:grid-cols-2 lg:gap-14">
            <div>
              <Eyebrow>The RADIUS values (optional)</Eyebrow>
              <div className="mt-5 space-y-5">
                {INPUTS.map((input) => (
                  <div key={input.input}>
                    <div className="text-[15px] font-medium text-site-ink">
                      {input.input}
                    </div>
                    <p className="mt-1 text-[14.5px] leading-relaxed text-site-muted">
                      {input.what}
                    </p>
                    <p className="mt-1 text-[13.5px] leading-relaxed text-site-faint">
                      {input.from}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <Eyebrow>The ports</Eyebrow>
              <div className="mt-5">
                <FactTable
                  headers={["From", "To", "Port", "Why"]}
                  rows={PORTS.map((port) => [
                    port.from,
                    port.to,
                    port.port,
                    port.why,
                  ])}
                />
              </div>

              <div id="radius" className="mt-10 scroll-mt-24">
                <Eyebrow>The four manual RADIUS settings</Eyebrow>
                <div className="mt-5 space-y-4">
                  {SETTINGS.map((setting) => (
                    <div
                      key={setting.path}
                      className="overflow-hidden rounded-[14px] border border-site-hair bg-site-raised"
                    >
                      <pre className="overflow-x-auto px-5 py-4 font-mono text-[12px] leading-relaxed text-site-accent">
                        {setting.path}
                      </pre>
                      <p className="border-t border-site-hair px-5 py-3 text-[13.5px] leading-relaxed text-site-muted">
                        {setting.why}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <Section
        id="trouble"
        eyebrow="When it goes wrong"
        title="Nine problems, and what to do about them."
        className="border-b border-site-hair"
      >
        <div className="mt-10 overflow-hidden rounded-[14px] border border-site-hair bg-site-panel">
          <div className="divide-y divide-site-hair">
            {FAILURES.map((row) => (
              <div key={row.symptom} className="grid gap-2 p-6 md:grid-cols-3">
                <div className="text-[16px] font-medium text-site-ink">
                  {row.symptom}
                </div>
                <div className="text-[14.5px] leading-relaxed text-site-muted">
                  {row.cause}
                </div>
                <div className="text-[14.5px] leading-relaxed text-site-muted">
                  {row.fix}
                </div>
              </div>
            ))}
          </div>
        </div>
      </Section>

      <ClosingCta
        title="That is the whole of it."
        body="Everything past this point is in the console, where it belongs."
        primary={{ href: "/pricing", label: "Compare Tenvik plans" }}
        secondary={{ href: "/contact", label: "Ask a question" }}
      />
    </SiteShell>
  );
}
