import { redirect } from "next/navigation";

/** Temporarily retired pending a privacy and access-control audit. */
export default function PlatformAnalyticsPage(): never {
  redirect("/dashboard");
}
