import type { Metadata } from "next";
import Image from "next/image";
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
    "Billing, M-Pesa collection, subscriber access, usage limits, subscriber messaging and KRA fiscal invoices — and what goes wrong in each of them.",
};

const PILLARS = [
  {
    n: "01",
    name: "The ledger",
    claim: "Money that balances, or does not exist.",
    body: [
      "Every shilling that moves becomes a journal entry: what was billed, what was paid, and what is still owed.",
      "Nothing is ever edited. A mistake is corrected by posting a reversal that points back at the original, so the history of what you billed and why survives every correction an accountant makes in month three.",
      "The database refuses to commit an entry whose debits do not equal its credits. That is not a rule the code follows and might forget — it is the database declining the write.",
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
      "Bills are raised on a schedule, prorated to the day, and posted to the ledger. Running a billing period twice does not bill it twice — the second run finds it already posted.",
      "Money is collected through M-Pesa: a push to the customer's phone, or a transfer to your paybill. When it lands, the bill is settled and the collection is reconciled against the paybill.",
      "What makes this different from a billing system with a payment integration bolted on is the arrears side. A subscriber who is not told their access is ending will dispute the bill, so Tenvik tells them, and it actually disconnects the session.",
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
    claim: "Access that switches on and off with the bill.",
    body: [
      "Your subscribers are authenticated against the access server you already run, and every session is metered: bytes in and out, time online, and which router served them.",
      "A plan carries the settings that plan implies. Change the plan, and the next session gets the new ones.",
      "Signing in and recording usage are two separate jobs, and they have to be pointed at separately. Getting that wrong is the usual reason usage stops arriving, and the bill quietly stops adding up.",
    ],
    panel: {
      label: "the two services, kept apart",
      body: `sign in   →  who is this
usage     →  what did they use`,
      note: "Accounting is how usage becomes a bill. If it is not arriving, no invoice is going to be right.",
    },
  },
  {
    n: "04",
    name: "Usage and fair use",
    claim: "Usage that rolls up, and a limit that is actually enforced.",
    body: [
      "Usage is rolled up per subscriber into hourly and daily totals. Running the rollup twice for the same window gives the same numbers, so a retry never double-counts.",
      "A fair-use limit is enforced on the live session, not on the next login. When a subscriber goes over, the network throttles them there and then, and restores them when the window clears.",
    ],
    panel: {
      label: "a fair-use rule",
      body: `a limit, over a window
  on breach  →  the live session is throttled
  on clear   →  the session is restored`,
      note: "The limit is enforced on the live session, not only on the next login.",
    },
  },
  {
    n: "05",
    name: "Notifications",
    claim: "One queue, one template set, many channels.",
    body: [
      "Invoice issued, payment received, arrears notice, throttled, suspended, reconnected — all of it goes through one queue with one retry policy, so a failed SMS provider cannot silently swallow a suspension notice.",
      "SMS, WhatsApp and a console for your own staff, behind one queue and one retry policy — so a failed SMS provider cannot silently swallow a suspension notice. Templates are versioned, so the text a subscriber received in March is still recoverable in December.",
      "Nothing is sent that you have not approved, and a failed delivery is a record, not a silence.",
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
    claim: "Your own registered KRA device, a receipt the tax authority accepts, and a bill the subscriber can see.",
    body: [
      "An eTIMS device belongs to a taxpayer, not to a software vendor. The seller TIN, the device serial, the IMEI and the communication key are registered against the taxpayer's own KRA account. Two ISPs on one platform therefore hold two devices, not one shared one, and each of them is registered in their own name. Tenvik stores one per tenant, and a tenant that has not been certified cannot submit a fiscal invoice at all.",
      "OSCU and VSCU are not interchangeable. Under OSCU the KRA server has to be reachable for every invoice: if it is down, the invoice cannot be submitted and the month does not close. VSCU allows a window, up to twenty-four hours, where invoices are buffered and transmitted when the link comes back. Which one you need is decided by how long you are willing to be unable to bill, and not by which software you happened to buy.",
      "Fiscal invoice requests are packed to the published KRA specification and tested against it.",
      "The buyer-facing QR format is a separate thing, and it is not confirmed against a KRA source. It ships labelled unconfirmed, it is withheld from fiscal invoices until somebody confirms it against a KRA source, and we would rather show you the gap than ship a confident guess into a tax document.",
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
];

export default function PlatformPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="The platform"
        title="Six subsystems, and how each one fails when it is wrong."
        lead="Six things an ISP has to get right, and what happens when each one goes wrong. For each one: what it does for you, and the failure you would actually see at 2am."
              index={[
          { label: "The ledger", detail: "Money that balances, or does not exist" },
          { label: "Invoicing and collection", detail: "The bill, the notice and the money" },
          { label: "Provisioning", detail: "Access that follows the bill" },
          { label: "Usage and fair use", detail: "Rollups, and a limit that is enforced" },
          { label: "Notifications", detail: "One queue, many channels" },
          { label: "Fiscal invoice and portal", detail: "Your KRA device, and what the subscriber sees" },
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

      {/* A photograph, once. The pages of this site are mostly diagrams
          and prose, because that is what the subject is. One piece of
          photography at the top is enough to say "this is about real
          equipment, not an abstraction" without turning the page into a
          stock-photo montage. */}
      <div className="border-b border-hair bg-bone">
        <div className="mx-auto max-w-site px-gutter py-section">
          <div className="grid items-center gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
            <div>
              <Eyebrow>The physical layer</Eyebrow>
              <h2 className="display mt-4 max-w-[18ch] text-[28px] leading-tight text-ink md:text-[34px]">
                Every abstraction here is a cable somebody pulled.
              </h2>
              <p className="mt-5 max-w-[46ch] text-[16px] leading-relaxed text-ink-muted">
                A subscriber on a 2 Mbps package who gets the full line
                speed is a billing dispute. So the platform shapes hotspot
                traffic with real queues on the router, pushes the IP plan
                to the DHCP server, and writes the walled garden that lets
                a not-yet-paying customer reach the payment provider.
              </p>
            </div>
            <div className="overflow-hidden rounded-card border border-hair">
              <Image
                src="/images/platform-fibre.jpg"
                alt="A bundle of fibre optic strands, some glowing green and some copper, photographed in close-up."
                width={1600}
                height={1065}
                className="h-full w-full object-cover"
                priority={false}
                sizes="(max-width: 1024px) 100vw, 55vw"
              />
            </div>
          </div>
        </div>
      </div>

      {PILLARS.map((pillar, index) => (
        <Section
          key={pillar.n}
          eyebrow={`${pillar.n} — ${pillar.name}`}
          title={pillar.claim}
          className={index % 2 === 1 ? "border-t border-hair bg-paper" : ""}
        >
          {/* `minmax(0, 1fr)` rather than the default. The panel holds a
              block of code, and a code block's intrinsic width is its
              longest line — so without this the column grows past the
              screen and the whole page scrolls sideways. With it, the
              panel stays inside the page and the code scrolls inside the
              panel. */}
          <div className="mt-12 grid grid-cols-[minmax(0,1fr)] gap-12 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16">
            <div className="min-w-0 space-y-5">
              {pillar.body.map((paragraph) => (
                <p
                  key={paragraph.slice(0, 40)}
                  className="text-[17px] leading-relaxed text-ink-muted"
                >
                  {paragraph}
                </p>
              ))}
            </div>

            <div className="min-w-0 lg:pt-2">
              <div className="overflow-hidden rounded-card border border-hair bg-paper shadow-card">
                <div className="flex items-center justify-between border-b border-hair px-5 py-3">
                  <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                    {pillar.panel.label}
                  </span>
                </div>
                <pre className="min-w-0 overflow-x-auto px-5 py-5 font-mono text-[12.5px] leading-relaxed text-ink">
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
            Tenvik collects through M-Pesa. It does not lend money,
            hold funds, or issue the merchant account. That is your
            relationship with Safaricom, and it stays yours.
          </FeatureCard>
          <FeatureCard eyebrow="Not included" title="The network itself.">
            Routers, radios, fibre and the management of them are outside the
            scope. Tenvik talks to your access server and to your subscriber
            sessions; it does not become your network manager.
          </FeatureCard>
        </div>

        <div className="mt-10">
          <Callout title="A note on how this gets deployed">
            One database and one application. The access server you already
            run stays exactly where it is, and nothing else has to be
            operated to keep billing working. If that sounds small, it is
            deliberate: the number of things that can be down at 3am should
            be as close to one as you can make it.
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
