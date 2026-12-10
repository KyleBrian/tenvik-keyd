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
    "Start with Tenvik in an afternoon: what you need, the five steps to a billing ISP, the MikroTik procedure in full, and where to get help.",
};

/**
 * The quickstart.
 *
 * WHAT THIS PAGE IS
 *
 * The five steps, in the order they happen, with the one thing that can go
 * wrong at each of them. Then the MikroTik procedure in full — the values
 * it takes, the ports that have to be open, the four settings it writes
 * and the five checks that follow them.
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
 * Six values, and every one of them comes from the operator's own
 * network. Nothing here is a value Tenvik supplies.
 */
const INPUTS: { input: string; what: string; from: string }[] = [
  {
    input: "Router address",
    what: "The router's own IP address or hostname, as the platform will reach it.",
    from: "Your network. Register the address the router reports in its own requests — everything on it is then attributed correctly.",
  },
  {
    input: "RouterOS username",
    what: "A RouterOS account that may read the configuration and write the four settings below.",
    from: "Your router's own admin access.",
  },
  {
    input: "RouterOS password",
    what: "The password for that account. Entered once, stored encrypted, never shown again.",
    from: "Your router's own admin access. A freshly reset MikroTik has no password — leave it blank and use the username admin.",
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
    from: "Tenvik",
    to: "Your router",
    port: "8728",
    why: "The RouterOS API. Tenvik reads the configuration and writes the four settings through it.",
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
];

/** THE SETTINGS TENVIK WRITES, AND THE EXACT ROUTEROS PATHS. */
const SETTINGS: { path: string; why: string }[] = [
  {
    path: "/radius/add  =address=<your RADIUS server>  =secret=<shared secret>  =use-radius=yes  =radius-version=2",
    why: "Points the router's RADIUS client at your server, with the shared secret, and switches the client on.",
  },
  {
    path: "/ppp/aaa/set  =use-radius=yes",
    why: "Makes PPPoE subscribers authenticate against the RADIUS server instead of a list on the router itself.",
  },
  {
    path: "/ip/hotspot/profile/set  =name=default  =use-radius=yes",
    why: "The same for hotspot logins. The profile has to be the one named default.",
  },
  {
    path: "/radius/incoming/set  =accept=yes  =port=3799",
    why: "Opens the listener the platform uses to disconnect or throttle a live session.",
  },
];

/** THE THINGS THAT GO WRONG, AND WHAT TO DO ABOUT EACH. */
const FAILURES: { symptom: string; cause: string; fix: string }[] = [
  {
    symptom: "Nothing is found by the sweep",
    cause: "The range is wrong, or the router's API is not on 8728.",
    fix: "Check the router's address in WinBox. If the API service is off, turn it on.",
  },
  {
    symptom: "The scan cannot log in.",
    cause:
      "The address is right, but the RouterOS credentials are not, or the account may not read the configuration.",
    fix: "Check the account can read /system/resource and write the /radius, /ppp and /ip hotspot menus.",
  },
  {
    symptom: "Subscribers sign in, and the platform never sees them.",
    cause:
      "The router is authenticating subscribers locally instead of against the RADIUS server.",
    fix: "Apply. It sets /ppp/aaa use-radius=yes, which is the setting this symptom comes from. This one fails silently — the router looks completely healthy.",
  },
  {
    symptom: "Hotspot logins are not checked.",
    cause: "The default hotspot profile is not using RADIUS.",
    fix: "Apply sets it on the profile named default. If your profile has another name, name it default or point it at the server yourself.",
  },
  {
    symptom: "A subscriber is not disconnected when they should be.",
    cause:
      "The router is not accepting change-of-authority, usually because of a firewall rule.",
    fix: "Apply opens the listener on the CoA port. Check the rule lets your RADIUS server reach the router on it.",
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
    fix: "Add the user to the api group on the router, or use a user that already is.",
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
    name: "A MikroTik router",
    detail:
      "RouterOS 7 is what we test against. RouterOS 6 works, but the hotspot portal needs 7.",
  },
  {
    name: "Optional: a RADIUS server",
    detail:
      "Only if you want central authentication. FreeRADIUS, with accounting switched on. You do not need one to start: Tenvik can write each subscriber's account straight onto the MikroTik, and the router checks logins from its own local list. Nothing has to be installed on your side.",
  },
  {
    name: "An M-Pesa paybill",
    detail:
      "A Safaricom paybill and a merchant account. You can start without it and add it later — everything except collection works without it.",
  },
];

const STEPS = [
  {
    n: "1",
    title: "Create the account",
    body: "Your organisation, administrator and chart of accounts are created. Your service catalogue starts empty so you can add the packages and prices you actually sell. You land on the network page, because without a router there is nothing else to do.",
    check: "You are signed in, and the console opens on MikroTik and RADIUS.",
  },
  {
    n: "2",
    title: "Find the router",
    body: "Give the console the range your routers are on — 192.168.88.0/24 for a freshly reset MikroTik, or 192.168.1.0/24 for example. It sweeps the range, finds the MikroTiks, and shows you the model and the version of each one. Nothing is changed and no password is needed for this step.",
    check: "Your router is on the list, with its model on the card.",
  },
  {
    n: "3",
    title: "Connect it",
    body: "Pick the router, type the RouterOS password, and press the button. Tenvik logs in and saves the router against your organisation. If you have a RADIUS server, it also points the router at it and reads the wiring back. Without one, the router keeps its accounts locally and everything still works.",
    check:
      "The router is saved and Tenvik can reach it. With a RADIUS server, four green ticks: the RADIUS client, PPPoE, hotspot, and the CoA listener.",
  },
  {
    n: "4",
    title: "Point the hotspot at your portal",
    body: "On the hotspot page, press the button against your router. The router is given your portal's address, the walled garden is opened to the payment provider, and the profile is set to remember a customer's phone so they reconnect on their own.",
    check:
      "A customer joining your wifi sees your portal, not MikroTik's login page.",
  },
  {
    n: "5",
    title: "Sell something",
    body: "Add a subscriber with their package, their site and how they are connected — fibre or wireless — and the account is on the router before the form closes. Or make a batch of voucher codes, or put a package on the portal for your customers to buy with M-Pesa.",
    check:
      "One subscriber on service, or one voucher on the shelf, and a customer can connect.",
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
    title: "Scan the router",
    body: "Enter the address and a RouterOS account. The platform opens the API on 8728, logs in, and reads what the router is, whether it is already wired, and who is connected to it right now.",
    detail:
      "Nothing is written. This is the cheapest way to find out that the address is wrong, and it happens before the router is saved.",
  },
  {
    n: "2",
    title: "Register it",
    body: "Fill in the six values. The RouterOS password and the shared secret are stored encrypted against your organisation and never shown again.",
    detail:
      "The wiring does not depend on anybody being signed in. Once the router is registered, the platform still reaches it for every apply and every check.",
  },
  {
    n: "3",
    title: "Apply",
    body: "The platform writes the four settings below into the router over the API. Each one is idempotent, so applying to a wired router changes nothing and says so.",
    detail:
      "One failing step does not stop the others. A router that refuses the hotspot profile still gets its PPPoE profile and its CoA listener, and the report says which step failed and why.",
  },
  {
    n: "4",
    title: "Verify",
    body: "The same four settings are read back without being changed, and reported one line at a time: the RADIUS client, PPPoE, hotspot, and the CoA listener.",
    detail:
      "The report is deliberately not a single verdict. An operator told that the router is not wired cannot act on it. An operator told that the hotspot profile is not wired can.",
  },
  {
    n: "5",
    title: "Test",
    body: "The platform sends a real RADIUS access request to your server with a subscriber's username and password, and tells you what came back: accepted, rejected, or no answer.",
    detail:
      "This is the only check that settles the whole chain, because it is the same request your router sends.",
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
            detail: "Three things",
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
          <SiteButton href="/sign-up">Create an account</SiteButton>
          <SiteButton href="#mikrotik" variant="secondary">
            The MikroTik procedure
          </SiteButton>
        </div>
      </PageHero>

      <Section id="needs" eyebrow="What you need" title="Three things.">
        <div className="mt-10 grid gap-6 md:grid-cols-3">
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

          The whole of the integration, in one place: the six values, the
          three ports, the four settings, and the five checks. This used to
          be its own page; it is here because it is the thing an operator
          actually has to do, and a page of its own is one more thing to
          find.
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
            Five checks, in order. Each one is idempotent, and each one reports
            what it did rather than whether it succeeded. This section is for
            the optional RADIUS path; local MikroTik accounts need none of it.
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
                <Eyebrow>The four RADIUS settings</Eyebrow>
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
        primary={{ href: "/sign-up", label: "Create an account" }}
        secondary={{ href: "/contact", label: "Ask a question" }}
      />
    </SiteShell>
  );
}
