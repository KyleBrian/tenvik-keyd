/**
 * The organisation API.
 *
 * GET  — the caller's own organisations, with their counts.
 * POST — create one.
 *
 * BOTH WORK WITHOUT AN ORGANISATION
 *
 * This is the platform surface, and it is reachable by a session that
 * has no organisation in it. A person who has signed up and has not
 * joined anything yet is exactly who needs it: they need to see what
 * they are in, and they need to create their first one.
 *
 * WHAT THE COUNTS ARE
 *
 * They are computed by iterating the caller's own memberships and
 * reading inside each organisation with withTenant(). There is no
 * platform-wide count and no table read that crosses an organisation
 * boundary. The iteration is over the caller's memberships, so an
 * organisation they do not belong to is never touched.
 */

import { z } from "zod";
import { json } from "@/lib/http";
import { apiIdentity } from "@/lib/auth";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { organisationSummaries, createOrganisation } from "@/lib/organisations";
import { getPrisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const CreateBody = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40).optional(),
  planCode: z.enum(["starter", "growth", "scale"]),
  planVersion: z.number().int().positive(),
});

export async function GET(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  const summaries = await organisationSummaries(session.identityId);

  return json({
    organisations: summaries.map((summary) => ({
      tenantId: summary.tenantId,
      slug: summary.slug,
      name: summary.name,
      role: summary.role,
      status: summary.status,
      tenantStatus: summary.tenantStatus,
      lastUsedAt: summary.lastUsedAt,
      members: summary.members,
      sites: summary.sites,
      subscribers: summary.subscribers,
      billableSubscribers: summary.billableSubscribers,
      current: summary.tenantId === session.tenantId,
    })),
  });
}

export async function POST(request: Request) {
  const session = await apiIdentity();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "The body must be JSON" }, { status: 400 });
  }

  const parsed = CreateBody.safeParse(body);
  if (!parsed.success) {
    return json(
      { error: "invalid_request", message: "Enter your workspace name and select a Tenvik plan." },
      { status: 400 },
    );
  }

  const limited = await limit(request, BUDGETS.createOrganisation, {
    identityId: session.identityId,
  });
  if (limited) return limited;

  // The identity is the source of the name, the address and the phone.
  // Nothing in the request may set them.
  const identity = await getPrisma().identity.findUnique({
    where: { id: session.identityId },
    select: { id: true, email: true, fullName: true, phone: true },
  });

  if (!identity) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const result = await createOrganisation({
    identityId: identity.id,
    name: parsed.data.name,
    email: identity.email,
    fullName: identity.fullName,
    phone: parsed.data.phone ?? identity.phone,
    planCode: parsed.data.planCode,
    planVersion: parsed.data.planVersion,
  });

  if (!result.ok) {
    return json(
      { error: result.kind, message: result.error },
      {
        status:
          result.kind === "validation"
            ? 400
            : result.kind === "conflict"
              ? 409
              : 503,
      },
    );
  }

  return json(
    {
      ok: true,
      tenantId: result.tenantId,
      slug: result.slug,
      workspace: `/workspaces/${result.slug}`,
    },
    { status: 201 },
  );
}
