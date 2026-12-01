import { json } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Phone-only recovery is disabled until the portal can verify ownership of
 * the number with a one-time code. A phone number alone cannot authorize
 * issuing or resetting network credentials.
 */

export async function POST() {
  return json(
    {
      error:
        "Phone-number recovery needs one-time verification, which is not available yet. Use a voucher code or contact the operator.",
      reason: "verification_required",
    },
    { status: 410 },
  );
}
