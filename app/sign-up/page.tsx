import type { Metadata } from "next";
import Link from "next/link";
import { TenvikMark } from "@/components/site";
import { NativeAppSignIn } from "@/components/native-app-signin";
import { safeReturnTo } from "@/lib/return-to";
import { PLATFORM_TIERS } from "@/lib/platform/plans";

export const metadata: Metadata = {
  title: "Create your operator account — Tenvik",
  description: "Create a Tenvik operator account and start running your ISP on it.",
};

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string; plan?: string; version?: string }>;
}) {
  const params = await searchParams;
  const selectedPlan = PLATFORM_TIERS.find(
    (tier) => tier.code === params.plan && String(tier.version) === params.version,
  );
  const planReturnTo = selectedPlan
    ? `/workspaces?plan=${selectedPlan.code}&version=${selectedPlan.version}`
    : null;
  const next = safeReturnTo(params.next ?? planReturnTo);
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
          You will verify your email, then create your first workspace. A
          phone number is asked for next, and you can skip it.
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
          <NativeAppSignIn mode="signup" next={next} />
        </div>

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
