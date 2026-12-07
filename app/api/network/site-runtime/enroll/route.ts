import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * The former direct-token enrollment endpoint is intentionally retired.
 * New Windows site runtimes must use the short-lived device authorization
 * flow so long-lived management and collector identities are never returned
 * to the browser.
 */
export async function POST() {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  return json({
    error: "legacy_enrollment_disabled",
    message: "Create a short-lived setup code and exchange it in the Tenvik Windows setup assistant.",
  }, { status: 410 });
}
