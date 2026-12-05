import type { Metadata } from "next";
import Link from "next/link";
import { TenvikMark } from "@/components/site";
import { NativeAppSignIn } from "@/components/native-app-signin";
import { auth0BridgeReturnTo, safeReturnTo } from "@/lib/return-to";

export const metadata: Metadata = {
  title: "Create your operator account — Tenvik",
  description: "Create a Tenvik operator account and start running your ISP on it.",
};

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const params = await searchParams;
  const next = safeReturnTo(params.next);
  const auth0Url = new URL("/auth/login", "https://tenvik.invalid");
  auth0Url.searchParams.set("screen_hint", "signup");
  auth0Url.searchParams.set("returnTo", auth0BridgeReturnTo(next));

  return (
    <div className="grid min-h-screen place-items-center bg-site-raised px-gutter py-section">
      <div className="w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center gap-2.5">
          <TenvikMark />
          <span className="text-[15px] font-semibold tracking-tight text-site-ink">
            Tenvik
          </span>
        </Link>

        <p className="site-label">Start here</p>
        <h1 className="display mb-2 mt-3 text-[32px] leading-[1.15] text-site-ink">
          Create your operator account.
        </h1>
        <p className="mb-8 text-[15px] leading-relaxed text-site-muted">
          You will verify your email with Auth0, then create your first
          organisation.
        </p>

        {params.error ? (
          <p
            role="alert"
            className="mb-6 rounded-xl border border-site-copper/30 bg-site-copper/[0.07] px-4 py-3 text-[14px] leading-relaxed text-site-ink"
          >
            {params.error}
          </p>
        ) : null}

        <div className="mb-3">
          <NativeAppSignIn mode="signup" />
        </div>

        <a
          href={`${auth0Url.pathname}${auth0Url.search}`}
          className="focus-ring flex w-full min-h-control items-center justify-center rounded-xl bg-site-accent px-4 text-sm font-medium text-site-ground transition-colors duration-150 hover:bg-site-accentLight [@media(pointer:coarse)]:min-h-control-touch"
        >
          Create the account
        </a>

        <p className="mt-8 text-center text-[14px] text-site-muted">
          Already have one?{" "}
          <Link
            href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}
            className="text-site-ink underline"
          >
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
