import { redirect } from "next/navigation";

export default async function LegacyPppoeUsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams({ accessType: "pppoe" });
  for (const key of ["q", "status", "metric", "site", "billing"] as const) {
    const value = params[key];
    if (value) query.set(key, value);
  }
  redirect(`/dashboard/subscribers?${query.toString()}`);
}
