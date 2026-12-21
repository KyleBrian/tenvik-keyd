import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { themeScript } from "@/components/theme-toggle";
import { NetworkStatus } from "@/components/network-status";
import { UpdateExperience } from "@/components/update-experience";
import { PwaRegister } from "@/components/pwa-register";
import { SessionContinuity } from "@/components/session-continuity";

/**
 * The document shell.
 *
 * One place defines the font and the colour scheme, so the marketing
 * site, the operator console and the customer portal all sit inside the
 * same document.
 *
 * THERE IS NO PROVIDER HERE, AND THAT IS THE POINT
 *
 * There used to be a third-party account provider wrapped around the
 * whole application, and it was the account layer for the WEBSITE while
 * the platform kept its own sessions for the console. Two credential
 * models, live at once, joined by an email match.
 *
 * Now there is one: an identity, one password, one session. The
 * operator console, the organisation home and the account settings all
 * use it, and the customer portal keeps its own SMS PIN because a
 * subscriber is not an operator.
 */

/**
 * THE THREE FACES, SELF-HOSTED.
 *
 * Outfit is the statement face, Figtree the interface sans and IBM Plex
 * Mono the figures. They used to arrive through a Google Fonts <link> in
 * the head: a render-blocking request to a third-party origin before the
 * first paint, and one more host that has to answer before the console
 * can show a page.
 *
 * `next/font` fetches them at build time, serves them from this origin,
 * subsets them, and generates a fallback with matching metrics so the
 * text does not jump when the real face arrives.
 */
const display = localFont({
  src: "./fonts/outfit/Outfit[wght].ttf",
  weight: "100 900",
  variable: "--font-display",
  display: "swap",
});

const sans = localFont({
  src: "./fonts/figtree/Figtree[wght].ttf",
  weight: "300 900",
  variable: "--font-sans",
  display: "swap",
});

const mono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono/IBMPlexMono-Regular.ttf", weight: "400" },
    { path: "./fonts/ibm-plex-mono/IBMPlexMono-Medium.ttf", weight: "500" },
    { path: "./fonts/ibm-plex-mono/IBMPlexMono-SemiBold.ttf", weight: "600" },
  ],
  variable: "--font-mono",
  display: "swap",
});

export const viewport: Viewport = {
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://v0-tenvikisup.vercel.app",
  ),
  title: {
    default: "Tenvik — billing software for internet service providers",
    template: "%s · Tenvik",
  },
  description:
    "Tenvik bills your subscribers, takes their M-Pesa payments, provisions their connections and answers their questions — with a ledger that balances to the shilling.",
  applicationName: "Tenvik",
  manifest: "/site.webmanifest",
  generator: "Next.js",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-16x16.png", sizes: "16x16" },
      { url: "/favicon-32x32.png", sizes: "32x32" },
    ],
    apple: "/apple-touch-icon.png",
  },
  openGraph: {
    type: "website",
    siteName: "Tenvik",
    url: "/",
    title: "Tenvik — billing software for internet service providers",
    description:
      "Invoices, M-Pesa collection, RADIUS provisioning and a customer portal in one system, with a ledger that balances.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Tenvik — billing software for internet service providers",
    description:
      "Invoices, M-Pesa collection, RADIUS provisioning and a customer portal in one system, with a ledger that balances.",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large" },
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // `suppressHydrationWarning` is on the `<html>` element because the
    // theme script above puts a class on it before React ever runs. The
    // server renders `<html lang="en">`; a dark-theme operator's browser
    // arrives with `<html lang="en" class="dark">`.
    //
    // Without this, React compares the two and finds them different — which
    // is a hydration mismatch, and React's answer to one is to throw the
    // server's HTML away and rebuild the tree on the client. That is a
    // wasted render on every page load, for every operator who chose the
    // dark theme, and it is the kind of failure that shows up in the console
    // as an unexplained error and nowhere else.
    //
    // The attribute is deliberately limited to this one element: the rest of
    // the document is still checked, so a real mismatch anywhere else is
    // still reported.
    <html
      lang="en"
      className={`${display.variable} ${sans.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      <head>
        {/*
          THE THREE FACES.

          Outfit is the statement face: page titles and the site's
          headlines. Figtree is the interface sans — names, labels,
          buttons and body copy. IBM Plex Mono is reserved for technical
          identifiers and machine output; everyday figures use tabular
          lining numerals in the interface face.

          They are declared at the top of this file with `next/font`, so
          there is no font link here and no request to Google before the
          first paint.
        */}
        {/*
          The theme is settled before the first paint.

          A dark-theme operator would otherwise see a white flash on every
          page load: the document paints in the light theme, and only then
          does React read the stored preference and flip it. One line of
          script in the head is the whole fix.
        */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/*
          The no-JavaScript escape for the site's arrival animation.

          `[data-reveal]` starts at opacity 0 and is revealed by an
          IntersectionObserver. With scripting off there is no observer, so
          nothing would ever set `data-visible` and every section below the
          hero would render blank. A page that looks broken without JavaScript
          is a worse outcome than a page with no animation.

          It goes in <head> rather than at the end of <body> so the rule is
          in place before the first paint — otherwise the un-revealed content
          flashes into view and then disappears again, which is the one thing
          worse than not animating.
        */}
        <noscript>
          <style>{`[data-reveal]{opacity:1!important;transform:none!important}`}</style>
        </noscript>
      </head>
      <body className="min-h-screen bg-site-ground text-site-ink">
        <NetworkStatus />
        <PwaRegister />
        <SessionContinuity />
        <UpdateExperience initialBuildId={process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? process.env.NEXT_PUBLIC_BUILD_ID ?? "unknown"} />
        {children}
      </body>
    </html>
  );
}
