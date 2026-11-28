import { NextResponse } from "next/server";
import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { json } from "@/lib/http";
import { readBackSubscription } from "@/lib/radius/readback";

export const dynamic = "force-dynamic";

/**
 * Prove that a subscriber is really provisioned.
 *
 * Reads the subscriber back out of FreeRADIUS and compares what it finds
 * against what the platform believes it wrote. The answer is a verdict and
 * a list of differences — "the rate limit in the database is 2M and the
 * plan says 10M" — rather than a green tick that means only "the platform
 * ran the job".
 *
 * READ ONLY
 * ---------
 * This route never writes. It is a diagnosis, and a diagnosis that changes
 * the thing it is diagnosing is not a diagnosis. Re-provisioning is a
 * separate action, and it is the operator's decision.
 */

const Body = z.object({
  subscriptionId: z.string().uuid(),
});

export async function POST(req: Request) {
  const auth = await apiPermission("manageSubscribers");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const raw = await req.json().catch(() => ({}));
  const parsed = Body.safeParse(raw);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "That subscriber could not be found." },
      { status: 400 },
    );
  }

  const result = await readBackSubscription(
    auth.session.tenantId,
    parsed.data.subscriptionId,
  );

  if (!result.ok || !result.state) {
    return json(
      {
        ok: false,
        error: result.reason ?? "The account could not be read back.",
      },
      { status: 200 },
    );
  }

  const state = result.state;

  return json({
    ok: true,
    username: state.username,
    hasPassword: state.hasPassword,
    groups: state.groups,
    expectedGroup: state.expectedGroup,
    groupMatches: state.groupMatches,
    actual: state.actual,
    expected: state.expected,
    differences: state.differences,
    matches: state.matches,
    verdict: state.matches
      ? "FreeRADIUS holds exactly what the platform expects."
      : state.differences.length > 0
        ? "FreeRADIUS does NOT hold what the platform expects. Re-provision the account to put it right."
        : "The attributes are right but the group is wrong. Re-provision the account to put it right.",
  });
}
