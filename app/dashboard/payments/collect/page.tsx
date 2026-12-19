import { redirect } from "next/navigation";

export default function CollectPaymentPage() {
  redirect("/dashboard/billing#payments");
}
