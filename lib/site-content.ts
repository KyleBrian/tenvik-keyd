/**
 * THE MARKETING SITE'S INVENTORY.
 *
 * One file that says what pages exist, what the header links to, and what
 * the footer links to.
 *
 * WHY IT IS A SEPARATE FILE
 *
 * Because the header, the footer, the sitemap and the mobile menu were
 * four lists of links that had to agree with each other. They did, until
 * somebody added a page and forgot one of them, and then the site had a
 * link in its footer that went nowhere.
 *
 * Now there is one list. The header reads it, the footer reads it, the
 * sitemap reads it, and the mobile menu reads it. A page that is not in
 * here is not on the site.
 *
 * THE PAGE COUNT, AND WHY IT IS FIVE
 *
 * The site used to have nine marketing pages. Every one of them was
 * written for a reader who had already decided to buy and was checking
 * details — which is a reader who does not exist yet at the point where
 * the decision is made.
 *
 * An ISP operator's actual questions, in order:
 *
 *   1. What does it do?            → the platform page
 *   2. What does it cost?           → the pricing page
 *   3. How do I start?              → the quickstart
 *   4. Can I talk to a human?       → the contact page
 *
 *   5. Do you sell a hotspot?       → the hotspot page, which is a
 *                                     different product with a different
 *                                     buyer, so it stands alone.
 *
 * So: five. The pages that were merged kept their URLs as redirects, so
 * the links that already existed still work and the search history of the
 * site is not thrown away.
 */

export interface SiteLink {
  href: string;
  label: string;
  /** A one-line description, used by the footer and the outline list. */
  detail?: string;
}

/** The header's links. Flat, four of them, no dropdowns. */
export const SITE_NAV: SiteLink[] = [
  { href: "/platform", label: "Platform" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Quickstart" },
  { href: "/contact", label: "Contact" },
];

/** The footer's columns. */
export const SITE_FOOTER: { title: string; links: SiteLink[] }[] = [
  {
    title: "Product",
    links: [
      { href: "/platform", label: "The platform" },
      { href: "/pricing", label: "Pricing" },
      { href: "/platform#security", label: "Security model" },
    ],
  },
  {
    title: "Build",
    links: [
      { href: "/docs", label: "Quickstart" },
      { href: "/docs#mikrotik", label: "MikroTik setup" },
      { href: "/docs#radius", label: "FreeRADIUS" },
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

/**
 * The pages that exist, for the sitemap and for anything that needs to
 * know the shape of the site.
 */
export const SITE_PAGES: SiteLink[] = [
  { href: "/", label: "Tenvik" },
  { href: "/platform", label: "The platform" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Quickstart" },
  { href: "/contact", label: "Contact" },
  { href: "/sign-up", label: "Create an account" },
  { href: "/login", label: "Sign in" },
];

/**
 * THE MODULES.
 *
 * These are the parts of the product, and they are what the chips around
 * the hero visual name. They are also the outline of the platform page, so
 * the chip a reader clicks and the section it lands on are the same list.
 */
export interface Module {
  n: string;
  name: string;
  /** The one-line claim. */
  claim: string;
  /** The colour of the chip. */
  colour: "accent" | "blue" | "magenta" | "amber";
  /** Where the section lives on the platform page. */
  anchor: string;
}

export const MODULES: Module[] = [
  {
    n: "01",
    name: "Billing",
    claim: "Recurring and prepaid charges, proration, invoices, taxes.",
    colour: "accent",
    anchor: "billing",
  },
  {
    n: "02",
    name: "Collection",
    claim: "M-Pesa by push request and paybill.",
    colour: "amber",
    anchor: "collection",
  },
  {
    n: "03",
    name: "Network",
    claim: "MikroTik over its own API, FreeRADIUS, discovery.",
    colour: "blue",
    anchor: "network",
  },
  {
    n: "04",
    name: "Hotspot",
    claim: "Vouchers, packages and a portal on your own domain.",
    colour: "magenta",
    anchor: "hotspot",
  },
  {
    n: "05",
    name: "People",
    claim: "One account each, with their own organisations and sessions.",
    colour: "accent",
    anchor: "people",
  },
];
