import type { Metadata } from "next";
import {
  Callout,
  ClosingCta,
  ColumnLines,
  Eyebrow,
  FactTable,
  FeatureCard,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";
import { MODULES } from "@/lib/site-content";

export const metadata: Metadata = {
  title: "The platform — Tenvik",
  description:
    "Billing, M-Pesa collection, subscriber access, usage limits, hotspot vouchers and KRA fiscal invoices — and what goes wrong in each of them.",
};

/**
 * THE MODULES.
 *
 * The five things an ISP has to get right, each with the failure it
 * produces when it is wrong. This is the substance of the platform page,
 * and it is the same list the chips name on the home page and the same
 * list the outline links to — one list, three places.
 *
 * The panel beside each one is not decoration. It is the mechanism, in
 * the words an engineer would use, because the failure modes are
 * specific enough to be worth being precise about.
 */
const MODULE_BODIES: Record<
  string,
  { body: string[]; panel: { label: string; body: string; note: string } }
> = {
  billing: {
    body: [
      "Every shilling that moves becomes a journal entry: what was billed, what was paid, and what is still owed. Nothing is ever edited — a mistake is corrected by posting a reversal that points back at the original, so the history of what you billed and why survives every correction an accountant makes in month three.",
      "The database refuses to commit an entry whose debits do not equal its credits. That is not a rule the code follows and might forget — it is the database declining the write.",
      "Bills are raised on a schedule, prorated to the day, and posted to the ledger. Running a billing period twice does not bill it twice: the second run finds it already posted.",
    ],
    panel: {
      label: "the constraint, in the database",
      body: `one entry  →  many lines  →  one amount each
                       ↓
          the database checks the entry
            balances, at commit time`,
      note: "Deferred, so the lines of one entry can be inserted in any order — and still checked before the transaction commits.",
    },
  },
  collection: {
    body: [
      "Money is collected through M-Pesa: a push to the customer's phone, or a transfer to your paybill. When it lands, the bill is settled and the collection is reconciled against the paybill.",
      "What makes this different from a billing system with a payment integration bolted on is the arrears side. A subscriber who is not told their access is ending will dispute the bill, so Tenvik tells them, and it actually disconnects the session.",
      "An ambiguous payment match is refused rather than guessed at. A payment that could belong to two operators is a question, not a match.",
    ],
    panel: {
      label: "why the session is terminated, not just the attributes",
      body: `remove the credentials
  →  stops the NEXT login

terminate the session
  →  stops THIS session`,
      note: "Attribute removal alone is how a 30-day trial quietly becomes an indefinite free service.",
    },
  },
  network: {
    body: [
      "Your subscribers are authenticated against the access server you already run, and every session is metered: bytes in and out, time online, and which router served them. A plan carries the settings that plan implies — change the plan, and the next session gets the new ones.",
      "Usage is rolled up per subscriber into hourly and daily totals. Running the rollup twice for the same window gives the same numbers, so a retry never double-counts.",
      "A fair-use limit is enforced on the live session, not on the next login. When a subscriber goes over, the network throttles them there and then, and restores them when the window clears.",
    ],
    panel: {
      label: "the two services, kept apart",
      body: `sign in   →  who is this
usage     →  what did they use

a limit, over a window
  on breach  →  the live session is throttled
  on clear   →  the session is restored`,
      note: "Accounting is how usage becomes a bill. If it is not arriving, no invoice is going to be right.",
    },
  },
  hotspot: {
    body: [
      "Point your hotspot at the portal and your customers get a page on your domain, in your colours, with your packages on it. They can buy with M-Pesa, or type in a code they bought at your counter, or come back with nothing but their phone number.",
      "An eTIMS device belongs to a taxpayer, not to a software vendor. The seller TIN, the device serial, the IMEI and the communication key are registered against the taxpayer's own KRA account, so two ISPs on one platform hold two devices — each registered in their own name.",
      "The customer portal lets a subscriber see their balance, their invoices and their usage without ringing the office. An account number on its own gets them nothing — they also need a one-time PIN sent by SMS.",
    ],
    panel: {
      label: "one device per tenant",
      body: `tenant A  →  seller TIN      PIE-000-000.0V
              device serial   <your own>
              IMEI            <your own>
              comm key        <your own>

tenant B  →  its own four, in its own name`,
      note: "eTIMS registers the device against the taxpayer. Two operators on one platform hold two devices, and neither can file for the other.",
    },
  },
  people: {
    body: [
      "One account each, with their own organisations, their own sessions and their own place to change their password. Sessions are verified against the database on every request rather than carrying a self-validating token, so revoking a session takes effect immediately instead of eventually.",
      "One operator's staff can only see the rows that belong to that operator, and that is enforced where the data lives rather than in the screen that shows it — so a mistake in the console cannot show one ISP another ISP's subscribers.",
      "Invoice issued, payment received, arrears notice, throttled, suspended, reconnected — all of it goes through one queue with one retry policy, so a failed SMS provider cannot silently swallow a suspension notice.",
    ],
    panel: {
      label: "the delivery record",
      body: `a notice, queued
  SMS  →  delivered
  WA   →  skipped (no opted-in number)

a connection with no operator set
  →  reads nothing at all`,
      note: "A skipped channel is logged as skipped. It is never reported as delivered.",
    },
  },
};

/**
 * THE CONTROLS.
 *
 * A control you cannot test is a claim. Every row here has something that
 * fails on purpose, in the integration gate, on every release.
 */
const CONTROLS = [
  {
    control: "Tenant isolation",
    mechanism: "Row-level security, in the database",
    proof:
      "A connection with no operator set reads nothing. A connection scoped to one operator reads only that operator's rows. The check runs on every release.",
  },
  {
    control: "Ledger integrity",
    mechanism: "A deferred constraint trigger",
    proof:
      "An unbalanced entry is attempted on every release, the database refuses it, and the refusal is asserted rather than assumed.",
  },
  {
    control: "Staff authentication",
    mechanism: "scrypt hashing, revocable sessions",
    proof:
      "A session without the right role is refused on billing pages, and the refusal is enforced on the server rather than hidden in the interface.",
  },
  {
    control: "Subscriber authentication",
    mechanism: "Single-use SMS PIN, rate limited",
    proof:
      "The full portal flow is verified on every release, then a wrong code is checked to be refused and to create no session.",
  },
  {
    control: "Money as integers",
    mechanism: "Minor units, throughout",
    proof:
      "Every response goes through one serialiser that knows how to render an integer amount, so a large value cannot be silently rounded on the way out.",
  },
  {
    control: "Secrets",
    mechanism: "Environment variables, one key",
    proof:
      "A repository-wide check confirms no credential is committed and no secret is hardcoded in the source. No API route returns a stored credential, and none is logged.",
  },
];

/**
 * THE GAPS.
 *
 * A security page that hides its gaps is a red flag, not a reassurance.
 * These are the things we have not done, and they are the more useful
 * half of the list for anybody evaluating the platform.
 */
const GAPS = [
  {
    title: "No independent penetration test",
    detail:
      "We have not had a third party attempt to break this. The controls here are tested by us, against our own threats, which is a weaker form of assurance and we would rather say so than imply otherwise.",
  },
  {
    title: "No second factor on staff accounts",
    detail:
      "Password plus session is the whole story for operator access. Given what this system can do to a subscriber's service, that is the first thing we would add.",
  },
  {
    title: "Secrets live in the environment",
    detail:
      "That is the right place for a single-server deployment and the wrong place for a platform with a vault. The credentials that belong to your operator account are stored in the database so we can collect on your behalf, and they are not encrypted at rest today.",
  },
  {
    title: "One database is one failure domain",
    detail:
      "There is no replica to fail over to. Recovery is a restore from backup, so the time to recover is the time to restore. Ask us for that number for your own deployment rather than guess at it here.",
  },
];

export default function PlatformPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="The platform"
        title="Five parts, and how each one fails when it is wrong."
        lead="What each one does, and what happens at 2am when it does not."
        index={[
          ...MODULES.map((module) => ({
            label: module.name,
            detail: module.claim,
            href: `#${module.anchor}`,
          })),
          {
            label: "The security model",
            detail: "What is enforced, and what is not",
            href: "#security",
          },
          { label: "Boundaries", detail: "What Tenvik does not do", href: "#boundaries" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/sign-up">Create an account</SiteButton>
          <SiteButton href="/docs" variant="secondary">
            Read the quickstart
          </SiteButton>
        </div>
      </PageHero>

      {/* THE PHYSICAL LAYER.

          This used to have a photograph of fibre beside it. The picture was
          doing work that two sentences do better, and a photograph of a
          cable on a dark page is decoration pretending to be evidence. */}
      <section className="relative border-b border-site-hair">
        <ColumnLines fade />
        <div className="relative mx-auto max-w-site px-gutter py-section">
          <Eyebrow>The physical layer</Eyebrow>
          <h2 className="display mt-4 max-w-[20ch] text-[28px] leading-[1.12] text-site-ink md:text-[36px]">
            Every abstraction here is a cable somebody pulled.
          </h2>
          <p className="mt-5 max-w-[62ch] text-[17px] leading-relaxed text-site-muted">
            A subscriber on a 2 Mbps package who gets the full line speed is a
            billing dispute. So the platform shapes hotspot traffic with real
            queues on the router, pushes the IP plan to the DHCP server, and
            writes the walled garden that lets a not-yet-paying customer reach
            the payment provider.
          </p>
        </div>
      </section>

      {MODULES.map((module) => {
        const content = MODULE_BODIES[module.anchor];
        if (!content) return null;

        return (
          <section
            key={module.anchor}
            id={module.anchor}
            className="relative scroll-mt-24 border-b border-site-hair"
          >
            <ColumnLines fade />
            <div className="relative mx-auto max-w-site px-gutter py-section">
              <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                <span className="font-mono text-[13px] tracking-[0.16em] text-site-faint">
                  {module.n}
                </span>
                <Eyebrow>{module.name}</Eyebrow>
              </div>

              <h2 className="display mt-4 max-w-[20ch] text-[28px] leading-[1.12] text-site-ink md:text-[36px]">
                {module.claim}
              </h2>

              {/* `minmax(0, 1fr)` rather than the default. The panel holds a
                  block of code, and a code block's intrinsic width is its
                  longest line — so without this the column grows past the
                  screen and the whole page scrolls sideways. */}
              <div className="mt-12 grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
                <div className="min-w-0 space-y-5">
                  {content.body.map((paragraph) => (
                    <p
                      key={paragraph.slice(0, 40)}
                      className="text-[17px] leading-relaxed text-site-muted"
                    >
                      {paragraph}
                    </p>
                  ))}
                </div>

                <div className="min-w-0 lg:pt-2">
                  <div className="overflow-hidden rounded-[14px] border border-site-hair bg-site-raised">
                    <div className="flex items-center justify-between border-b border-site-hair px-5 py-3">
                      <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-site-faint">
                        {content.panel.label}
                      </span>
                    </div>
                    <pre className="min-w-0 overflow-x-auto px-5 py-5 font-mono text-[12.5px] leading-relaxed text-site-ink">
                      {content.panel.body}
                    </pre>
                  </div>
                  <p className="mt-3 px-1 text-[13px] leading-relaxed text-site-faint">
                    {content.panel.note}
                  </p>
                </div>
              </div>
            </div>
          </section>
        );
      })}

      {/* -------------------------------------------------------------------
          THE SECURITY MODEL.

          The controls, and then the gaps. Both matter; the second one
          matters more to somebody deciding whether to trust this with
          their subscriber list.
          ------------------------------------------------------------------- */}
      <section
        id="security"
        className="relative scroll-mt-24 border-b border-site-hair bg-site-panel/30"
      >
        <ColumnLines fade />
        <div className="relative mx-auto max-w-site px-gutter py-section">
          <Eyebrow>The security model</Eyebrow>
          <h2 className="display mt-4 max-w-[18ch] text-[28px] leading-[1.12] text-site-ink md:text-[36px]">
            What is enforced, and where it is not.
          </h2>
          <p className="mt-5 max-w-[52ch] text-[16.5px] leading-relaxed text-site-muted">
            A control you cannot test is a claim. Every row below has something
            that fails on purpose, in the integration gate, on every release.
          </p>

          <div className="mt-12 space-y-4">
            {CONTROLS.map((control) => (
              <div key={control.control} className="site-panel p-6">
                <div className="flex flex-col gap-1 md:flex-row md:items-baseline md:gap-4">
                  <h3 className="text-[18px] font-semibold tracking-tight text-site-ink">
                    {control.control}
                  </h3>
                  <span className="font-mono text-[12px] text-site-accent">
                    {control.mechanism}
                  </span>
                </div>
                <p className="mt-3 border-l border-site-rule pl-4 text-[14px] leading-relaxed text-site-faint">
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-site-faint">
                    How it is verified
                  </span>
                  <br />
                  {control.proof}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-14">
            <Eyebrow>Gaps</Eyebrow>
            <h3 className="display mt-4 max-w-[20ch] text-[24px] leading-[1.14] text-site-ink md:text-[28px]">
              What we have not done.
            </h3>
            <p className="mt-4 max-w-[52ch] text-[16px] leading-relaxed text-site-muted">
              Written plainly, because a buyer who discovers these later will
              not forgive the omission.
            </p>

            <div className="mt-8 grid gap-4 md:grid-cols-2">
              {GAPS.map((gap) => (
                <div
                  key={gap.title}
                  className="rounded-[14px] border border-site-copper/30 bg-site-copper/[0.07] p-6"
                >
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-site-copper"
                    />
                    <div>
                      <h4 className="text-[16px] font-semibold tracking-tight text-site-ink">
                        {gap.title}
                      </h4>
                      <p className="mt-2 text-[14.5px] leading-relaxed text-site-muted">
                        {gap.detail}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-12">
            <Eyebrow>Data handling</Eyebrow>
            <div className="mt-6">
              <FactTable
                headers={["Data", "Stored as", "Why"]}
                rows={[
                  [
                    "Amounts",
                    "Integer, minor units",
                    "Never a float. The ledger stores 1655000, not 16550.00.",
                  ],
                  [
                    "Subscriber names, addresses, phone numbers",
                    "Plaintext columns",
                    "Searchable by the operator, which is the point. A database backup is therefore a secret store and has to be treated as one.",
                  ],
                  [
                    "Passwords",
                    "scrypt hash, per-user salt",
                    "Never stored, never logged, never recoverable — only replaced.",
                  ],
                  [
                    "Portal PINs",
                    "A one-way hash plus an attempt counter",
                    "The raw code exists only in the SMS sent to the subscriber, it works once, and every attempt is counted.",
                  ],
                  [
                    "Deployment credentials",
                    "Environment variables only",
                    "Never written to the database, never returned by an API route, never logged.",
                  ],
                  [
                    "Your paybill credential",
                    "Stored with your operator account",
                    "We need it to collect on your behalf. It is not encrypted at rest today.",
                  ],
                ]}
              />
            </div>
          </div>

          <div className="mt-10">
            <Callout title="How to read the gaps">
              None of these are reasons the platform is unsafe to run. They are
              reasons to know what you are buying. What matters is that the list
              is short, it is real, and it is the same list we would give you on
              a call before you signed anything.
            </Callout>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------------
          THE BOUNDARIES.

          What Tenvik is not. A product page that only says yes is a sales
          page.
          ------------------------------------------------------------------- */}
      <Section
        id="boundaries"
        eyebrow="Boundaries"
        title="What Tenvik does not do."
        className="border-b border-site-hair"
      >
        <div className="mt-12 grid gap-6 md:grid-cols-3">
          <FeatureCard eyebrow="Not included" title="KRA eTIMS certification.">
            The client packs and generates. The certification is an external
            process with a real cost and a lead time measured in weeks. We
            cannot buy it for you and we will not pretend it is included.
          </FeatureCard>
          <FeatureCard eyebrow="Not included" title="Payment processing licences.">
            Tenvik collects through M-Pesa. It does not lend money, hold funds,
            or issue the merchant account. That is your relationship with
            Safaricom, and it stays yours.
          </FeatureCard>
          <FeatureCard eyebrow="Not included" title="The network itself.">
            Routers, radios, fibre and the management of them are outside the
            scope. Tenvik talks to your access server and to your subscriber
            sessions; it does not become your network manager.
          </FeatureCard>
        </div>

        <div className="mt-10">
          <Callout title="A note on how this gets deployed">
            One database and one application. The access server you already run
            stays exactly where it is, and nothing else has to be operated to
            keep billing working. If that sounds small, it is deliberate: the
            number of things that can be down at 3am should be as close to one
            as you can make it.
          </Callout>
        </div>
      </Section>

      <ClosingCta
        title="Want to see it against your own numbers?"
        body="Send us a month of invoices as a spreadsheet, or a dump of your subscriber table. We will show you what Tenvik would make of it — including the parts that would need changing on your side."
        primary={{ href: "/contact", label: "Talk to us" }}
        secondary={{ href: "/pricing", label: "See pricing" }}
      />
    </SiteShell>
  );
}
