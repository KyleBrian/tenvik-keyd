export interface SiteLink {
  href: string;
  label: string;
  detail?: string;
}

export const SITE_NAV: SiteLink[] = [
  { href: "/platform", label: "Platform" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Quickstart" },
  { href: "/contact", label: "Contact" },
];

export const SITE_FOOTER: { title: string; links: SiteLink[] }[] = [
  {
    title: "Product",
    links: [
      { href: "/platform", label: "The platform" },
      { href: "/pricing", label: "Pricing" },
      { href: "/platform#network", label: "Network operations" },
    ],
  },
  {
    title: "Getting started",
    links: [
      { href: "/docs", label: "Quickstart" },
      { href: "/docs#mikrotik", label: "MikroTik setup" },
      { href: "/contact", label: "Talk to the team" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/sign-up", label: "Create an account" },
      { href: "/login", label: "Operator sign-in" },
      { href: "/portal/login", label: "Customer portal" },
    ],
  },
];

export const SITE_PAGES: SiteLink[] = [
  { href: "/", label: "Tenvik" },
  { href: "/platform", label: "The platform" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Quickstart" },
  { href: "/contact", label: "Contact" },
  { href: "/sign-up", label: "Create an account" },
  { href: "/login", label: "Sign in" },
];

export interface Module {
  n: string;
  name: string;
  claim: string;
  colour: "accent" | "blue" | "magenta" | "amber";
  anchor: string;
}

export const MODULES: Module[] = [
  { n: "01", name: "Customers", claim: "Subscriber records, services and plans.", colour: "accent", anchor: "customers" },
  { n: "02", name: "Billing", claim: "Invoices, balances and payment activity.", colour: "amber", anchor: "finance" },
  { n: "03", name: "Network", claim: "Supported MikroTik operations and usage policies.", colour: "blue", anchor: "network" },
  { n: "04", name: "Hotspot", claim: "Prepaid access, vouchers and customer journeys.", colour: "magenta", anchor: "network" },
  { n: "05", name: "Operations", claim: "Support, field work and business visibility.", colour: "accent", anchor: "operations" },
];
