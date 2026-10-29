import type { Metadata } from "next";
import {
  Callout,
  ClosingCta,
  Eyebrow,
  FactTable,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";

export const metadata: Metadata = {
  title: "Integrations — Tenvik",
  description:
    "How Tenvik connects to M-Pesa, FreeRADIUS, MikroTik RouterOS, Africa's Talking, the WhatsApp Business API, KRA eTIMS and your own database — including what has to be true, and what breaks when it is not.",
};

interface Integration {
  name: string;
  speaks: string;
  protocol: string;
  mustBeTrue: string[];
  failsWhen: string;
}

const INTEGRATIONS: Integration[] = [
  {
    name: "M-Pesa",
    speaks:
      "Safaricom's payment service. You ask for a payment on the handset, and it tells us when the money lands.",
    protocol:
      "HTTPS, JSON, with a credential. The confirmation comes back to us over HTTPS.",
    mustBeTrue: [
      "A paybill registered to your merchant account, with its shortcode known to Tenvik.",
      "A publicly reachable callback URL that Safaricom can reach, terminated with TLS.",
      "Account references that are unique inside your operator — which is not the same as unique globally.",
    ],
    failsWhen:
      "A callback arrives for an account number that exists in two operators. Tenvik matches the payment to one operator and refuses it outright if the match is ambiguous. It never guesses which operator gets the money.",
  },
  {
    name: "FreeRADIUS",
    speaks: "Your authentication and accounting server. The one that already knows how to talk to your routers.",
    protocol:
      "Two separate services on your server: one that signs subscribers in, and one that records what they used. They stay separate, and they have to be pointed at separately.",
    mustBeTrue: [
      "The shared secret identical on both sides, and the server reading subscriber details from Tenvik instead of from a second copy of them.",
      "A NAS entry for every router or concentrator that will authenticate subscribers.",
      "Recording switched on. Signing subscribers in without recording what they used produces a platform that bills correctly and nobody can explain why.",
    ],
    failsWhen:
      "The recording service is unreachable. Signing in keeps working, so nothing looks broken, and usage silently never arrives. Any bill raised without it is a bill raised on an estimate, and it will be wrong in the direction that costs the operator money.",
  },
  {
    name: "MikroTik RouterOS",
    speaks: "Your routers, through the RADIUS client they already have.",
    protocol: "RADIUS, with the router making the call.",
    mustBeTrue: [
      "A RADIUS client configured on the router with the same shared secret.",
      "The router registered as a NAS, and its address matching what the router reports.",
      "Firewall rules letting your routers reach the access server.",
    ],
    failsWhen:
      "The NAS address recorded does not match what the router reports, and accounting is attributed to the wrong device. Subscriber sessions still authenticate. The usage figures look plausible and are wrong, which is the worst kind of wrong.",
  },
  {
    name: "Africa's Talking",
    speaks: "Your SMS provider.",
    protocol: "HTTPS, JSON, API key. Optionally an approved sender ID or shortcode.",
    mustBeTrue: [
      "An API key with sending rights.",
      "A sender ID or shortcode your provider has actually approved, if you want branded messages.",
      "A number you can receive replies on, if replies matter.",
    ],
    failsWhen:
      "A delivery fails. It is written to the delivery record as a failure with the provider's reason, and the notification queue retries on its own schedule. A suspended subscriber whose SMS never sent is a record you can see, not a silence you discover in the arrears report.",
  },
  {
    name: "WhatsApp Business API",
    speaks: "Meta's Cloud API, for subscribers who prefer WhatsApp to SMS.",
    protocol: "HTTPS to Meta's graph API, with template messages for anything outside a reply window.",
    mustBeTrue: [
      "A WhatsApp Business Account, a phone number on it, and a permanent access token.",
      "Message templates approved by Meta, for anything sent outside the 24-hour customer service window.",
      "A subscriber who has actually opted in to be messaged on that number.",
    ],
    failsWhen:
      "A template has not been approved, or a subscriber has not opted in. The message is recorded as skipped, with the reason. It is never reported as delivered.",
  },
  {
    name: "KRA eTIMS",
    speaks: "The Kenya Revenue Authority's invoice system.",
    protocol: "HTTPS, JSON, signed with the taxpayer PIN, to the endpoint your registration is given.",
    mustBeTrue: [
      "An active taxpayer registration and its PIN.",
      "The endpoint for your environment, which differs between the production and test systems.",
      "The fiscal invoice number range issued to you.",
    ],
    failsWhen:
      "The endpoint is unreachable or the PIN is wrong. The request is queued and retried, and the fiscal invoice is never marked as submitted until the authority acknowledges it. A failed submission is a visible failure, not a missing record.",
  },
  {
    name: "PostgreSQL",
    speaks: "Your database, directly. For reporting, reconciliation and anything else that wants SQL rather than HTTP.",
    protocol:
      "TCP with TLS. Every query is scoped to one operator, including the ones your reporting tool sends.",
    mustBeTrue: [
      "A role created for reporting, granted read access. Do not hand out the owner role.",
      "Your reporting role bound to your operator, so it can only ever see your own rows.",
      "TLS configured and verified.",
    ],
    failsWhen:
      "Give a reporting tool its own role with read access, and keep the owner role to yourself. A connection with the owner's rights can see every operator's rows, and one query that forgets the operator filter will not stop it.",
  },
  {
    name: "Your own systems",
    speaks: "Anything with an HTTP client. The platform's own API, over the same session mechanism the console uses.",
    protocol: "HTTPS, JSON. A session cookie, verified against the database on every request.",
    mustBeTrue: [
      "A staff account with the role that carries the capability you need.",
      "TLS in front of the application.",
      "For anything long-running, a scheduler to run the background work — it is a small HTTP client, not a daemon you have to babysit.",
    ],
    failsWhen:
      "A session is revoked. Because sessions are verified against the database on every request rather than carrying their own long-lived token, revocation is immediate rather than eventual.",
  },
];

export default function IntegrationsPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Integrations"
        title="Connect what you already run."
        lead="Operators read this page looking for the reason it will not work for them. So here it is: for each integration, what it talks to, what has to be true, and what happens when it is misconfigured. If something you need is missing, say so — that list is the roadmap."
              index={[
          { label: "M-Pesa", detail: "Payment requests, and the confirmation when money lands" },
          { label: "FreeRADIUS", detail: "Authentication and accounting, kept apart" },
          { label: "MikroTik RouterOS", detail: "The router's own RADIUS client" },
          { label: "Africa's Talking", detail: "SMS, and the delivery record" },
          { label: "WhatsApp Business API", detail: "Templates, and the ones you must get approved" },
          { label: "KRA eTIMS", detail: "Fiscal invoice submission" },
          { label: "PostgreSQL", detail: "Direct access, still tenant-scoped" },
          { label: "Your own systems", detail: "The HTTP API and the worker" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/contact">Talk to us</SiteButton>
          <SiteButton href="/security" variant="secondary">
            Read the security model
          </SiteButton>
        </div>
      </PageHero>

      <Section
        eyebrow="The rule"
        title="Tenvik holds the line; your infrastructure holds the rest."
        lead="Tenvik is the system of record for money and for subscriber state. It talks to your payment provider, your RADIUS server and your messaging provider. It does not try to become your router, your NMS, or your merchant account — and every integration below is written so that failing loudly is easier than failing quietly."
      >
        <div className="mt-12 grid gap-8 md:grid-cols-3">
          {[
            {
              title: "Nothing hidden",
              body: "Every integration records what it sent, what came back, and why it failed. There is no state where a message went out and nobody knows.",
            },
            {
              title: "Refuse rather than guess",
              body: "An ambiguous payment, an unconfirmed QR format, an unverified key — Tenvik stops and says so instead of picking the most likely option.",
            },
            {
              title: "Retries are bounded",
              body: "The notification and submission queues retry on a schedule and then stop, leaving a dead-letter record. An infinite retry loop is a way of hiding a failure.",
            },
          ].map((item) => (
            <div key={item.title} className="panel p-7">
              <h3 className="text-[18px] font-semibold tracking-tight text-ink">
                {item.title}
              </h3>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                {item.body}
              </p>
            </div>
          ))}
        </div>
      </Section>

      {INTEGRATIONS.map((integration, index) => (
        <Section
          key={integration.name}
          eyebrow={`Integration ${String(index + 1).padStart(2, "0")}`}
          title={integration.name}
          className={
            index % 2 === 1 ? "border-t border-hair bg-paper" : "border-t border-hair"
          }
        >
          <div className="mt-10 grid gap-10 lg:grid-cols-[0.95fr_1.05fr] lg:gap-14">
            <div>
              <p className="text-[17px] leading-relaxed text-ink-muted">
                {integration.speaks}
              </p>

              <div className="mt-7">
                <Eyebrow>Protocol</Eyebrow>
                <p className="mt-2.5 font-mono text-[13px] leading-relaxed text-ink">
                  {integration.protocol}
                </p>
              </div>

              <div className="mt-8">
                <Eyebrow>What has to be true</Eyebrow>
                <ul className="mt-3 space-y-3">
                  {integration.mustBeTrue.map((condition) => (
                    <li
                      key={condition}
                      className="flex gap-3 text-[15px] leading-relaxed text-ink-muted"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-viridian"
                      />
                      <span>{condition}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="lg:pt-1">
              <Callout title="What fails when it is misconfigured">
                {integration.failsWhen}
              </Callout>
            </div>
          </div>
        </Section>
      ))}

      <Section
        eyebrow="At a glance"
        title="The whole surface, in one table."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12">
          <FactTable
            headers={["System", "Direction", "Protocol"]}
            rows={INTEGRATIONS.map((integration) => [
              integration.name,
              integration.speaks.split(".")[0]!,
              <span key={integration.name} className="font-mono text-[12.5px]">
                {integration.protocol.split(".")[0]}
              </span>,
            ])}
          />
        </div>

        <div className="mt-10">
          <Callout title="Something missing?">
            Say so. The integrations list is the shortest honest description of
            what Tenvik can talk to today, and it grows from operators running
            it rather than from a product roadmap written before anyone
            installed it.
          </Callout>
        </div>
      </Section>

      <ClosingCta
        title="Tell us what you already run."
        body="Most operators arrive with a RADIUS server, a paybill, a messaging provider and a router that has been in the rack for years. Send us the list and we will tell you exactly which parts of it Tenvik takes over."
        primary={{ href: "/contact", label: "Talk to us" }}
        secondary={{ href: "/platform", label: "See the platform" }}
      />
    </SiteShell>
  );
}
