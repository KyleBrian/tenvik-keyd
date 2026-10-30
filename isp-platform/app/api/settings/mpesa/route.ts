import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import {
  encryptCredential,
  isLegacyPlaintext,
} from "@/lib/credentials";

/**
 * The operator's M-Pesa Daraja credentials.
 *
 * There was no writer for these. The schema had the columns, four places
 * read them, and nothing could set them — so an operator had to type them
 * straight into the database with psql. That is not a supportable way to
 * hand a payment gateway its credentials, and it is the reason the settings
 * page used to claim the credentials were encrypted when they were not:
 * nothing encrypted them, so the honest claim would have been "stored in the
 * clear".
 *
 * The consumer secret and the passkey are encrypted on the way in with
 * APP_ENCRYPTION_KEY, bound to this tenant and column. The consumer key is
 * an identifier rather than a credential, so it is stored as typed.
 *
 * They are never returned. The GET reports whether a credential is set and
 * whether it is still in the clear, which is what an operator needs, and
 * there is no endpoint that will hand the value back.
 *
 * A blank field means "leave it alone". The secret cannot be read back, so
 * an empty input is the only sensible way to edit the shortcode without
 * re-typing the secret — and re-typing it wrongly would break payments.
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
        mpesaEnvironment: true,
        mpesaShortCode: true,
        mpesaConsumerKey: true,
        mpesaConsumerSecret: true,
        mpesaPasskey: true,
      },
    }),
  );

  return json({
    environment: tenant?.mpesaEnvironment ?? "sandbox",
    shortCode: tenant?.mpesaShortCode ?? null,
    consumerKey: tenant?.mpesaConsumerKey ?? null,
    hasConsumerSecret: Boolean(tenant?.mpesaConsumerSecret),
    hasPasskey: Boolean(tenant?.mpesaPasskey),
    // A credential that is still in the clear is reported as such. The
    // operator is told the truth about their own deployment rather than
    // being shown a green tick over a plaintext secret.
    consumerSecretInTheClear: isLegacyPlaintext(tenant?.mpesaConsumerSecret),
    passkeyInTheClear: isLegacyPlaintext(tenant?.mpesaPasskey),
  });
}

export async function POST(req: Request) {
  const auth = await apiPermission("manageSettings");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const form = await req.formData();
  const tenantId = session.tenantId;

  const rawEnvironment = String(form.get("environment") ?? "sandbox");
  const environment = (ENVIRONMENTS as readonly string[]).includes(rawEnvironment)
    ? rawEnvironment
    : "sandbox";

  const shortCode = trimmed(form.get("shortCode"));
  const consumerKey = trimmed(form.get("consumerKey"));
  const consumerSecret = trimmed(form.get("consumerSecret"));
  const passkey = trimmed(form.get("passkey"));

  // The shortcode and the consumer key are plain values, so an empty field
  // clears them. The secret and the passkey are write-only, so an empty
  // field means "not supplied" and the stored value is left alone.
  const existing = await withTenant(tenantId, (tx) =>
    tx.tenant.findUnique({
      where: { id: tenantId },
      select: { mpesaConsumerSecret: true, mpesaPasskey: true },
    }),
  );

  const encryptedSecret =
    consumerSecret !== null
      ? encryptCredential(tenantId, "mpesa_consumer_secret", consumerSecret)
      : existing?.mpesaConsumerSecret ?? null;

  const encryptedPasskey =
    passkey !== null
      ? encryptCredential(tenantId, "mpesa_passkey", passkey)
      : existing?.mpesaPasskey ?? null;

  await withTenant(tenantId, (tx) =>
    tx.tenant.update({
      where: { id: tenantId },
      data: {
        mpesaEnvironment: environment,
        mpesaShortCode: shortCode,
        mpesaConsumerKey: consumerKey,
        mpesaConsumerSecret: encryptedSecret,
        mpesaPasskey: encryptedPasskey,
      },
    }),
  );

  return json({
    ok: true,
    environment,
    shortCode,
    consumerKey,
    hasConsumerSecret: Boolean(encryptedSecret),
    hasPasskey: Boolean(encryptedPasskey),
  });
}

function trimmed(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string") return null;
  const out = value.trim();
  return out.length === 0 ? null : out;
}
