/**
 * The operator's API keys — create and revoke, from the integrations desk.
 *
 * WHY THE TOKEN IS IN THE RESPONSE AND NOWHERE ELSE
 *
 * The database stores a SHA-256 of the token and nothing else, so this
 * response is the only moment the token exists in a readable form. That is
 * the whole security model: a leak of the database is not a leak of every
 * operator's integration, and a key that is lost is a key that is replaced
 * rather than recovered.
 *
 * WHY A REVOKED KEY IS NOT DELETED
 *
 * The trail of "this key existed and was used until Tuesday" is worth more
 * than a tidy table, and `is_active` is checked on every request. So a
 * revoked key stays, inactive, and the console still shows when it was last
 * used.
 */

import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { API_SCOPES, createApiKey } from "@/lib/api-keys";

export const dynamic = "force-dynamic";

const CreateBody = z.object({
  name: z.string().trim().min(2).max(80),
  // An empty list is refused: a key that can do nothing looks like a broken
  // key, and the operator would have no way to tell.
  scopes: z.array(z.enum(API_SCOPES)).min(1),
  expiresInDays: z.number().int().positive().max(3650).optional(),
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

  const expiresAt = parsed.data.expiresInDays
    ? new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  const created = await createApiKey({
    tenantId: auth.session.tenantId,
    name: parsed.data.name,
    scopes: parsed.data.scopes,
    expiresAt,
  });

  await audit(
    auditContext(auth.session, request),
    "api_key.created",
    "api_key",
    created.id,
    {
      after: {
        name: parsed.data.name,
        prefix: created.prefix,
        scopes: parsed.data.scopes,
        expiresAt: expiresAt?.toISOString() ?? null,
      },
    },
  );

  return json(
    {
      // The only time this is ever sent.
      token: created.token,
      key: {
        id: created.id,
        name: parsed.data.name,
        prefix: created.prefix,
        scopes: parsed.data.scopes,
        expiresAt,
      },
      warning:
        "This token is shown once. Store it now — it cannot be recovered, only replaced.",
    },
    { status: 201 },
  );
}

/**
 * Revoke a key.
 */
export async function DELETE(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSettings");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return json({ error: "Pass ?id=<key id>." }, { status: 400 });

  const tenantId = auth.session.tenantId;

  // The tenant predicate is explicit: `api_keys` is not RLS-forced, so the
  // database does not filter this table for us.
  const key = await withTenant(tenantId, (tx) =>
    tx.apiKey.findFirst({
      where: { id, tenantId },
      select: { id: true, name: true, isActive: true },
    }),
  );

  if (!key) return json({ error: "No such key." }, { status: 404 });
  if (!key.isActive) {
    return json({ revoked: id, detail: "That key was already revoked." });
  }

  await withTenant(tenantId, (tx) =>
    tx.apiKey.update({ where: { id }, data: { isActive: false } }),
  );

  await audit(
    auditContext(auth.session, request),
    "api_key.revoked",
    "api_key",
    id,
    { before: { isActive: true }, after: { isActive: false, name: key.name } },
  );

  return json({ revoked: id, detail: `${key.name} was revoked.` });
}
