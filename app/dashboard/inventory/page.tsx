import { redirect } from "next/navigation";

export default async function LegacyInventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; category?: string; q?: string }>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams();

  for (const key of ["status", "category", "q"] as const) {
    const value = params[key];
    if (value) query.set(key, value);
  }

  const queryString = query.toString();
  redirect(
    queryString
      ? "/dashboard/equipment?" + queryString
      : "/dashboard/equipment",
  );
}
