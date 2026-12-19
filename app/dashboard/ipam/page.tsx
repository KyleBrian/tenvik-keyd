import { redirect } from "next/navigation";

export default async function LegacyIpamPage({
  searchParams,
}: {
  searchParams: Promise<{ pool?: string; error?: string; added?: string; allocated?: string }>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams({ view: "addressing" });
  for (const [key, value] of Object.entries(params)) {
    if (value && key !== "view") query.set(key, value);
  }
  redirect(`/dashboard/network-operations?${query.toString()}`);
}
