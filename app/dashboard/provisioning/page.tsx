import { redirect } from "next/navigation";

export default function LegacyProvisioningPage() {
  redirect("/dashboard/network-operations?view=provisioning");
}
