/**
 * The operator's webhook endpoints — add and remove, from the integrations
 * desk.
 *
 * WHY THE SECRET IS SHOWN EXACTLY ONCE
 *
 * It is stored encrypted and hashed, never in the clear, so this response
 * is the only moment it exists readably. A lost secret is rotated, not
 * recovered — which is also the only honest thing to tell an operator
 * whose endpoint has been signing with a secret that leaked.
 *
 * WHY "REMOVE" DISABLES AND DOES NOT DELETE
 *
 * The deliveries are the evidence. A hard delete would take the delivery
 * history with it, and the delivery history is the only thing that says
 * what an endpoint was sent and what the receiver answered. So removing an
 * endpoint stops it receiving events and keeps its record, and the console
 * says so.
 */

import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  WEBHOOK_EVENTS,
  createWebhookEndpoint,
  resolveWebhookTarget,
} from "@/lib/webhooks";

export const dynamic = "force-dynamic";

const CreateBody = z.object({
  url: z.string().trim().min(10).max(2048),
  events: z.array(z.string()).min(1),
});

export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSettings");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const parsed = CreateBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return json(
      { error: `${issue.path.join(".")}: ${issue.message}` },
      { status: 400 },
    );
  }

  if (!(await resolveWebhookTarget(parsed.data.url))) {
    return json(
      {
        error:
          "The URL must use HTTPS and resolve only to public addresses. Local HTTP is available only outside production.",
      },
      { status: 400 },
    );
  }

  const unknown = parsed.data.events.filter(
    (event) => event !== "*" && !(WEBHOOK_EVENTS as readonly string[]).includes(event),
  );
  if (unknown.length > 0) {
    return json(
      { error: `Unknown event(s): ${unknown.join(", ")}` },
      { status: 400 },
    );
  }

  const created = await createWebhookEndpoint({
    tenantId: auth.session.tenantId,
    url: parsed.data.url,
    events: parsed.data.events,
  });

  await audit(
    auditContext(auth.session, request),
    "webhook.created",
    "webhook_endpoint",
    created.id,
    { after: { url: parsed.data.url, events: parsed.data.events } },
  );

  return json(
    {
      id: created.id,
      // Shown once. It is the only copy that will ever exist readably.
      secret: created.secret,
      warning:
        "This signing secret is shown once. Store it now — it cannot be recovered, only replaced.",
    },
    { status: 201 },
  );
}

/**
 * Remove an endpoint: it stops receiving events and keeps its history.
 */
export async function DELETE(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSettings");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return json({ error: "Pass ?id=<endpoint id>." }, { status: 400 });

  const tenantId = auth.session.tenantId;

  const endpoint = await withTenant(tenantId, (tx) =>
    tx.webhookEndpoint.findFirst({
      where: { id, tenantId },
      select: { id: true, url: true, isActive: true },
    }),
  );

  if (!endpoint) return json({ error: "No such endpoint." }, { status: 404 });
  if (!endpoint.isActive) {
    return json({ removed: id, detail: "That endpoint was already removed." });
  }

  await withTenant(tenantId, (tx) =>
    tx.webhookEndpoint.update({ where: { id }, data: { isActive: false } }),
  );

  await audit(
    auditContext(auth.session, request),
    "webhook.revoked",
    "webhook_endpoint",
    id,
    { before: { isActive: true }, after: { isActive: false, url: endpoint.url } },
  );

  return json({
    removed: id,
    detail:
      "The endpoint no longer receives events. Its delivery history is kept.",
  });
}
