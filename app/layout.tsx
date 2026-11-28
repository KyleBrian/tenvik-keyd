import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { clerkEnabled } from "@/lib/clerk-config";
import "./globals.css";
import { themeScript } from "@/components/theme-toggle";

/**
 * The document shell.
 *
 * One place defines the font, the colour scheme and the provider, so the
 * marketing site, the operator console and the customer portal all sit
 * inside the same document.
 *
 * ON CLERK
 * --------
 * Clerk is the account layer for the WEBSITE: the person signing up to
 * evaluate Tenvik, the organisation they belong to, their sign-in and their
 * profile.
 *
 * It is deliberately NOT the platform's own authentication. The operator
 * console authenticates staff against the `sessions` table with scrypt, and
 * the customer portal authenticates subscribers with a one-time SMS PIN.
 * Those are the platform's security controls and they are verified by the
 * integration gate. Replacing them with a third-party session would be a
 * downgrade, not an upgrade.
 *
 * Because the Clerk CLI needs an interactive browser sign-in to pull the
 * keys for the selected dashboard application, the provider is mounted only
 * when the keys are actually present. Without them the site still renders,
 * still works, and says so plainly on the sign-in pages — instead of
 * crashing every page in the application with a missing-key error.
 */
// Clerk is the WEBSITE's account layer, and it is optional. It is mounted
// only when it is switched on deliberately — see lib/clerk-config.ts for why
// the keys being present is not enough.
//
// The operator console signs operators in with the platform's own scrypt
// sessions and the customer portal signs subscribers in with its own SMS
// PIN. Neither of them has ever needed Clerk, and neither of them should
// be able to break because a key ended up in the environment.
const clerkConfigured = clerkEnabled();

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://tenvik.co.ke",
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
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/*
          The fonts are loaded here, in the layout's head, rather than in
          a _document.js — because this is the App Router, where there is
          no _document.js and the layout's head is the only place a
          document-wide link belongs. The lint rule that complains about
          this is about the Pages Router and does not apply, so it is
          turned off for this line.

          THE THREE FACES.

          Archivo is asked for with its width axis (wdth 62.5–125) so the
          display face can be set at 87.5% — condensed, the way a heading on
          an equipment label or an invoice is set. It is the marketing
          site's statement face.

          Figtree is the product's interface sans: names, labels, buttons,
          body copy. It is quiet at 12px, which is the size the console
          runs its labels at.

          IBM Plex Mono is for the figures — account numbers, RADIUS
          attributes, amounts, anything that has to be scanned down a
          column.
        */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62.5..125,400..800&family=Figtree:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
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
      <body className="min-h-screen bg-bone text-ink">
        {clerkConfigured ? (
          <ClerkProvider
            localization={{
              signIn: {
                start: {
                  title: "Sign in to Tenvik",
                  subtitle: "Welcome back. Sign in to continue.",
                },
              },
              signUp: {
                start: {
                  title: "Create your Tenvik account",
                  subtitle: "Start managing your ISP with Tenvik.",
                },
              },
            }}
          >
            {children}
          </ClerkProvider>
        ) : (
          children
        )}
      </body>
    </html>
  );
}
