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
  title: "Security — Tenvik",
  description:
    "Tenant isolation enforced by the database itself, an append-only ledger the database refuses to unbalance, revocable staff sessions and rate-limited subscriber PINs — plus the gaps, named.",
};

const CONTROLS = [
  {
    control: "Tenant isolation",
    mechanism: "Row-level security, in the database",
    why: "The application sets the operator on every transaction. The database refuses to return a row that does not belong to it, whether the query was written correctly or not.",
    proof: "A connection with no operator set reads nothing. A connection scoped to one operator reads only that operator's rows. The check runs on every release.",
  },
  {
    control: "Ledger integrity",
    mechanism: "A deferred constraint trigger, in the database",
    why: "An unbalanced journal entry is rejected by PostgreSQL at commit. No application bug, no migration and no direct database client can write one.",
    proof: "An unbalanced entry is attempted on every release, the database refuses it, and the refusal is asserted rather than assumed.",
  },
  {
    control: "Staff authentication",
    mechanism: "scrypt password hashing, sessions held on the server",
    why: "Sessions are verified against the database on every request rather than carrying a self-validating token, so revoking a session takes effect immediately instead of eventually.",
    proof: "A session without the right role is refused on billing pages, and the refusal is enforced on the server rather than hidden in the interface.",
  },
  {
    control: "Subscriber authentication",
    mechanism: "Single-use SMS PIN, one-way hash, rate limited",
    why: "An account number identifies half of a subscriber. The PIN authorises the other half, expires, is consumed on use, and every attempt is counted.",
    proof: "The full portal flow is verified on every release, then a wrong code is checked to be refused and to create no session.",
  },
  {
    control: "Money as integers",
    mechanism: "Integers, in minor units, throughout",
    why: "No float ever holds money. Division by one hundred happens once, at render, and the rendered value is checked against the integer it came from.",
    proof: "Every response goes through one serialiser that knows how to render an integer amount, so a large value cannot be silently rounded on the way out.",
  },
  {
    control: "Secrets",
    mechanism: "Environment variables, one application key",
    why: "The deployment's own credentials — the encryption key, the SMS provider key, the mail key — are read from the environment and never written to the database. Your paybill credential is stored with your operator account, because we cannot collect on your behalf without it.",
    proof: "A repository-wide check confirms no credential is committed and no secret is hardcoded in the source. No API route returns a stored credential, and none is logged.",
  },
  {
    control: "Query safety",
    mechanism: "Parameterised access through the ORM",
    why: "Subscriber-facing data is read through tenant-scoped helpers. Raw SQL exists only in migrations, where it is static and reviewable.",
    proof: "A payment that could match more than one operator is refused rather than guessed at.",
  },
];

const GAPS = [
  {
    title: "No independent penetration test",
    detail:
      "We have not had a third party attempt to break this. The controls below are tested by us, against our own threats, which is a weaker form of assurance and we would rather say so than imply otherwise.",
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
    title: "Monitoring is for the operator, not the public",
    detail:
      "Health figures, queue counters and deployment diagnostics are only visible to somebody who has signed in. A public monitoring endpoint tells a stranger when the billing job is stuck, so there is not one.",
  },
  {
    title: "One database is one failure domain",
    detail:
      "There is no replica to fail over to. Recovery is a restore from backup, so the time to recover is the time to restore. Ask us for that number for your own deployment rather than guess at it here.",
  },
];

export default function SecurityPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Security"
        title="What is actually enforced, and where it is not."
        lead="A security page that hides its gaps is a red flag, not a reassurance. So this page lists the controls with their mechanisms, and then lists the things we have not done. If you are evaluating Tenvik, the second list is the more useful one."
              index={[
          { label: "Tenant isolation", detail: "row-level security, in the database" },
          { label: "Ledger integrity", detail: "A deferred constraint trigger" },
          { label: "Staff authentication", detail: "scrypt, and revocable sessions" },
          { label: "Subscriber authentication", detail: "Single-use, rate-limited PINs" },
          { label: "Money as integers", detail: "Never a float" },
          { label: "Secrets", detail: "Environment variables, one encryption key" },
          { label: "Query safety", detail: "Parameterised access" },
          { label: "Gaps", detail: "What we have not done" },
        ]}
      >
        <div className="flex flex-wrap gap-3">
          <SiteButton href="/contact">Talk to us</SiteButton>
          <SiteButton href="/docs" variant="secondary">
            Read the docs
          </SiteButton>
        </div>
      </PageHero>

      <Section
        eyebrow="Controls"
        title="Each control, and the mechanism behind it."
        lead="A control you cannot test is a claim. Every row below has something that fails on purpose, in the integration gate, on every release."
      >
        <div className="mt-12 space-y-5">
          {CONTROLS.map((item) => (
            <div key={item.control} className="panel p-7">
              <div className="flex flex-col gap-1 md:flex-row md:items-baseline md:gap-4">
                <h3 className="text-[19px] font-semibold tracking-tight text-ink">
                  {item.control}
                </h3>
                <span className="font-mono text-[12px] text-viridian">
                  {item.mechanism}
                </span>
              </div>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                {item.why}
              </p>
              <p className="mt-4 border-l-2 border-hair pl-4 text-[14px] leading-relaxed text-ink-faint">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-ink-faint">
                  How it is verified
                </span>
                <br />
                {item.proof}
              </p>
            </div>
          ))}
        </div>
      </Section>

      <Section
        eyebrow="Data handling"
        title="What is stored, and what is stored in the clear."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-12">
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
                "Searchable by the operator, which is the point. The database holds them in the clear, so a database backup is a secret store and has to be treated as one.",
              ],
              [
                "Passwords",
                "scrypt hash, per-user salt",
                "Never stored, never logged, never recoverable — only replaced.",
              ],
              [
                "Portal PINs",
                "A one-way hash plus an attempt counter",
                "The raw code exists only in the SMS sent to the subscriber, it works once, and every attempt at it is counted.",
              ],
              [
                "Deployment credentials — the encryption key, the SMS provider key, the mail key",
                "Environment variables only",
                "Never written to the database, never returned by an API route, never logged.",
              ],
              [
                "Your paybill credential",
                "Stored with your operator account",
                "We need it to collect on your behalf. It is not encrypted at rest today, so a database backup has to be treated as a secret.",
              ],
              [
                "Session tokens",
                "A one-way hash, server-side",
                "The database holds the hash, not the token. A stolen database does not yield usable sessions.",
              ],
            ]}
          />
        </div>
      </Section>

      <Section
        eyebrow="Gaps"
        title="What we have not done."
        lead="Written plainly, because a buyer who discovers these later will not forgive the omission."
      >
        <div className="mt-12 grid gap-5 md:grid-cols-2">
          {GAPS.map((gap) => (
            <div
              key={gap.title}
              className="rounded-card border border-copper/30 bg-copper-wash p-6"
            >
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-copper"
                />
                <div>
                  <h3 className="text-[16px] font-semibold tracking-tight text-ink">
                    {gap.title}
                  </h3>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-ink-muted">
                    {gap.detail}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-10">
          <Callout title="How to read this list">
            None of these are reasons the product is unsafe to run. They are
            reasons to know what you are buying. What matters is that the list
            is short, it is real, and it is the same list we would give you on
            a call before you signed anything.
          </Callout>
        </div>
      </Section>

      <Section
        eyebrow="Reports"
        title="Ask us for the parts that are not on this page."
        className="border-t border-hair bg-paper"
      >
        <div className="mt-10 grid gap-8 md:grid-cols-3">
          {[
            {
              title: "The runbook",
              body: "How to deploy it, what each health check means, and what to do about the failures that actually happen. Written for an operator, not a developer.",
            },
            {
              title: "The verification suite",
              body: "The checks that prove isolation, balance and collection against a live database. We run it on every release, and you can run it against your own instance.",
            },
            {
              title: "A security review",
              body: "The questions a security review asks, answered in writing — the data model, the threat model, and the controls behind each claim on this page.",
            },
          ].map((item) => (
            <div key={item.title} className="panel p-7">
              <h3 className="text-[17px] font-semibold tracking-tight text-ink">
                {item.title}
              </h3>
              <p className="mt-2.5 text-[15px] leading-relaxed text-ink-muted">
                {item.body}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-10 flex flex-wrap gap-3">
          <SiteButton href="/docs">Read the docs</SiteButton>
          <SiteButton href="/contact" variant="secondary">
            Ask us directly
          </SiteButton>
        </div>
      </Section>

      <ClosingCta
        title="Evaluate it on the gaps, not the claims."
        body="Read the schema, run the gate, break something. If you find something we have not listed on this page, that is the most useful thing you can tell us."
        primary={{ href: "/contact", label: "Talk to us" }}
        secondary={{ href: "/platform", label: "See the platform" }}
      />
    </SiteShell>
  );
}
