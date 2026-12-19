import { redirect } from "next/navigation";

export default function LegacyPlanEconomicsRoute() {
  redirect("/dashboard/billing?view=economics");
}
