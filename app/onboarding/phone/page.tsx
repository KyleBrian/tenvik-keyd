import { redirect } from "next/navigation";
import { auth0 } from "@/lib/auth0";
import { getPrisma } from "@/lib/db";
import { normaliseEmail } from "@/lib/identity";
import { safeReturnTo } from "@/lib/return-to";
import { PhoneForm } from "@/components/phone-form";

export const dynamic = "force-dynamic";

export default async function PhoneOnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; native_intent?: string }>;
}) {
  const params = await searchParams;
  const next = safeReturnTo(params.next);
  const nativeIntent = params.native_intent ?? null;
  const auth = await auth0.getSession();
  const user = auth?.user;
  if (!user?.email || !user.email_verified) {
    redirect("/login");
  }

  const identity = await getPrisma().identity.findUnique({
    where: { email: normaliseEmail(user.email) },
    select: { phone: true },
  });
  if (identity?.phone) {
    const bridge = new URL("/api/auth/bridge", "https://tenvik.invalid");
    if (next) bridge.searchParams.set("next", next);
    if (nativeIntent) bridge.searchParams.set("native_intent", nativeIntent);
    redirect(`${bridge.pathname}${bridge.search}`);
  }

  const skip = new URL("/api/auth/bridge", "https://tenvik.invalid");
  skip.searchParams.set("skip_phone", "1");
  if (next) skip.searchParams.set("next", next);
  if (nativeIntent) skip.searchParams.set("native_intent", nativeIntent);

  return (
    <main className="flex min-h-svh items-center justify-center bg-site-raised p-6">
      <section
        aria-labelledby="phone-title"
        className="w-full max-w-sm rounded-xl border border-site-hair bg-site-panel p-6 shadow-site"
      >
        <h1 id="phone-title" className="text-xl font-semibold text-site-ink">
          Add your phone number
        </h1>
        <p className="mt-2 text-sm text-site-muted">
          We use it to match M-Pesa payments to your account.
        </p>
        <div className="mt-6">
          <PhoneForm next={next} nativeIntent={nativeIntent} />
        </div>
        <p className="mt-4 text-center text-[13px] text-site-muted">
          <a
            href={`${skip.pathname}${skip.search}`}
            className="text-site-ink underline"
          >
            Skip for now
          </a>{" "}
          — you can add it later in your account settings.
        </p>
      </section>
    </main>
  );
}
