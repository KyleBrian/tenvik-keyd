import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";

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
const clerkConfigured = Boolean(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY,
);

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
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=Outfit:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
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
