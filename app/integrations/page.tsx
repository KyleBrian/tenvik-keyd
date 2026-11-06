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

export const metadata: Metadata = {
  title: "Connect your MikroTik — Tenvik",
  description:
    "Find your MikroTik on the network, connect it in one press, point your hotspot at your own portal, and check every setting the platform writes.",
};

/**
 * The integration procedure.
 *
 * WHAT THIS PAGE IS
 *
 * The old version of this page described what Tenvik integrates with, in
 * the language of a brochure, and told an operator nothing they could act
 * on. It was a list of assurances dressed as documentation, and it ended by
 * asking people to get in touch — as if connecting a router were something
 * the vendor did for you.
 *
 * It is not. The platform carries the integration out; the operator supplies
 * the values and runs the steps. So this page is the procedure, and the
 * console is where it happens.
 *
 * WHAT IT DOES NOT SAY
 *
 * Nothing about how the platform stores things, what its tables are called,
 * or which endpoints it exposes. That is not useful to an operator wiring a
 * router, and a page like this should not be a map of the inside.
 */

/** The values the procedure needs. */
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
    from: "Your router's own admin access.",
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

/** What has to be reachable, and from where. */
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

/** The settings Tenvik writes, and the exact RouterOS paths. */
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

/** The things that go wrong, and what to do about each. */
const FAILURES: { symptom: string; cause: string; fix: string }[] = [
  {
    symptom: "The scan cannot log in.",
    cause: "The address is right, but the RouterOS credentials are not, or the account may not read the configuration.",
    fix: "Check the account can read /system/resource and write the /radius, /ppp and /ip hotspot menus.",
  },
  {
    symptom: "Subscribers sign in, and the platform never sees them.",
    cause: "The router is authenticating subscribers locally instead of against the RADIUS server.",
    fix: "Apply. It sets /ppp/aaa use-radius=yes, which is the setting this symptom comes from. This one fails silently — the router looks completely healthy.",
  },
  {
    symptom: "Hotspot logins are not checked.",
    cause: "The default hotspot profile is not using RADIUS.",
    fix: "Apply sets it on the profile named default. If your profile has another name, name it default or point it at the server yourself.",
  },
  {
    symptom: "A subscriber is not disconnected when they should be.",
    cause: "The router is not accepting change-of-authority, usually because of a firewall rule.",
    fix: "Apply opens the listener on the CoA port. Check the rule lets your RADIUS server reach the router on it.",
  },
  {
    symptom: "The access request is rejected, or times out.",
    cause: "The shared secret on the two sides differs, or the RADIUS server is not answering on the port.",
    fix: "A router that answers the port and rejects the request is the usual answer here, and it is a secret mismatch. Check both sides against the value you registered.",
  },
  {
    symptom: "Sign-in works, and usage never arrives.",
    cause: "Authentication and accounting are separate services, and only one of them is being pointed at the platform.",
    fix: "Point the accounting side at the platform as well. Sign-in keeps working while accounting is broken, so nothing looks wrong until the bill is wrong.",
  },
];

/** The procedure. The console runs these in exactly this order. */
const STEPS: { n: string; title: string; body: string; detail: string }[] = [
  {
    n: "1",
    title: "Scan the router",
    body: "Enter the address and a RouterOS account. The platform opens the API on 8728, logs in, and reads what the router is, whether it is already wired, and who is connected to it right now.",
    detail: "Nothing is written. This is the cheapest way to find out that the address is wrong, and it happens before the router is saved.",
  },
  {
    n: "2",
    title: "Register it",
    body: "Fill in the six values. The RouterOS password and the shared secret are stored encrypted against your organisation and never shown again.",
    detail: "The wiring does not depend on anybody being signed in. Once the router is registered, the platform still reaches it for every apply and every check.",
  },
  {
    n: "3",
    title: "Apply",
    body: "The platform writes the four settings below into the router over the API. Each one is idempotent, so applying to a wired router changes nothing and says so.",
    detail: "One failing step does not stop the others. A router that refuses the hotspot profile still gets its PPPoE profile and its CoA listener, and the report says which step failed and why.",
  },
  {
    n: "4",
    title: "Verify",
    body: "The same four settings are read back without being changed, and reported one line at a time: the RADIUS client, PPPoE, hotspot, and the CoA listener.",
    detail: "The report is deliberately not a single verdict. An operator told that the router is not wired cannot act on it. An operator told that the hotspot profile is not wired can.",
  },
  {
    n: "5",
    title: "Test",
    body: "The platform sends a real RADIUS access request to your server with a subscriber's username and password, and tells you what came back: accepted, rejected, or no answer.",
    detail: "This is the only check that settles the whole chain, because it is the same request your router sends. A router that answers the port and rejects the request is a secret mismatch, and nothing else will tell you that.",
  },
];

export default function IntegrationsPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Integrations"
        title="Connect your MikroTik."
        lead="Find the router, connect it in one press, and check every setting the platform writes. You run the steps yourself, in the console, against your own router."
        index={[
          { label: "Find it", detail: "Let the console find the router on your network" },
          { label: "What you need", detail: "The six values the procedure takes" },
          { label: "The ports", detail: "What has to be reachable, and from where" },
          { label: "The procedure", detail: "Scan, register, apply, verify, test" },
          { label: "The hotspot", detail: "Pointing it at your own portal" },
          { label: "When it does not work", detail: "Six failures and what each one means" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/sign-up">Create an operator account</SiteButton>
          <SiteButton href="/docs" variant="secondary">
            The rest of the setup
          </SiteButton>
        </div>
      </PageHero>

      <Section
        eyebrow="Step zero"
        title="Do not type the address. Let it find the router."
        lead="If you know the address, type it. If you do not — a router in a cupboard, a technician on site, a handover from somebody else — the console will look for it."
      >
        <div className="mt-12 grid gap-6 md:grid-cols-[1fr_1fr]">
          <div className="panel p-7">
            <h3 className="text-[19px] font-semibold tracking-tight text-ink">
              The sweep
            </h3>
            <p className="mt-3 text-[15.5px] leading-relaxed text-ink-muted">
              Give the console the range your routers are on — 192.168.1.0/24,
              for example. It opens a connection to every address in the range,
              asks anything that answers whether it speaks RouterOS, and
              reports back.
            </p>
            <p className="mt-3 text-[15.5px] leading-relaxed text-ink-muted">
              No password is needed for this, nothing is written, and the
              address of the router is never typed by hand.
            </p>
          </div>
          <div className="panel p-7">
            <h3 className="text-[19px] font-semibold tracking-tight text-ink">
              What it finds
            </h3>
            <ul className="mt-4 space-y-3 text-[15.5px] leading-relaxed text-ink-muted">
              {[
                "The address, the model and the RouterOS version, so you can tell one router from another before you type a password into it.",
                "The ports that answered, so a router with its API on a different port is still found.",
                "How long it took, because a sweep that takes a minute and a half is a problem worth knowing about.",
              ].map((item) => (
                <li key={item} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-viridian"
                  />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="mt-8">
          <Callout title="Where it will not look">
            The sweep only runs on private addresses — 10.0.0.0/8,
            172.16.0.0/12 and 192.168.0.0/16 — and never on the link-local
            range. A range outside those is refused, because a sweep of
            somebody else&apos;s network is not ours to run.
          </Callout>
        </div>
      </Section>

      <Section
        eyebrow="Before you start"
        title="The six values this takes."
        lead="Everything below is built out of these. If you cannot fill in one of them, the step that needs it will tell you so rather than fail quietly."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12">
          <FactTable
            headers={["Value", "What it is", "Where it comes from"]}
            rows={INPUTS.map((item) => [item.input, item.what, item.from])}
          />
        </div>
      </Section>

      <Section
        eyebrow="Network"
        title="What has to be reachable."
        lead="Three paths, in the direction they are used. An operator who has run a router for years will usually have the first and the third and not the second."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12">
          <FactTable
            headers={["From", "To", "Port", "What for"]}
            rows={PORTS.map((item) => [
              item.from,
              item.to,
              <span key={item.port} className="font-mono text-[12.5px]">
                {item.port}
              </span>,
              item.why,
            ])}
          />
        </div>
      </Section>

      <Section
        eyebrow="The procedure"
        title="Five steps, in order."
        lead="The console walks an operator through exactly this sequence. The console page for the router is the same five steps in the same order, with the buttons attached."
      >
        <div className="mt-12 space-y-10">
          {STEPS.map((step) => (
            <div
              key={step.n}
              className="grid gap-4 border-t border-hair pt-8 md:grid-cols-[10rem_1fr] md:gap-10"
            >
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.15em] text-ink-faint">
                  Step {step.n}
                </p>
                <h3 className="mt-2 text-[22px] leading-tight tracking-tight text-ink">
                  {step.title}
                </h3>
              </div>
              <div>
                <p className="text-[17px] leading-relaxed text-ink-muted">
                  {step.body}
                </p>
                <p className="mt-3 text-[15px] leading-relaxed text-ink-faint">
                  {step.detail}
                </p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-12">
          <Callout title="Step 3, written out">
            These are the RouterOS commands the platform runs against your
            router. If you would rather run them yourself in a terminal, this
            is the whole list — and the order they are applied in.
          </Callout>
        </div>

        <div className="mt-6 space-y-6">
          {SETTINGS.map((setting) => (
            <div key={setting.path} className="panel p-6">
              <p className="overflow-x-auto font-mono text-[12.5px] leading-relaxed text-ink">
                {setting.path}
              </p>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                {setting.why}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        eyebrow="The hotspot"
        title="Point the hotspot at your own portal."
        lead="MikroTik serves its own login page by default. Three settings change that, and the console writes all three in one press."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12 space-y-6">
          {[
            {
              path: "/ip hotspot set [find] http-server=<your portal address>",
              why: "The customer's phone is sent to your portal instead of MikroTik's login page. MikroTik appends /login to whatever you put here, so the portal answers at that path.",
            },
            {
              path: "/ip hotspot walled-garden add dst-host=<your portal host>",
              why: "Lets a customer who has not paid yet reach the page that takes their payment. Without it, the portal is a deadlock: they cannot pay because they are not online, and they are not online because they have not paid.",
            },
            {
              path: "/ip hotspot profile set [find name=default] login-by=mac-cookie,cookie,http-chap add-mac-cookie=yes mac-cookie-timeout=72h http-cookie-lifetime=72h",
              why: "This is the one that decides whether a customer has to find their code again. The router remembers the phone against its MAC address and logs the customer back in by itself when they come back.",
            },
          ].map((setting) => (
            <div key={setting.path} className="panel p-6">
              <p className="overflow-x-auto font-mono text-[12.5px] leading-relaxed text-ink">
                {setting.path}
              </p>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                {setting.why}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        eyebrow="Troubleshooting"
        title="When it does not work."
        lead="Every one of these has been found in a real deployment. The symptom is what you see; the cause is what is actually wrong."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12">
          <FactTable
            headers={["Symptom", "Cause", "What to do"]}
            rows={FAILURES.map((item) => [item.symptom, item.cause, item.fix])}
          />
        </div>
      </Section>

      <Section
        eyebrow="Afterwards"
        title="What the platform does next."
        lead="Connecting a router is the last step of the setup, not the whole of it."
      >
        <div className="mt-10 max-w-3xl space-y-4 text-[17px] leading-relaxed text-ink-muted">
          <p>
            When a subscription starts, its password is written into your
            RADIUS server with the plan&apos;s speed limits attached. When it
            ends, or is suspended, they are removed — so a suspended
            subscriber stops authenticating, rather than merely being marked
            as such.
          </p>
          <p>
            The router keeps talking to your RADIUS server, not to Tenvik.
            That keeps working whether or not the platform is up.
          </p>
          <p>
            Disconnection is immediate. Change of authority reaches the router
            over the CoA port, so ending a subscription takes effect while
            the subscriber is online rather than at their next login.
          </p>
        </div>
      </Section>

      <ClosingCta
        title="Do it yourself, in the console."
        body="Create an operator account and the console opens on the router step, with the same five steps and the same buttons. Nothing is billed for a connection that has not worked."
        primary={{ href: "/sign-up", label: "Create an operator account" }}
        secondary={{ href: "/docs", label: "The rest of the setup" }}
      />
    </SiteShell>
  );
}
