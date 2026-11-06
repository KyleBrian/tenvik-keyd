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
    "Start with Tenvik in an afternoon: what you need, the five steps to a billing ISP, and where to get help.",
};

/**
 * The quickstart.
 *
 * WHAT THIS PAGE IS
 *
 * The five steps, in the order they happen, with the one thing that can go
 * wrong at each of them. Nothing else.
 *
 * The long reference — the endpoint list, the data model, the deployment
 * runbook — is not here. It belongs to the people running an operator
 * account, and it is handed to them when they sign in. Publishing a map of
 * the inside of the platform helps nobody decide whether to buy it.
 *
 * So this page is short on purpose. If you are evaluating Tenvik, this is
 * the page to read. If you are running one, the console has the rest.
 */

const NEEDS = [
  {
    name: "A MikroTik router",
    detail:
      "RouterOS 7 is what we test against. RouterOS 6 works, but the hotspot portal needs 7.",
  },
  {
    name: "A RADIUS server",
    detail:
      "FreeRADIUS, with accounting switched on. Authentication and accounting are separate services, and a platform that only hears one of them bills what it guesses.",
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
    body: "Your organisation, your administrator, your chart of accounts and five starter packages are created in one go. You land on the network page, because without a router there is nothing else to do.",
    check: "You are signed in, and the console opens on MikroTik and RADIUS.",
  },
  {
    n: "2",
    title: "Find the router",
    body: "Give the console the range your routers are on — 192.168.1.0/24, for example. It sweeps the range, finds the MikroTiks, and shows you the model and the version of each one. Nothing is changed and no password is needed for this step.",
    check: "Your router is on the list, with its model on the card.",
  },
  {
    n: "3",
    title: "Connect it",
    body: "Pick the router, type the RouterOS password, and press the button. Tenvik logs in, saves the router against your organisation, points it at your RADIUS server, and reads the wiring back. The report says what it changed and how long each part took.",
    check:
      "Four green ticks: the RADIUS client, PPPoE, hotspot, and the CoA listener.",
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

const TROUBLE = [
  {
    symptom: "Nothing is found by the sweep",
    cause: "The range is wrong, or the router's API is not on 8728.",
    fix: "Check the router's address in WinBox. If the API service is off, turn it on.",
  },
  {
    symptom: "The password is refused",
    cause: "The RouterOS user needs the API group, not just the read group.",
    fix: "Add the user to the api group on the router, or use a user that already is.",
  },
  {
    symptom: "PPPoE subscribers cannot connect",
    cause:
      "The router is authenticating subscribers locally, so the platform is never asked.",
    fix: "Run Apply again. It sets use-radius=yes on the PPPoE profile.",
  },
  {
    symptom: "The portal does not appear",
    cause: "The browser cannot reach the portal, or the router has no http-server set.",
    fix: "Open your portal address from a phone on the wifi. If it works there, the router needs the portal address set again.",
  },
];

export default function DocsPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Quickstart"
        title="An afternoon, start to finish."
        lead="Five steps. The first three are about your router, the last two are about selling."
        index={[
          { label: "What you need", detail: "Three things" },
          { label: "The five steps", detail: "In the order they happen" },
          { label: "When it goes wrong", detail: "Four problems and their fixes" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/sign-up">Create an account</SiteButton>
          <SiteButton href="/integrations" variant="secondary">
            The full MikroTik procedure
          </SiteButton>
        </div>
      </PageHero>

      <Section eyebrow="What you need" title="Three things.">
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {NEEDS.map((item) => (
            <div key={item.name} className="rounded-card border border-hair p-6">
              <h3 className="text-[18px] font-semibold tracking-tight text-ink">
                {item.name}
              </h3>
              <p className="mt-2.5 text-[14.5px] leading-relaxed text-ink-muted">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        eyebrow="The five steps"
        title="In the order they happen."
        className="border-t border-hair bg-paper"
      >
        <ol className="mt-12 space-y-8">
          {STEPS.map((step) => (
            <li key={step.n} className="grid gap-4 md:grid-cols-[72px_1fr]">
              <div className="font-mono text-[13px] tracking-[0.14em] text-viridian">
                {String(step.n).padStart(2, "0")}
              </div>
              <div>
                <h3 className="text-[21px] font-semibold tracking-tight text-ink">
                  {step.title}
                </h3>
                <p className="mt-2.5 max-w-[62ch] text-[16px] leading-relaxed text-ink-muted">
                  {step.body}
                </p>
                <p className="mt-3 flex gap-2.5 text-[14px] leading-relaxed text-ink-faint">
                  <span
                    aria-hidden="true"
                    className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-copper"
                  />
                  <span>
                    <span className="font-medium text-ink-muted">You know it worked when: </span>
                    {step.check}
                  </span>
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section
        eyebrow="When it goes wrong"
        title="Four problems, and what to do about them."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-10 divide-y divide-hair rounded-card border border-hair bg-paper">
          {TROUBLE.map((row) => (
            <div key={row.symptom} className="grid gap-2 p-6 md:grid-cols-3">
              <div className="text-[16px] font-medium text-ink">
                {row.symptom}
              </div>
              <div className="text-[14.5px] leading-relaxed text-ink-muted">
                {row.cause}
              </div>
              <div className="text-[14.5px] leading-relaxed text-ink-muted">
                {row.fix}
              </div>
            </div>
          ))}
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
