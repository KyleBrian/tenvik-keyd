import type { Metadata } from "next";
import { PageHero, Section, SiteShell } from "@/components/site";

export const metadata: Metadata = {
  title: "Terms of service — Tenvik",
  description:
    "The terms that apply when an internet service provider uses the Tenvik platform, desktop app and customer portal.",
};

/**
 * The terms.
 *
 * Short on purpose. Each section answers one question an operator asks
 * before signing: who owns the customer data, what we do with it, what
 * happens if they stop paying, and what we are not responsible for.
 */

const SECTIONS: { id: string; eyebrow: string; title: string; body: string[] }[] = [
  {
    id: "agreement",
    eyebrow: "The agreement",
    title: "Who this is between.",
    body: [
      "These terms are between Tenvik and the workspace that uses Tenvik. The person who creates the account accepts them for that workspace.",
      "If the workspace and Tenvik signed a separate written agreement, that agreement wins where the two disagree.",
    ],
  },
  {
    id: "account",
    eyebrow: "Your account",
    title: "What we expect of a person who signs in.",
    body: [
      "Give true details, keep your password private, and tell us at once if you think someone else has your account.",
      "An account belongs to one person. Do not share a sign-in between staff members; add each person instead, so the audit record shows who did what.",
    ],
  },
  {
    id: "your-data",
    eyebrow: "Your customers' data",
    title: "You own the data. We keep it safe and use it for you.",
    body: [
      "The subscriber records, invoices, payments and network records you put into Tenvik belong to your workspace.",
      "You are responsible for having a lawful reason to hold your customers' data. We store it and process it only to run the service you asked for.",
      "We send data to the outside companies listed in the privacy notice, and only the data listed there. We do not sell data and we do not use it to advertise to your customers.",
      "If you stop using Tenvik, you can export your data before the account closes. After the retention period in the privacy notice, it is deleted.",
    ],
  },
  {
    id: "payment",
    eyebrow: "Payment and plans",
    title: "What you pay, and when.",
    body: [
      "You pay the monthly price of your plan, in Kenyan shillings, plus VAT. The plan is set by subscriber count.",
      "If your book grows past the plan's allowance, the platform tells you and gives you a grace period to move up.",
      "We may suspend the service if an invoice stays unpaid after we remind you. We restore it when the invoice is paid.",
    ],
  },
  {
    id: "use",
    eyebrow: "Fair use",
    title: "What you may not do with Tenvik.",
    body: [
      "Do not use Tenvik to reach a network, router or device you do not own or have permission to manage.",
      "Do not use it to intercept traffic, to read a customer's content, or to send messages to people who did not agree to receive them.",
      "Do not attempt to break the separation between workspaces, or to reach another workspace's data.",
      "We may suspend an account that does these things while we look into it.",
    ],
  },
  {
    id: "availability",
    eyebrow: "Availability",
    title: "What we promise about uptime.",
    body: [
      "We work to keep the platform available at all times, and we tell you before planned maintenance where we can.",
      "The platform depends on the internet, on your routers, and on the companies in the privacy notice. We cannot promise that none of them will fail.",
    ],
  },
  {
    id: "liability",
    eyebrow: "Responsibility",
    title: "Where our responsibility ends.",
    body: [
      "We are not a party to the contract between you and your customer. What you sell, and what you charge, is yours.",
      "We are not responsible for lost profit, lost goodwill or indirect loss.",
      "Where the law allows it, our total responsibility is limited to the amount you paid us in the three months before the event.",
      "Nothing in these terms limits a responsibility that the law does not allow us to limit.",
    ],
  },
  {
    id: "ending",
    eyebrow: "Ending the service",
    title: "How either side stops.",
    body: [
      "You may stop at the end of a paid month. Tell us before the next invoice is due.",
      "We may end the agreement if an invoice stays unpaid for a long period, or if these terms are broken in a serious way.",
      "On ending, we delete the workspace's data after the retention period in the privacy notice.",
    ],
  },
  {
    id: "changes",
    eyebrow: "Changes and contact",
    title: "When these terms change.",
    body: [
      "We tell you by email before a change that affects what you pay or what you may do. The version on this page is the version that applies.",
      "Questions about these terms: care@bknglabs.dev, or 0758 034 649. Tenvik, Nairobi, Kenya.",
    ],
  },
];

export default function TermsPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Terms of service"
        title="The terms for using Tenvik."
        lead="What you may do, what we do with your data, what you pay, and where our responsibility ends. Written in plain words."
        index={SECTIONS.map((section) => ({
          label: section.eyebrow,
          href: `#${section.id}`,
        }))}
      />

      {SECTIONS.map((section) => (
        <Section key={section.id} id={section.id} eyebrow={section.eyebrow} title={section.title}>
          <div className="mt-8 max-w-2xl space-y-4 text-[16px] leading-relaxed text-site-muted">
            {section.body.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            {section.id === "changes" ? (
              <p className="rounded-xl border border-site-hair bg-site-panel px-4 py-3 text-sm text-site-faint">
                Note for the Tenvik team: this is a working draft written from
                the software and the plans. Have a lawyer read it before you
                publish it as your own legal statement.
              </p>
            ) : null}
          </div>
        </Section>
      ))}
    </SiteShell>
  );
}
