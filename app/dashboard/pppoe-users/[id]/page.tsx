import { redirect } from "next/navigation";

export default async function LegacyPppoeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/dashboard/subscribers/${encodeURIComponent(id)}?tab=network`);
}
