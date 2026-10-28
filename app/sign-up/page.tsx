import type { Metadata } from "next";
import Link from "next/link";
import { SignUp } from "@clerk/nextjs";
import { TenvikMark } from "@/components/site";

export const metadata: Metadata = { title: "Create your operator account — Tenvik", description: "Create a Tenvik operator account." };

export default function SignUpPage() {
  return <div className="grid min-h-screen place-items-center bg-bone px-6 py-16"><div className="w-full max-w-md"><Link href="/" className="mb-8 flex items-center gap-2.5"><TenvikMark /><span className="text-[15px] font-semibold text-ink">Tenvik</span></Link><h1 className="display mb-2 text-[32px] text-ink">Create your operator account</h1><p className="mb-8 text-[15px] text-ink-muted">Clerk securely manages your sign-up and sign-in.</p><SignUp routing="path" path="/sign-up" signInUrl="/login" forceRedirectUrl="/operator/onboarding" /><p className="mt-8 text-center text-[14px] text-ink-muted"><Link href="/" className="hover:underline">Back to Tenvik</Link></p></div></div>;
}
