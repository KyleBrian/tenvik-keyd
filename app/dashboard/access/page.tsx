import { redirect } from "next/navigation";

export default function LegacyRouterAccountsPage() {
  redirect("/dashboard/network-operations?view=router-accounts");
}
