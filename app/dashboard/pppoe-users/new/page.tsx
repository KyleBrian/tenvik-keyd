import { redirect } from "next/navigation";

export default function LegacyPppoeCreatePage() {
  redirect("/dashboard/subscribers/new?accessType=pppoe");
}
