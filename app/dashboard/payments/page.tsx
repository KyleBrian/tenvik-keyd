import { redirect } from "next/navigation";

export default function LegacyBillingRoute() {
  redirect("/dashboard/billing?view=payments");
}
