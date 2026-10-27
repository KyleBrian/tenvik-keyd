import type { Metadata } from "next";
import {
  Callout,
  ClosingCta,
  Eyebrow,
  FeatureCard,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";

export const metadata: Metadata = {
  title: "Platform — Tenvik",
  description:
    "Six subsystems: an append-only double-entry ledger, recurring invoicing with M-Pesa Daraja collection, FreeRADIUS provisioning, usage rollups with fair-use enforcement, SMS and WhatsApp notification, and a KRA eTIMS client.",
};

const PILLARS = [
  {
    n: "01",
    name: "The ledger",
    claim: "Money that balances, or does not exist.",
    body: [
      "Every amount that moves through Tenvik becomes a journal entry: a header with a posting date and a status, and lines carrying an account, a debit or a credit, and the money itself as an integer count of minor units.",
      "Nothing is ever edited. A mistake is corrected by posting a reversal that references the original entry, so the history of what you billed and why survives every after-the-fact correction an accountant makes in month three.",
      "The balance check is not a function you call. It is a deferred constraint trigger on the journal lines table, so PostgreSQL itself refuses to commit an entry whose debits do not equal its credits.",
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
  {
    n: "02",
    name: "Invoicing and collection",
    claim: "The bill, the notice, and the money, in one workflow.",
    body: [
      "Invoices are generated from active subscriptions on a schedule, prorated to the day, and posted to the ledger as a single balanced entry. Re-running a billing period will not bill it twice: the period is keyed, and the second run finds it already posted.",
      "Payment is collected through the M-Pesa Daraja STK push and the C2B callback. When the money arrives, the invoice is settled and the collection is reconciled against the paybill.",
      "What makes this different from a billing system with a payment integration bolted on is the arrears side. A subscriber who is not told their access is ending will dispute the bill, so Tenvik tells them, and it actually disconnects the session — because removing the RADIUS attributes only stops the next login.",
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
  {
    n: "03",
    name: "Provisioning",
    claim: "FreeRADIUS over UDP, and the attributes that matter.",
    body: [
      "Tenvik authenticates subscribers against FreeRADIUS and receives accounting for every session: bytes in and out, session time, and the NAS that served it.",
      "Provisioning is declarative. A plan carries the RADIUS attributes that plan implies — the session timeout, the Framed-IP pool, the idle timeout — and changing the plan changes what the next session receives.",
      "The RADIUS client talks UDP to FreeRADIUS's authentication port and the accounting port separately, because they are separate services on the server and conflating them is the classic reason a deployment silently stops recording usage.",
    ],
    panel: {
      label: "the two services, kept apart",
      body: `AUTH   udp/1812   →  who is this
ACCT   udp/1813   →  what did they use`,
      note: "Accounting is how usage becomes a bill. If it is not arriving, no invoice is going to be right.",
    },
  },
  {
    n: "04",
    name: "Usage and fair use",
    claim: "Usage that rolls up, and a limit that is actually enforced.",
    body: [
      "Accounting records are rolled up per subscriber into hourly and daily buckets. The rollup is idempotent: running it twice for the same window produces the same totals, because the buckets are keyed by subscriber and window rather than appended to.",
      "Fair-use policy is expressed as a limit over a window. When a subscriber exceeds it, the enforcement is a provisioning change — the session gets the attributes that throttle it — so the policy stops being a number on a report and becomes something the network does.",
    ],
    panel: {
      label: "a fair-use rule",
      body: `a limit, over a window
  on breach  →  the live session is throttled
  on clear   →  the session is restored`,
      note: "The limit is enforced at the RADIUS layer, on the live session, not only on the next login.",
    },
  },
  {
    n: "05",
    name: "Notifications",
    claim: "One queue, one template set, many channels.",
    body: [
      "Invoice issued, payment received, arrears notice, throttled, suspended, reconnected — all of it goes through one queue with one retry policy, so a failed SMS provider cannot silently swallow a suspension notice.",
      "Channels are providers behind an interface: Africa's Talking for SMS, the WhatsApp Business API for WhatsApp, and a console provider for the operator's own staff. Templates are versioned, so the text a subscriber receives in March is still recoverable in December.",
      "Nothing is sent that the operator has not approved. The queue is inspectable, and a failed delivery is a record, not a silence.",
    ],
    panel: {
      label: "the delivery record",
      body: `a notice, queued
  SMS  →  delivered
  WA   →  skipped (no opted-in number)`,
      note: "A skipped channel is logged as skipped. It is never reported as delivered.",
    },
  },
  {
    n: "06",
    name: "Fiscal invoice and customer portal",
    claim: "A receipt the tax authority accepts, and a bill the subscriber can see.",
    body: [
      "The eTIMS client packs fiscal invoice requests in OSCU format and generates the ZBAR QR payload the buyer scans. The request packing is validated against the published OSCU specification and tested.",
      "The buyer-facing QR format is a separate thing, and it is not confirmed against a KRA source. It ships labelled unconfirmed, it is gated behind an explicit environment flag, and it is withheld from fiscal invoices until somebody confirms it against a KRA source. We would rather show you the gap than ship a confident guess into a tax document.",
      "The customer portal lets a subscriber see their balance, their invoices and their usage without ringing the office. It identifies them by account number and phone, and then requires a one-time PIN sent by SMS before a single row of their data is returned.",
    ],
    panel: {
      label: "the portal's gate",
      body: `account number + phone  → identifies you
SMS PIN                  → authorises you
wrong PIN                → refused, counted
                          → rate limited`,
      note: "An account number is not a secret. It is half of the identification, not all of it.",
    },
  },
];

export default function PlatformPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="The platform"
        title="Six subsystems, and how each one fails when it is wrong."
        lead="Most product pages describe what a thing does. This one describes the mechanism, because that is what an operator has to operate. Each pillar below also states the failure mode — the thing that breaks at 2am, and what the system does about it."
              index={[
          { label: "The ledger", detail: "Money that balances, or does not exist" },
          { label: "Invoicing and collection", detail: "The bill, the notice and the money" },
          { label: "Provisioning", detail: "FreeRADIUS over UDP" },
          { label: "Usage and fair use", detail: "Rollups, and a limit that is enforced" },
          { label: "Notifications", detail: "One queue, many channels" },
          { label: "Fiscal invoice and portal", detail: "eTIMS, and what the subscriber sees" },
          { label: "Boundaries", detail: "What Tenvik does not do" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/contact">Talk to us</SiteButton>
          <SiteButton href="/docs" variant="secondary">
            Read the docs
          </SiteButton>
        </div>
      </PageHero>

      {PILLARS.map((pillar, index) => (
        <Section
          key={pillar.n}
          eyebrow={`${pillar.n} — ${pillar.name}`}
          title={pillar.claim}
          className={index % 2 === 1 ? "border-t border-hair bg-paper" : ""}
        >
          <div className="mt-12 grid gap-12 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
            <div className="space-y-5">
              {pillar.body.map((paragraph) => (
                <p
                  key={paragraph.slice(0, 40)}
                  className="text-[17px] leading-relaxed text-ink-muted"
                >
                  {paragraph}
                </p>
              ))}
            </div>

            <div className="lg:pt-2">
              <div className="overflow-hidden rounded-card border border-hair bg-paper shadow-card">
                <div className="flex items-center justify-between border-b border-hair px-5 py-3">
                  <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                    {pillar.panel.label}
                  </span>
                </div>
                <pre className="overflow-x-auto px-5 py-5 font-mono text-[12.5px] leading-relaxed text-ink">
                  {pillar.panel.body}
                </pre>
              </div>
              <p className="mt-3 px-1 text-[13px] leading-relaxed text-ink-faint">
                {pillar.panel.note}
              </p>
            </div>
          </div>
        </Section>
      ))}

      <Section
        eyebrow="Boundaries"
        title="What Tenvik does not do."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12 grid gap-8 md:grid-cols-3">
          <FeatureCard eyebrow="Not included" title="KRA eTIMS certification.">
            The client packs and generates. The certification is an external
            process with a real cost and a lead time measured in weeks. We
            cannot buy it for you and we will not pretend it is included.
          </FeatureCard>
          <FeatureCard eyebrow="Not included" title="Payment processing licences.">
            Tenvik integrates with M-Pesa Daraja. It does not lend money,
            hold funds, or issue the merchant account. That is your
            relationship with Safaricom, and it stays yours.
          </FeatureCard>
          <FeatureCard eyebrow="Not included" title="The network itself.">
            Routers, radios, fibre and the management of them are outside the
            scope. Tenvik talks to your FreeRADIUS server and to your
            subscriber sessions; it does not become your NMS.
          </FeatureCard>
        </div>

        <div className="mt-10">
          <Callout title="A note on how this gets deployed">
            One PostgreSQL database, one application process, one scheduled
            worker that ticks the job queue, and a FreeRADIUS server that is
            probably already running. There is no message broker to operate
            and no cache to warm. If that sounds small, it is deliberate: the
            number of things that can be down at 3am should be as close to one
            as you can make it.
          </Callout>
        </div>
      </Section>

      <ClosingCta
        title="Want to see it against your own numbers?"
        body="Send us a month of invoices as a spreadsheet, or a dump of your subscriber table. We will show you what Tenvik would make of it — including the parts that would need changing on your side."
        primary={{ href: "/contact", label: "Talk to us" }}
        secondary={{ href: "/integrations", label: "Check the integrations" }}
      />
    </SiteShell>
  );
}
