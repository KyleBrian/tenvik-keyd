import { redirect } from "next/navigation";
import { auth0 } from "@/lib/auth0";
import { getPrisma } from "@/lib/db";
import { normaliseEmail } from "@/lib/identity";
import { PhoneForm } from "@/components/phone-form";

export const dynamic = "force-dynamic";

export default async function PhoneOnboardingPage() {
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
    redirect("/api/auth/bridge");
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/40 p-6">
      <section
        aria-labelledby="phone-title"
        className="w-full max-w-sm rounded-lg border bg-card p-6 shadow-sm"
      >
        <h1 id="phone-title" className="text-xl font-semibold text-card-foreground">
          Add your phone number
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          We use it to match M-Pesa payments to your account.
        </p>
        <div className="mt-6">
          <PhoneForm />
        </div>
      </section>
    </main>
  );
}
