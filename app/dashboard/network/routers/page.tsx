import { redirect } from "next/navigation";

/** Keep old router-management URLs working without a duplicate page. */
export default function RouterManagementRedirect() {
  redirect("/dashboard/network");
}
