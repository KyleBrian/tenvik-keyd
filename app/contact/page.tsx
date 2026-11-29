import type { Metadata } from "next";
import { ContactForm } from "@/components/contact-form";
import {
  Callout,
  ClosingCta,
  Eyebrow,
  PageHero,
  Section,
  SiteShell,
} from "@/components/site";

export const metadata: Metadata = {
  title: "Contact — Tenvik",
  description:
    "Send us the messy part of your billing: the disputed invoice, the paybill you reconcile by hand, the subscriber who says they paid. The form writes to our database.",
};

export default function ContactPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Contact"
        title="Tell us what is not working."
        lead="Bring the specific thing. The invoice a subscriber is disputing, the paybill you reconcile by hand, the roster you have to check twice. A concrete question gets a concrete answer, and it is usually a short one."
      />

      <Section eyebrow="The form" title="Six fields, and a message that matters.">
        <div className="mt-10 grid gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-14">
          <ContactForm />

          <div className="space-y-5 lg:pt-2">
            <div>
              <Eyebrow>What happens next</Eyebrow>
              <ol className="mt-4 space-y-4">
                {[
                  "Your enquiry is written to our database as a record, not forwarded to a shared inbox.",
                  "One of the engineers reads it — the same people who write the queries.",
                  "You get an answer that addresses what you described, or an honest note that we are not the right fit.",
                ].map((step, index) => (
                  <li key={step} className="flex gap-4">
                    <span className="mt-0.5 font-mono text-[11px] text-site-accent">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="text-[15px] leading-relaxed text-site-muted">
                      {step}
                    </span>
                  </li>
                ))}
              </ol>
            </div>

            <Callout title="We will also tell you if you do not need us">
              Some operators should keep what they have. If your subscriber
              count is small, or your billing is genuinely fine, we will say
              so rather than take the work.
            </Callout>

            <div>
              <Eyebrow>Or reach a human directly</Eyebrow>
              <p className="mt-3 text-[15px] leading-relaxed text-site-muted">
                Email{" "}
                <a
                  href="mailto:care@bknglabs.dev"
                  className="font-mono text-[13px] text-site-ink hover:underline"
                >
                  care@bknglabs.dev
                </a>{" "}
                or call{" "}
                <a
                  href="tel:+254758034649"
                  className="font-mono text-[13px] text-site-ink hover:underline"
                >
                  0758 034 649
                </a>
                . Both reach the people building the software.
              </p>
            </div>

            <div>
              <Eyebrow>Already running it</Eyebrow>
              <p className="mt-3 text-[15px] leading-relaxed text-site-muted">
                Operators and staff sign in to their own accounts. The console
                is at <code className="font-mono text-[13px] text-site-ink">/login</code>,
                and subscribers reach their own portal at{" "}
                <code className="font-mono text-[13px] text-site-ink">/portal/login</code>.
              </p>
            </div>
          </div>
        </div>
      </Section>

      <ClosingCta
        title="Or read the platform first."
        body="What the software does, what it connects to, and what it protects are all written down and worth reading before you talk to anybody. If something in there does not fit your operation, say so and we will tell you honestly whether it is a problem."
        primary={{ href: "/pricing", label: "See pricing" }}
        secondary={{ href: "/docs", label: "The documentation" }}
      />
    </SiteShell>
  );
}
