import { redirect } from "next/navigation";
export default async function LegacyWorkspaceMembersPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect("/workspaces/" + encodeURIComponent(slug) + "/members");
}
