import { redirect } from "next/navigation";

// The old networking overview duplicated the Network and
// Addressing & provisioning workspaces. Keep old bookmarks working,
// but send operators to the canonical router workspace.
export default function NetworkingPage() {
  redirect("/dashboard/network");
}
