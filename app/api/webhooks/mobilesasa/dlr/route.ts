import { NextResponse } from "next/server";
import { withTenant } from "@/lib/db";
import {
  mobileSasaDeliveryDate,
  parseMobileSasaDlr,
  splitMobileSasaTrackingId,
  verifyMobileSasaSignature,
} from "@/lib/notifications/providers/mobile-sasa-dlr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.MOBILESASA_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "Mobile Sasa webhook verification is not configured." },
      { status: 503 },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: "Payload too large." }, { status: 413 });
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: "Payload too large." }, { status: 413 });
  }

  if (!verifyMobileSasaSignature(
    rawBody,
    request.headers.get("x-mobilesasa-signature"),
    secret,
  )) {
    return NextResponse.json({ ok: false, error: "Invalid Mobile Sasa signature." }, { status: 401 });
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON payload." }, { status: 400 });
  }

  const report = parseMobileSasaDlr(parsedBody);
  if (!report) {
    return NextResponse.json({ ok: false, error: "Invalid delivery report." }, { status: 400 });
  }

  const tracking = splitMobileSasaTrackingId(report.trackingId);
  if (!tracking) {
    return NextResponse.json({ ok: false, error: "Invalid tracking ID." }, { status: 400 });
  }

  try {
    const result = await withTenant(tracking.tenantId, async (tx) => {
      return tx.notification.updateMany({
        where: {
          id: tracking.notificationId,
          tenantId: tracking.tenantId,
          // Sent is interim. Once a final outcome is recorded, an older
          // or duplicate interim report must not overwrite it.
          OR: [
            { deliveryStatus: null },
            { deliveryStatus: "Sent" },
            { deliveryStatus: report.status },
          ],
        },
        data: {
          // A DLR proves the provider accepted the send, even if the original
          // HTTP response was lost and the dispatcher quarantined the row.
          status: "sent",
          ...(report.reference ? { providerRef: report.reference } : {}),
          deliveryStatus: report.status,
          deliveryStatusAt: mobileSasaDeliveryDate(
            report.deliveryTime ?? report.dlr?.delivered_at,
          ),
          deliveryError:
            report.status === "Delivered" || report.status === "Sent"
              ? null
              : report.deliveryStatus ?? report.dlr?.description ?? report.status,
          deliveryNetwork: report.dlr?.gateway ?? null,
          deliveryCost: report.cost ?? null,
        },
      });
    });

    // Unknown/old tracking IDs are acknowledged to prevent pointless
    // provider retries. A matching row is updated idempotently.
    return NextResponse.json({ ok: true, matched: result.count === 1 });
  } catch {
    // A transient database failure should be retried by Mobile Sasa.
    return NextResponse.json({ ok: false, error: "Temporary delivery-report processing failure." }, { status: 503 });
  }
}
