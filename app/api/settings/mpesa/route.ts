import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import {
  readMpesaSettings,
  saveMpesaSettings,
} from "@/lib/mpesa-settings";
import { isLegacyPlaintext } from "@/lib/credentials";

/**
 * The operator's M-Pesa account.
 *
 * ONE ACCOUNT, ONE PAYBILL.
 *
 * The operator's own Daraja setup, in the order Safaricom's portal shows
 * it: the till or paybill number, the consumer key and secret, the
 * passkey, the initiator credentials, the nominated phone number and the
 * API version.
 *
 * The hotspot products and the fixed products pay into the SAME number.
 * There was never more than one Daraja account behind an operator's
 * business, and a settings page that asked for it twice was a page that
 * asked for something that does not exist.
 *
 * THE SECRETS ARE WRITE-ONLY
 *
 * The consumer secret, the passkey and the initiator password are
 * encrypted on the way in with APP_ENCRYPTION_KEY, bound to this tenant
 * and this field, and they are never returned by any endpoint. A blank
 * field means "leave the stored one alone", because re-typing a secret
 * wrongly breaks the operator's payments and a form that shows eight dots
 * cannot be checked.
 */

export async function GET() {
  const auth = await apiPermission("manageSettings");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  const session = auth.session;

  const [view, tenant] = await Promise.all([
    readMpesaSettings(session.tenantId),
    withTenant(session.tenantId, (tx) =>
      tx.tenant.findUnique({
        where: { id: session.tenantId },
        select: { mpesaConsumerSecret: true, mpesaPasskey: true },
      }),
    ),
  ]);

  return json({
    ...view,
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

  const text = (name: string): string => {
    const value = form.get(name);
    return typeof value === "string" ? value.trim() : "";
  };

  await saveMpesaSettings(session.tenantId, {
    environment: text("environment"),
    accountType: text("accountType"),
    paybill: text("paybill"),
    headOfficeShortCode: text("headOfficeShortCode"),
    storeShortCode: text("storeShortCode"),
    storeTillNumber: text("storeTillNumber"),
    consumerKey: text("consumerKey"),
    consumerSecret: text("consumerSecret"),
    passkey: text("passkey"),
    initiatorUsername: text("initiatorUsername"),
    initiatorPassword: text("initiatorPassword"),
    nominatedPhoneNumber: text("nominatedPhoneNumber"),
    apiVersion: text("apiVersion"),
    autoRegisterCallback: form.get("autoRegisterCallback") === "on",
  });

  await audit(
    auditContext(session, req),
    "settings.mpesa_updated",
    "tenant",
    session.tenantId,
    {
      after: {
        environment: text("environment"),
        accountType: text("accountType"),
        // The number itself is not a secret and is useful in an audit
        // trail — it is how an operator proves which till was live. The
        // secrets are not recorded, only whether they were set.
        paybill: text("paybill"),
        hasConsumerSecret: text("consumerSecret").length > 0,
        hasPasskey: text("passkey").length > 0,
        hasInitiatorPassword: text("initiatorPassword").length > 0,
      },
    },
  );

  return json({ ok: true });
}
