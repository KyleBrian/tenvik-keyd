import type { Metadata } from "next";
import { PageHero, Section, SiteShell } from "@/components/site";

export const metadata: Metadata = {
  title: "Privacy notice — Tenvik",
  description:
    "What Tenvik keeps, which outside companies receive data from Tenvik, and exactly what each of them gets.",
};

/**
 * The privacy notice.
 *
 * It is written from the code, not from a template: every company below is
 * in the source (a provider file, a host, or the desktop updater), and every
 * line says which fields leave the platform. When a provider is added or
 * removed, this page changes with it.
 *
 * The one claim that matters most to operators is at the bottom of the
 * company list: subscriber and router IP addresses stay in the platform's
 * own database and are not sent to any of these companies.
 */

interface Provider {
  name: string;
  does: string;
  data: string;
}

const PROVIDERS: Provider[] = [
  {
    name: "Vercel",
    does: "Runs this website and the platform's server.",
    data: "IP address of every visitor, pages opened, browser name and version.",
  },
  {
    name: "Auth0",
    does: "Checks the password when someone signs in.",
    data: "Email address, name, time of sign-in, IP address, device and browser.",
  },
  {
    name: "Google",
    does: "Signs people in, but only when they press “Continue with Google”.",
    data: "Email address and IP address. We never send it anything unless that button is used.",
  },
  {
    name: "Resend",
    does: "Sends email from Tenvik: invitations, receipts, alerts.",
    data: "Recipient email address and the full text of the email.",
  },
  {
    name: "MobileSasa",
    does: "Sends SMS messages.",
    data: "Recipient phone number and the text of the message.",
  },
  {
    name: "Africa's Talking",
    does: "Sends SMS and WhatsApp messages.",
    data: "Recipient phone number and the text of the message.",
  },
  {
    name: "Safaricom (M-Pesa)",
    does: "Collects and confirms M-Pesa payments.",
    data: "Phone number, amount, payment reference and the result of the payment.",
  },
  {
    name: "Airtel Money",
    does: "Collects and confirms Airtel Money payments.",
    data: "Phone number, amount, payment reference and the result of the payment.",
  },
  {
    name: "Kenya Revenue Authority (eTIMS)",
    does: "Files tax invoices, when your workspace is certified to use it.",
    data: "Your tax PIN, branch and device details, invoice number, items, amounts and tax.",
  },
  {
    name: "GitHub",
    does: "Gives the Tenvik desktop app its updates.",
    data: "IP address and the version of the app that asked for an update.",
  },
];

const RIGHTS = [
  "Ask for a copy of the personal data we hold about you.",
  "Ask us to correct data that is wrong.",
  "Ask us to delete data we no longer need to keep.",
  "Object to a use you did not expect.",
  "Complain to the Office of the Data Protection Commissioner.",
];

export default function PrivacyPage() {
  return (
    <SiteShell>
      <PageHero
        eyebrow="Privacy notice"
        title="What we keep, and who we send it to."
        lead="This page lists every outside company that receives data from Tenvik, and the exact data each one gets. It is written from what the software does today."
        index={[
          { label: "What we keep", detail: "In our own database", href: "#keep" },
          { label: "Who we send data to", detail: "Ten companies, and what each gets", href: "#companies" },
          { label: "IP addresses", detail: "Where they stay", href: "#ip-addresses" },
          { label: "Your rights", detail: "Under the Data Protection Act", href: "#rights" },
        ]}
      />

      <Section
        id="keep"
        eyebrow="In our own database"
        title="What we keep ourselves."
      >
        <div className="mt-8 max-w-2xl space-y-4 text-[16px] leading-relaxed text-site-muted">
          <p>
            Your account details, your organisation, your staff, your subscribers,
            your plans, your invoices, your payments, your routers and your
            network records are stored in the platform&apos;s own database.
          </p>
          <p>
            We also store the IP address of a sign-in and the IP address of a
            router, so an operator can see where a session came from and which
            device reported it.
          </p>
        </div>
      </Section>

      <Section
        id="companies"
        eyebrow="Outside companies"
        title="Every company that receives data from Tenvik."
        lead="Each row names one company, what it does for us, and the data it gets."
      >
        <div className="mt-10 overflow-x-auto rounded-2xl border border-site-hair">
          <table className="w-full min-w-[46rem] border-collapse text-left">
            <thead>
              <tr className="border-b border-site-hair">
                <th className="px-5 py-4 site-label">Company</th>
                <th className="px-5 py-4 site-label">What it does</th>
                <th className="px-5 py-4 site-label">What it gets</th>
              </tr>
            </thead>
            <tbody>
              {PROVIDERS.map((provider) => (
                <tr key={provider.name} className="border-b border-site-hair last:border-0">
                  <td className="px-5 py-4 align-top text-sm font-semibold text-site-ink">
                    {provider.name}
                  </td>
                  <td className="px-5 py-4 align-top text-sm leading-relaxed text-site-muted">
                    {provider.does}
                  </td>
                  <td className="px-5 py-4 align-top text-sm leading-relaxed text-site-muted">
                    {provider.data}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="ip-addresses" eyebrow="IP addresses" title="Where an IP address goes.">
        <div className="mt-8 max-w-2xl space-y-4 text-[16px] leading-relaxed text-site-muted">
          <p>
            An IP address is saved in the platform&apos;s own database when
            someone signs in, and when a router reports a session.
          </p>
          <p>
            We do not send a subscriber&apos;s IP address or a router&apos;s IP
            address to any company in the list above. The only IP address any of
            them sees is the address of the browser or app that made the request
            to that company — for example, the person asking GitHub for a desktop
            update.
          </p>
        </div>
      </Section>

      <Section id="rights" eyebrow="Your rights" title="What you can ask for.">
        <ul className="mt-8 max-w-2xl space-y-3 text-[16px] leading-relaxed text-site-muted">
          {RIGHTS.map((right) => (
            <li key={right} className="flex gap-3">
              <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-site-accent" />
              <span>{right}</span>
            </li>
          ))}
        </ul>
        <p className="mt-8 max-w-2xl text-[16px] leading-relaxed text-site-muted">
          Send a request to{" "}
          <a href="mailto:care@bknglabs.dev" className="text-site-accent underline underline-offset-4">
            care@bknglabs.dev
          </a>{" "}
          and say what you want us to do. We answer within the time the Data
          Protection Act allows.
        </p>
      </Section>

      <Section eyebrow="Keeping and changing" title="How long we keep data, and when this page changes.">
        <div className="mt-8 max-w-2xl space-y-4 text-[16px] leading-relaxed text-site-muted">
          <p>
            Invoices, payments and tax records are kept for as long as the law
            requires. Audit records of sign-ins are kept for the period your
            workspace sets. When a workspace closes, its data is deleted
            after that period ends.
          </p>
          <p>
            When we add or remove an outside company, this page changes in the
            same release as the code.
          </p>
          <p className="rounded-xl border border-site-hair bg-site-panel px-4 py-3 text-sm text-site-faint">
            Note for the Tenvik team: this is a working draft written from the
            software. Have a lawyer read it before you publish it as your own
            legal statement.
          </p>
          <p>
            Tenvik, Nairobi, Kenya.{" "}
            <a href="mailto:care@bknglabs.dev" className="text-site-accent underline underline-offset-4">
              care@bknglabs.dev
            </a>{" "}
            · 0758 034 649
          </p>
        </div>
      </Section>
    </SiteShell>
  );
}
