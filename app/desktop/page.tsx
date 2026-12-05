import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DesktopWelcome } from "@/components/desktop-welcome";
import { getSession } from "@/lib/auth";
import { landingFor } from "@/lib/landing";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Welcome — Tenvik",
  description: "Open your Tenvik workspace.",
  robots: { index: false, follow: false },
};

export default async function DesktopEntryPage() {
  const session = await getSession();

  if (session) {
    redirect(
      session.tenantId ? await landingFor(session.tenantId) : "/organisations",
    );
  }

  return <DesktopWelcome />;
}
