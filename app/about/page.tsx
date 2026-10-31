import type { Metadata } from "next";
import Image from "next/image";
import {
  Callout,
  ClosingCta,
  FeatureCard,
  PageHero,
  Section,
  SiteButton,
  SiteShell,
} from "@/components/site";

export const metadata: Metadata = {
  title: "About — Tenvik",
  description:
    "Tenvik is built in Nairobi by a small engineering team. The ledger was designed append-only on day one, every release is tested against a live database, and the unfinished parts are named.",
};

export default function AboutPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="About"
        title="Built in Nairobi. Shipping now."
        lead="Tenvik exists because the billing layer is where connectivity businesses actually fail — not the radio, not the fibre, but the part where somebody owes money and nobody can say exactly who or why. This page is about how the software was built and what is still unfinished."
        index={[
          { label: "Why", detail: "The billing layer is the business" },
          { label: "How it is built", detail: "The discipline is in the release" },
          { label: "The work", detail: "Show the work, not the story" },
          { label: "Reach us", detail: "A human, not a form queue" },
        ]}
      />

      {/* The desk the work happens at. */}
      <div className="border-b border-hair bg-paper">
        <div className="mx-auto max-w-site px-6 py-12 md:py-16">
          <div className="overflow-hidden rounded-card border border-hair">
            <Image
              src="/images/about-desk.jpg"
              alt="A tidy network operations desk in daylight: coiled orange fibre cable, rack-mounted router equipment, a closed laptop, a notebook and a pencil."
              width={2000}
              height={1211}
              className="h-auto w-full object-cover"
              priority={false}
              sizes="(max-width: 1200px) 100vw, 1200px"
            />
          </div>
        </div>
      </div>

      <Section
        eyebrow="Why"
        title="The billing layer is the business."
        lead="An ISP can have an excellent network and still lose money, because money is a data problem before it is a finance problem. Who owes what. Which invoice was paid. Which subscriber was disconnected, and when. Whether last month's numbers reconcile with the bank."
      >
        <div className="mt-12 grid gap-8 md:grid-cols-3">
          <FeatureCard eyebrow="Principle one" title="The ledger is the product.">
            Everything else in Tenvik is downstream of it. If the money does
            not balance, the invoice is wrong, the collection is wrong and the
            subscriber’s balance is a fiction. So the ledger was designed
            append-only on day one — because retrofitting that onto a system
            that edits entries in place is a migration project measured in
            months.
          </FeatureCard>
          <FeatureCard eyebrow="Principle two" title="Refuse rather than guess.">
            An ambiguous payment match is refused, not resolved. An
            unconfirmed QR format ships labelled unconfirmed. A query with no
            tenant returns no rows. In every case the system stops and says
            so, because a wrong number that looks right is more expensive
            than an error that looks like one.
          </FeatureCard>
          <FeatureCard eyebrow="Principle three" title="One datastore.">
            The database is the only stateful component. There is no cache to
            warm, no broker to operate and no second datastore to reconcile
            with the first. The number of things that can be down at 3am
            should be as close to one as you can make it.
          </FeatureCard>
        </div>
      </Section>

      <Section
        eyebrow="How it is built"
        title="The discipline is in the release, not the roadmap."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12 grid gap-12 lg:grid-cols-[1fr_1fr] lg:gap-16">
          <div className="space-y-5">
            <p className="text-[17px] leading-relaxed text-ink-muted">
              Every release runs the whole verification suite against a real
              PostgreSQL instance — not a mock, not an in-memory substitute.
              It migrates a clean database from scratch, bills a period,
              checks the ledger balances, and then tries to break the
              isolation and the portal as hard as the happy path.
            </p>
            <p className="text-[17px] leading-relaxed text-ink-muted">
              That discipline is why the claims on this site are specific. The
              numbers are counts from the repository. The mechanisms are
              quoted from the code. The gaps are the ones we found by looking
              for them, and they are on the security page in full.
            </p>
            <p className="text-[17px] leading-relaxed text-ink-muted">
              It is a small team, working directly with the operators who run
              it. There is no account management layer between you and the
              people writing the queries.
            </p>
          </div>

          <div>
            <div className="overflow-hidden rounded-card border border-hair bg-bone shadow-card">
              <div className="flex items-center justify-between border-b border-hair px-5 py-3">
                <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                  every release
                </span>
                <span className="font-mono text-[11px] text-viridian">
                  against a real database
                </span>
              </div>
              <div className="space-y-4 px-6 py-6">
                {[
                  "A clean database, migrated from nothing, seeded and checked.",
                  "A billing run that produces invoices, and a ledger that balances to the shilling.",
                  "The same run twice, to prove a period cannot be billed twice.",
                  "An attempt to read another operator's rows, refused by the database itself.",
                  "A portal session with the wrong code, refused and counted.",
                ].map((line) => (
                  <p
                    key={line}
                    className="flex gap-3 text-[14.5px] leading-relaxed text-ink-muted"
                  >
                    <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-viridian" />
                    {line}
                  </p>
                ))}
              </div>
            </div>
            <p className="mt-3 px-1 text-[13px] leading-relaxed text-ink-faint">
              The suite runs on every release and against the database you
              actually use. You are meant to run it yourself.
            </p>
          </div>
        </div>
      </Section>

      <Section eyebrow="The work" title="Show the work, not the story.">
        <div className="mt-12 grid gap-6 md:grid-cols-3">
          {[
            {
              title: "The documentation",
              body: "Quickstart, the integrations, how access works, and where to get help. The detailed reference comes with your operator account.",
              href: "/docs" as const,
              cta: "Read the docs",
            },
            {
              title: "The architecture",
              body: "The billing loop, the request path, and where tenant isolation is enforced in the stack.",
              href: "/platform" as const,
              cta: "See the platform",
            },
            {
              title: "The security model",
              body: "Each control with its mechanism, and an honest account of what is not protected yet.",
              href: "/security" as const,
              cta: "Read the security model",
            },
          ].map((item) => (
            <div key={item.title} className="panel flex flex-col p-7">
              <h3 className="text-[18px] font-semibold tracking-tight text-ink">
                {item.title}
              </h3>
              <p className="mt-2.5 flex-1 text-[15px] leading-relaxed text-ink-muted">
                {item.body}
              </p>
              <SiteButton
                href={item.href}
                variant="ghost"
                className="mt-5 -ml-1 self-start px-1"
              >
                {item.cta} →
              </SiteButton>
            </div>
          ))}
        </div>
      </Section>

      <Section
        eyebrow="Reach us"
        title="A human, not a form queue."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-10 grid gap-10 lg:grid-cols-2 lg:gap-16">
          <div className="space-y-5">
            <p className="text-[17px] leading-relaxed text-ink-muted">
              The contact form goes straight to the people building the
              software. It is the fastest way to reach us.
            </p>
            <p className="text-[17px] leading-relaxed text-ink-muted">
              If you have a specific technical question — a RADIUS
              configuration, a payment confirmation that is not landing, a number
              that does not add up — put it in the message field. A concrete
              question gets a concrete answer, and usually the same day.
            </p>
            <p className="text-[17px] leading-relaxed text-ink-muted">
              On the Scale plan there is a named engineer, and on the others
              there is a small team that answers for itself.
            </p>
          </div>

          <div>
            <Callout title="What we will ask you for">
              Your subscriber count, the plans you sell, how you collect
              money today, and what is not working. That is enough for us to
              tell you whether Tenvik helps — and to tell you plainly if it
              does not.
            </Callout>
            <div className="mt-6">
              <SiteButton href="/contact">Open the contact form</SiteButton>
            </div>
          </div>
        </div>
      </Section>

      <ClosingCta
        title="Bring us the messy part."
        body="The disputed invoice. The paybill that reconciles by hand. The subscriber who says they paid. Start there and we will work outwards."
        primary={{ href: "/contact", label: "Talk to us" }}
        secondary={{ href: "/pricing", label: "See the pricing" }}
      />
    </SiteShell>
  );
}
