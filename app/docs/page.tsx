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
  title: "Documentation — Tenvik",
  description:
    "How to start with Tenvik: what you need, what you have to connect, how access works, and where to get help.",
};

/**
 * The public documentation.
 *
 * WHAT THIS PAGE IS NOT
 *
 * An earlier version of this page generated its content out of the
 * repository at build time: the API surface from the route registry, the
 * data model from the Prisma schema, and the configuration from the example
 * environment file. That was convenient and it was a mistake, because
 *
 *   - a list of environment variable names is a list of which secrets exist,
 *   - the data model is the map of what to go after,
 *   - an access-classified endpoint list is a map of what to call.
 *
 * All three were published to every visitor, and none of them helps
 * somebody decide whether to buy the product.
 *
 * So the generators are gone. Nothing on this page is read out of the
 * repository, which means nothing on this page can leak the next time
 * somebody adds a line to a configuration file.
 *
 * What stays is the part that is genuinely for the reader: what you need,
 * what you connect, how access works, and who to talk to. The detailed
 * reference — the endpoint list, the data model, the deployment runbook —
 * belongs to the people running an operator account, and it is handed to
 * them when they sign in. Not published here.
 */

/** The integrations an operator has to bring or arrange. */
const INTEGRATIONS = [
  {
    name: "M-Pesa",
    needs: "A Safaricom paybill and a merchant account.",
    detail: "For collecting. Tenvik sends the payment request and takes the confirmation back.",
  },
  {
    name: "FreeRADIUS",
    needs: "A RADIUS server, with accounting switched on.",
    detail:
      "For authenticating subscribers and for knowing what they used. Authentication and accounting are separate services, and a platform that only hears one of them bills what it guesses.",
  },
  {
    name: "MikroTik RouterOS",
    needs: "A router with a RADIUS client and a shared secret.",
    detail:
      "For disconnecting a subscriber the moment their access should end, rather than at the next login.",
  },
  {
    name: "A messaging provider",
    needs: "An SMS provider, and a WhatsApp number if you want one.",
    detail:
      "For the notices that stop a bill being disputed, and for the PIN a subscriber uses in the customer portal.",
  },
  {
    name: "KRA eTIMS",
    needs: "A registered taxpayer and a device.",
    detail:
      "For fiscal invoices. The buyer-facing QR format is not yet confirmed against a KRA source, so it ships withheld from fiscal invoices rather than shipped wrong.",
  },
  {
    name: "A database",
    needs: "PostgreSQL, version 15 or newer.",
    detail:
      "Tenvik is the only thing that writes to it. There is no cache to warm and no second copy of your data to reconcile.",
  },
];

export default function DocsPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Documentation"
        title="Start here."
        lead="Tenvik is the billing platform for internet service providers who intend to be paid. This page is what you need in order to decide whether it fits, and what to have ready before you start."
        index={[
          { label: "Before you start", detail: "What has to be true" },
          { label: "What you connect", detail: "The six things around it" },
          { label: "How access works", detail: "Staff and subscriber" },
          { label: "Getting going", detail: "The first hour" },
          { label: "Questions", detail: "A human answers" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/contact">Talk to us</SiteButton>
          <SiteButton href="/integrations" variant="secondary">
            The integrations
          </SiteButton>
        </div>
      </PageHero>

      {/* -------------------------------------------------------------- */}
      <Section
        eyebrow="Before you start"
        title="What has to be true first."
        lead="Tenvik assumes the money side and the network side already exist. It does not replace either, and it does not want to."
      >
        <div className="mt-10 grid gap-10 lg:grid-cols-2 lg:gap-14">
          <div>
            <Eyebrow>You need</Eyebrow>
            <ul className="mt-3 space-y-2.5 text-[15px] leading-relaxed text-ink-muted">
              <li>PostgreSQL 15 or newer</li>
              <li>Node.js 20 or newer, if you are running it yourself</li>
              <li>An access server, if subscribers authenticate through one</li>
              <li>A Safaricom merchant account and paybill, if you collect through M-Pesa</li>
              <li>An SMS provider, if the customer portal is for real subscribers</li>
            </ul>
          </div>
          <div>
            <Eyebrow>You do not need</Eyebrow>
            <ul className="mt-3 space-y-2.5 text-[15px] leading-relaxed text-ink-muted">
              <li>A message broker</li>
              <li>A cache to warm</li>
              <li>A second datastore to reconcile</li>
              <li>A data centre team</li>
            </ul>
            <div className="mt-8">
              <Callout title="One database, one process">
                The database is the only stateful component. That is a
                deliberate trade: fewer moving parts to lose sleep over, and
                one place where the money is.
              </Callout>
            </div>
          </div>
        </div>
      </Section>

      {/* -------------------------------------------------------------- */}
      <Section
        eyebrow="What you connect"
        title="Six things around it."
        lead="Tenvik is the system of record for money and for subscriber state. It talks to what you already run. Every integration below is written so that failing loudly is easier than failing quietly."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-10">
          <FactTable
            headers={["Integration", "What it needs from you", "What it does"]}
            rows={INTEGRATIONS.map((item) => [
              <span key="n" className="font-medium text-ink">
                {item.name}
              </span>,
              item.needs,
              item.detail,
            ])}
          />
        </div>
        <div className="mt-10">
          <SiteButton href="/integrations" variant="secondary">
            What breaks, and what to do about it
          </SiteButton>
        </div>
      </Section>

      {/* -------------------------------------------------------------- */}
      <Section
        eyebrow="How access works"
        title="Two kinds of person, two different doors."
        lead="The operator console and the customer portal are separate. A subscriber's session cannot open an operator screen, and an operator's session cannot open a subscriber's account."
      >
        <div className="mt-10 grid gap-10 lg:grid-cols-2 lg:gap-14">
          <div className="panel p-7">
            <Eyebrow>The operator</Eyebrow>
            <h3 className="mt-3 text-[19px] font-semibold tracking-tight text-ink">
              An email, a password, and a session that can be ended.
            </h3>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
              Staff sign in with their work email and a password. The session
              is held on the server, so when somebody leaves, their access
              ends at the moment you revoke it rather than whenever a token
              happens to expire. Every query is scoped to one operator, so a
              forgotten filter returns nothing instead of another operator’s
              customers.
            </p>
          </div>
          <div className="panel p-7">
            <Eyebrow>The subscriber</Eyebrow>
            <h3 className="mt-3 text-[19px] font-semibold tracking-tight text-ink">
              An account number, a phone, and a one-time code.
            </h3>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
              A subscriber in the customer portal gives their account number
              and the phone number on the account, and proves it with a code
              sent by SMS. The code is short-lived, works once, and every
              attempt is counted. Nobody can look at another subscriber’s
              bill by guessing a number.
            </p>
          </div>
        </div>
      </Section>

      {/* -------------------------------------------------------------- */}
      <Section
        eyebrow="Getting going"
        title="The first hour."
        lead="Creating an operator account takes a minute and needs no card. The rest is setup, and it is done with you rather than for you."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_1fr] lg:gap-14">
          <div className="space-y-5">
            <ol className="space-y-4 text-[15px] leading-relaxed text-ink-muted">
              <li>
                <span className="font-medium text-ink">
                  Create the operator account.
                </span>{" "}
                You get a working console with a chart of accounts and a
                handful of starter plans, so the first invoice has somewhere
                to post.
              </li>
              <li>
                <span className="font-medium text-ink">Connect the RADIUS.</span>{" "}
                Point your routers at the platform, and check that accounting
                is switched on as well as authentication. That single check
                is the difference between usage you can bill and usage you
                are guessing at.
              </li>
              <li>
                <span className="font-medium text-ink">
                  Add the paybill.
                </span>{" "}
                M-Pesa credentials, and the account reference the confirmation
                will match on. Get that mapping right and collections
                reconcile without anybody touching a spreadsheet.
              </li>
              <li>
                <span className="font-medium text-ink">Move one subscriber.</span>{" "}
                One. End to end, on the real network, before the other
                hundred.
              </li>
            </ol>
          </div>
          <div className="space-y-5">
            <div>
              <Eyebrow>What you get with the account</Eyebrow>
              <ul className="mt-3 space-y-2.5 text-[15px] leading-relaxed text-ink-muted">
                <li>The operator console, with your own data in it</li>
                <li>Subscriber, plan and invoice management</li>
                <li>The customer portal, branded to your operator</li>
                <li>Usage, arrears and revenue figures</li>
                <li>
                  The detailed reference and the operator runbook, in your
                  account
                </li>
              </ul>
            </div>
            <Callout title="The reference is not on this page on purpose">
              The full endpoint list, the data model and the deployment
              runbook are handed to operators who have signed in. Publishing
              them to everybody tells a stranger exactly what to try.
            </Callout>
          </div>
        </div>
      </Section>

      <ClosingCta
        title="Something is missing from this page."
        body="Tell us which part and we will answer it. If you would rather read than talk, the platform page explains what the software does, and the security page explains what it protects."
        primary={{ href: "/contact", label: "Talk to us" }}
        secondary={{ href: "/security", label: "The security model" }}
      />
    </SiteShell>
  );
}
