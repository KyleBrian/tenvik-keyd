/**
 * The operator's API keys — create, list, revoke.
 *
 * WHY THE PLAINTEXT IS RETURNED EXACTLY ONCE
 *
 * The database stores a SHA-256 of the token and nothing else, so this
 * endpoint is the only moment the token exists in a readable form. That is
 * the whole security model: a leak of the database is not a leak of every
 * operator's integration, and a key that is lost is a key that is rotated
 * rather than recovered.
 *
 * WHY THE LIST SHOWS THE PREFIX
 *
 * `tvk_8f2a1c9e_...` is enough for an operator to match a key in this list to
 * the one in their integration's configuration, and it is eight characters of
 * a 43-character token — it identifies the key without being usable as one.
 */
import { z } from "zod";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { getPrisma } from "@/lib/db";
import { withTenant } from "@/lib/db";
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

export async function GET(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSettings");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  /*
   * The tenant predicate is NOT redundant.
   *
   * `api_keys` is deliberately not RLS-forced (see migration 0021): a key is
   * looked up by its hash before the tenant is known, and a forced policy
   * makes that lookup return nothing. The trade for that is exactly this
   * line — the database no longer filters this table for us, so every query
   * against it has to say whose rows it wants. Without it, this endpoint
   * would list every operator's keys.
   */
  const keys = await withTenant(auth.session.tenantId, (tx) =>
    tx.apiKey.findMany({
      where: { tenantId: auth.session.tenantId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        prefix: true,
        scopes: true,
        isActive: true,
        lastUsedAt: true,
        expiresAt: true,
        createdAt: true,
      },
    }),
  );

  return json({ data: keys, availableScopes: API_SCOPES });
}

export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSettings");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const parsed = CreateBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return json(
      {
        error:
          "Send a name of at least two characters and at least one scope from: " +
          API_SCOPES.join(", ") +
          ".",
      },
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
 *
 * Revoked rather than deleted: the audit trail of "this key existed and was
 * used until Tuesday" is worth more than a tidy table, and `isActive` is
 * already checked on every request.
 */
export async function DELETE(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSettings");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return json({ error: "Pass ?id=<key id>." }, { status: 400 });

  const prisma = getPrisma();
  const key = await prisma.apiKey.findFirst({
    where: { id, tenantId: auth.session.tenantId },
    select: { id: true },
  });
  if (!key) return json({ error: "No such key." }, { status: 404 });

  await withTenant(auth.session.tenantId, (tx) =>
    tx.apiKey.update({ where: { id }, data: { isActive: false } }),
  );

  return json({ revoked: id });
}
