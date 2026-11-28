"use client";

import Link from "next/link";
import { Show, SignIn, SignUp, UserProfile } from "@clerk/nextjs";
import { clerkAppearance } from "@/components/clerk-appearance";

/**
 * The Clerk widgets.
 *
 * These are client components because Clerk's components are client
 * components. Whether Clerk is actually configured is decided on the
 * server — it depends on a secret key that must never reach the browser —
 * and passed in as a prop.
 *
 * When it is not configured, the pages say exactly what is missing and point
 * at the sign-ins that do work. They do not render a broken widget and call
 * it a day.
 */

function PrimaryLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="focus-ring min-h-control rounded-panel bg-viridian px-5 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark [@media(pointer:coarse)]:min-h-control-touch"
    >
      {children}
    </Link>
  );
}

function SecondaryLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="focus-ring min-h-control rounded-panel border border-hair bg-paper px-5 text-sm font-medium text-ink transition-colors duration-150 hover:border-ink-faint [@media(pointer:coarse)]:min-h-control-touch"
    >
      {children}
    </Link>
  );
}

export function SignInWidget({
  enabled,
  redirectUrl = "/operator/onboarding",
}: {
  enabled: boolean;
  redirectUrl?: string;
}) {
  if (!enabled) {
    // The website's account layer is not switched on. Say so plainly and
    // point at the sign-in that IS live — the operator console's own.
    //
    // The old fallback pointed at /login, which was itself a Clerk
    // widget, so on a deployment without Clerk the link led to a page
    // that offered the same missing thing. The operator form is now a
    // real form, so this link goes somewhere that works.
    return (
      <div className="flex flex-wrap gap-3">
        <PrimaryLink href="/login">Operator sign-in</PrimaryLink>
        <SecondaryLink href="/portal/login">Subscriber portal</SecondaryLink>
      </div>
    );
  }
  return (
    <div className="flex justify-center">
      <SignIn
        appearance={clerkAppearance}
        fallbackRedirectUrl={redirectUrl}
        signUpUrl="/sign-up"
      />
    </div>
  );
}

export function SignUpWidget({ enabled }: { enabled: boolean }) {
  if (!enabled) {
    return (
      <div className="flex flex-wrap gap-3">
        <PrimaryLink href="/contact">Talk to us</PrimaryLink>
        <SecondaryLink href="/docs">Read the docs</SecondaryLink>
      </div>
    );
  }
  return (
    <div className="flex justify-center">
      <SignUp appearance={clerkAppearance} />
    </div>
  );
}

export function AccountWidget({ enabled }: { enabled: boolean }) {
  if (!enabled) {
    return (
      <div className="flex flex-wrap gap-3">
        <PrimaryLink href="/login">Operator sign-in</PrimaryLink>
        <SecondaryLink href="/portal/login">Subscriber portal</SecondaryLink>
      </div>
    );
  }

  return (
    <div className="flex justify-center">
      <div className="w-full max-w-2xl">
        <Show when="signed-in">
          <UserProfile appearance={clerkAppearance} />
        </Show>
        <Show when="signed-out">
          <div className="panel p-7">
            <p className="text-[16px] leading-relaxed text-ink-muted">
              You are not signed in.
            </p>
            <Link
              href="/sign-in"
              className="mt-5 inline-flex focus-ring min-h-control rounded-panel bg-viridian px-5 text-sm font-medium text-white transition-colors duration-150 hover:bg-viridian-dark [@media(pointer:coarse)]:min-h-control-touch"
            >
              Sign in
            </Link>
          </div>
        </Show>
      </div>
    </div>
  );
}
