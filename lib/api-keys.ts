/**
 * API keys for the published API.
 *
 * WHY THIS EXISTS
 *
 * The `api_keys` table has existed since the first migration and nothing has
 * ever written to it. The console's capabilities page listed "API and webhook
 * management" as a thing the platform does. It did not: there was no endpoint,
 * no authentication, and no key anybody could create. A table with no reader
 * and no writer is a promise in a schema, and this file is the part that
 * keeps it.
 *
 * THE SHAPE OF A KEY
 *
 *   tvk_<prefix>_<secret>
 *      ^^^^^^^^   ^^^^^^
 *      shown in   shown once, never stored
 *      the console
 *
 * The whole token is hashed with SHA-256 and that hash is what the database
 * holds. There is no way to recover a key from the table, which is the point:
 * a leak of the database is not a leak of every operator's integration.
 *
 * WHY THE PREFIX IS IN THE CLEAR
 *
 * So an operator can tell two keys apart in a list, and so a support question
 * ("which key is failing?") has an answer that does not require the key. It is
 * eight characters and it is not a secret.
 *
 * WHY SHA-256 AND NOT SCRYPT
 *
 * A password is chosen by a person and is short, so it needs a slow hash. This
 * is 32 bytes from a CSPRNG; a brute force against it is not a thing anybody
 * can do, and a per-request key check that takes 200ms would make the API
 * unusable. The hash is indexed and unique, so the lookup is one row.
 */

import { createHash, randomBytes } from "node:crypto";
import { getPrisma } from "./db";

/** What a key is allowed to do. Kept coarse on purpose. */
export const API_SCOPES = [
  "subscribers:read",
  "invoices:read",
  "payments:read",
  "usage:read",
] as const;

export type ApiScope = (typeof API_SCOPES)[number];

export interface ApiKeyIdentity {
  keyId: string;
  tenantId: string;
  name: string;
  scopes: string[];
}

export type ApiKeyCheck =
  | { ok: true; identity: ApiKeyIdentity }
  | { ok: false; status: 401 | 403; reason: string };

const PREFIX = "tvk";
const PREFIX_CHARS = 8;
const SECRET_BYTES = 32;

/** The hash a token is stored and looked up by. */
export function hashApiKey(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Split a token into its parts, or return null.
 *
 * Pure, so it can be tested without a database — and so a malformed token is
 * rejected before anything is queried. A public endpoint that runs a database
 * query for `Authorization: Bearer x` is a free way to measure the deployment.
 *
 * WHY THE SECRET IS HEX AND NOT BASE64URL
 *
 * The first version generated the secret with `base64url`, which draws from
 * the same alphabet as the `_` separator. A secret containing an underscore
 * then split into four parts, `parseApiKey` rejected it as malformed, and
 * every key the platform had just issued came back "not recognised" — with
 * the key visibly present in the database and nothing wrong with the hash.
 *
 * Hex has no such ambiguity. It is longer (64 characters instead of 43) and
 * the trade is worth it: a token you can split with `split("_")` is a token
 * whose format cannot quietly disagree with itself.
 */
export function parseApiKey(
  token: string | null | undefined,
): { prefix: string; secret: string } | null {
  if (!token) return null;
  const trimmed = token.trim();
  const parts = trimmed.split("_");
  if (parts.length !== 3) return null;
  const [scheme, prefix, secret] = parts;
  if (scheme !== PREFIX) return null;
  if (!prefix || prefix.length !== PREFIX_CHARS) return null;
  if (!secret || secret.length < 16) return null;

  // The prefix is generated from random bytes as lowercase hex, so a valid one
  // is exactly eight of those. This is stricter than "alphanumeric" on
  // purpose: the check runs before anything is queried, and the tighter it is
  // the fewer strangers can make this deployment open a database connection.
  if (!/^[0-9a-f]{8}$/.test(prefix)) return null;

  // Lowercase hex, and only lowercase hex. No dash, no underscore, nothing
  // that could be mistaken for a separator.
  if (!/^[0-9a-f]{32,}$/.test(secret)) return null;

  return { prefix, secret };
}

/** The `Authorization` header's token, or null. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() ?? null;
}

/**
 * Create a key and return it once.
 *
 * The plaintext is returned here and never again. Everything that can show it
 * after this call has to be showing the hash, which is not a key.
 */
export async function createApiKey(params: {
  tenantId: string;
  name: string;
  scopes: string[];
  expiresAt?: Date | null;
}): Promise<{ id: string; prefix: string; token: string }> {
  const prefix = randomBytes(6).toString("hex").slice(0, PREFIX_CHARS);
  // Hex, not base64url: base64url uses `_`, which is the separator. See
  // parseApiKey below for what that cost.
  const secret = randomBytes(SECRET_BYTES).toString("hex");
  const token = `${PREFIX}_${prefix}_${secret}`;

  const prisma = getPrisma();
  const created = await prisma.apiKey.create({
    data: {
      tenantId: params.tenantId,
      name: params.name,
      prefix,
      hash: hashApiKey(token),
      scopes: params.scopes,
      expiresAt: params.expiresAt ?? null,
    },
    select: { id: true },
  });

  return { id: created.id, prefix, token };
}

/**
 * Check a request's key and scope.
 *
 * `lastUsedAt` is updated on a successful check, so an operator can see which
 * keys are live and delete the ones that are not. It is written on every call,
 * which is one extra statement; the alternative is a column that is always
 * wrong.
 */
export async function verifyApiKey(
  request: Request,
  requiredScope?: ApiScope,
): Promise<ApiKeyCheck> {
  const token = bearerToken(request);
  const parsed = parseApiKey(token);
  if (!token || !parsed) {
    return {
      ok: false,
      status: 401,
      reason: "Send an API key as `Authorization: Bearer tvk_...`.",
    };
  }

  const prisma = getPrisma();
  const key = await prisma.apiKey.findUnique({
    where: { hash: hashApiKey(token) },
    select: {
      id: true,
      tenantId: true,
      name: true,
      prefix: true,
      scopes: true,
      isActive: true,
      expiresAt: true,
    },
  });

  if (!key) {
    return { ok: false, status: 401, reason: "That API key is not recognised." };
  }

  // The lookup was BY the hash, so the hash matches by construction and does
  // not need comparing. The visible prefix is compared anyway, and cheaply,
  // because it is the one part of the token the database could get wrong
  // without the hash column noticing — and because a future change that
  // starts looking keys up by prefix must not be able to introduce a partial
  // match silently.
  if (key.prefix !== parsed.prefix) {
    return { ok: false, status: 401, reason: "That API key is not recognised." };
  }

  if (!key.isActive) {
    return { ok: false, status: 401, reason: "That API key has been revoked." };
  }

  if (key.expiresAt && key.expiresAt.getTime() <= Date.now()) {
    return { ok: false, status: 401, reason: "That API key has expired." };
  }

  if (requiredScope && !key.scopes.includes(requiredScope)) {
    return {
      ok: false,
      status: 403,
      reason: `This key does not have the "${requiredScope}" scope.`,
    };
  }

  await prisma.apiKey.update({
    where: { id: key.id },
    data: { lastUsedAt: new Date() },
  });

  return {
    ok: true,
    identity: {
      keyId: key.id,
      tenantId: key.tenantId,
      name: key.name,
      scopes: key.scopes,
    },
  };
}
