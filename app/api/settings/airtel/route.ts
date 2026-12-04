import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { encryptCredential, isLegacyPlaintext } from "@/lib/credentials";

/**
 * The operator's Airtel Money credentials.
 *
 * The same rules as the M-Pesa ones, for the same reasons:
 *
 *   - the client id is an identifier, so it is stored as typed;
 *   - the client secret and the callback secret are credentials, so they
 *     are encrypted on the way in with APP_ENCRYPTION_KEY, bound to this
 *     tenant and column, and are never returned by any endpoint;
 *   - a blank field means "leave it alone", because re-typing a secret
 *     wrongly breaks payments.
 *
 * THE CALLBACK SECRET
 * -------------------
 * When it is set, an Airtel callback without a matching HMAC-SHA256 over
 * the body is refused. When it is not set, the callback cannot be
 * authenticated — and the platform says so in the console, because a
 * callback is a request to credit money and an unsigned one is a
 * stranger's word for it.
 *
 * Either way an Airtel payment is confirmed with Airtel before anything is
 * credited, so this setting is a second line of defence rather than the
 * only one.
 */

const ENVIRONMENTS = ["sandbox", "production"] as const;

export async function GET() {
  const auth = await apiPermission("manageSettings");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const tenant = await withTenant(session.tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: session.tenantId },
      select: {
        airtelEnvironment: true,
        airtelClientId: true,
        airtelClientSecret: true,
        airtelCallbackSecret: true,
      },
    }),
  );

  return json({
    environment: tenant?.airtelEnvironment ?? "sandbox",
    clientId: tenant?.airtelClientId ?? null,
    hasClientSecret: Boolean(tenant?.airtelClientSecret),
    hasCallbackSecret: Boolean(tenant?.airtelCallbackSecret),
    clientSecretInTheClear: isLegacyPlaintext(tenant?.airtelClientSecret),
    callbackSecretInTheClear: isLegacyPlaintext(tenant?.airtelCallbackSecret),
  });
}

export async function POST(req: Request) {
  const auth = await apiPermission("manageSettings");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;
  const tenantId = session.tenantId;

  const form = await req.formData();

  const rawEnvironment = String(form.get("environment") ?? "sandbox");
  const environment = (ENVIRONMENTS as readonly string[]).includes(rawEnvironment)
    ? rawEnvironment
    : "sandbox";

  const clientId = trimmed(form.get("clientId"));
  const clientSecret = trimmed(form.get("clientSecret"));
  const callbackSecret = trimmed(form.get("callbackSecret"));

  const existing = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { airtelClientSecret: true, airtelCallbackSecret: true },
    }),
  );

  const encryptedClientSecret =
    clientSecret !== null
      ? encryptCredential(tenantId, "airtel_client_secret", clientSecret)
      : existing?.airtelClientSecret ?? null;

  const encryptedCallbackSecret =
    callbackSecret !== null
      ? encryptCredential(tenantId, "airtel_callback_secret", callbackSecret)
      : existing?.airtelCallbackSecret ?? null;

  await withTenant(tenantId, (tx) =>
    tx.tenant.update({
      where: { id: tenantId },
      data: {
        airtelEnvironment: environment,
        airtelClientId: clientId,
        airtelClientSecret: encryptedClientSecret,
        airtelCallbackSecret: encryptedCallbackSecret,
      },
    }),
  );

  return json({
    ok: true,
    environment,
    clientId,
    hasClientSecret: Boolean(encryptedClientSecret),
    hasCallbackSecret: Boolean(encryptedCallbackSecret),
  });
}

function trimmed(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const out = value.trim();
  return out.length === 0 ? null : out;
}
