import { redirect } from "next/navigation";

/** The former multi-panel site editor now lives on the single Sites page. */
export default function ManageSitesRedirect() {
  redirect("/dashboard/sites");
}
