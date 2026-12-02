import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_CLOCK_SKEW_SECONDS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MobileSasaDeliveryStatus =
  | "Delivered"
  | "Failed"
  | "Rejected"
  | "Expired"
  | "Unreachable"
  | "Sent";

export interface MobileSasaDlrPayload {
  trackingId: string;
  status: MobileSasaDeliveryStatus;
  deliveryStatus?: string;
  deliveryTime?: string;
  reference?: string;
  cost?: string;
  dlr?: {
    tracking_id?: string;
    gateway?: string;
    description?: string;
    delivered_at?: string;
    delivery_code?: string;
  };
}

export function verifyMobileSasaSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
  nowMs = Date.now(),
): boolean {
  if (!signatureHeader || !secret) return false;

  const parts = Object.fromEntries(
    signatureHeader.split(",").map((part) => {
      const separator = part.indexOf("=");
      return separator < 0
        ? [part.trim(), ""]
        : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
    }),
  );
  const timestamp = parts.t;
  const supplied = parts.v1;

  if (!timestamp || !/^\d+$/.test(timestamp) || !supplied || !/^[a-f0-9]{64}$/i.test(supplied)) {
    return false;
  }

  const seconds = Number(timestamp);
  if (!Number.isSafeInteger(seconds) || Math.abs(nowMs / 1000 - seconds) > MAX_CLOCK_SKEW_SECONDS) {
    return false;
  }

  const expected = createHmac("sha256", secret)
    .update(timestamp + "." + rawBody, "utf8")
    .digest();
  const actual = Buffer.from(supplied, "hex");

  return actual.length === expected.length && timingSafeEqual(expected, actual);
}

export function parseMobileSasaDlr(value: unknown): MobileSasaDlrPayload | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const dlr = typeof data.dlr === "object" && data.dlr !== null
    ? (data.dlr as Record<string, unknown>)
    : undefined;
  const trackingId =
    (typeof data.trackingId === "string" && data.trackingId.trim()) ||
    (typeof dlr?.tracking_id === "string" && dlr.tracking_id.trim()) ||
    "";
  const status = normalizeStatus(data.status, data.deliveryStatus ?? dlr?.description);

  if (!trackingId || !status) return null;

  return {
    trackingId,
    status,
    ...(typeof data.deliveryStatus === "string" ? { deliveryStatus: data.deliveryStatus } : {}),
    ...(typeof data.deliveryTime === "string" ? { deliveryTime: data.deliveryTime } : {}),
    ...(typeof data.reference === "string" ? { reference: data.reference } : {}),
    ...(typeof data.cost === "string" ? { cost: data.cost } : {}),
    ...(dlr ? {
      dlr: {
        ...(typeof dlr.tracking_id === "string" ? { tracking_id: dlr.tracking_id } : {}),
        ...(typeof dlr.gateway === "string" ? { gateway: dlr.gateway } : {}),
        ...(typeof dlr.description === "string" ? { description: dlr.description } : {}),
        ...(typeof dlr.delivered_at === "string" ? { delivered_at: dlr.delivered_at } : {}),
        ...(typeof dlr.delivery_code === "string" ? { delivery_code: dlr.delivery_code } : {}),
      },
    } : {}),
  };
}

export function splitMobileSasaTrackingId(value: string): { tenantId: string; notificationId: string } | null {
  const separator = value.indexOf(":");
  if (separator < 0) return null;
  const tenantId = value.slice(0, separator);
  const notificationId = value.slice(separator + 1);
  if (!UUID.test(tenantId) || !UUID.test(notificationId)) return null;
  return { tenantId, notificationId };
}

export function mobileSasaDeliveryDate(value: string | undefined, now = new Date()): Date {
  if (!value) return now;
  // Mobile Sasa's deliveryTime is Nairobi local time without an offset.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? value.replace(" ", "T") + "+03:00"
    : value;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? now : parsed;
}

function normalizeStatus(
  statusValue: unknown,
  legacyValue: unknown,
): MobileSasaDeliveryStatus | null {
  if (typeof statusValue === "string") {
    const status = statusValue.trim();
    if (["Delivered", "Failed", "Rejected", "Expired", "Unreachable", "Sent"].includes(status)) {
      return status as MobileSasaDeliveryStatus;
    }
  }

  if (typeof legacyValue !== "string") return null;
  const legacy = legacyValue.trim().toLowerCase();
  if (["deliveredtoterminal", "delivrd", "delivered"].includes(legacy)) return "Delivered";
  if (legacy.includes("absentsubscriber")) return "Unreachable";
  if (legacy.includes("expired")) return "Expired";
  if (legacy.includes("blacklist") || legacy.includes("rejected")) return "Rejected";
  if (legacy === "sent" || legacy === "queued") return "Sent";
  if (legacy) return "Failed";
  return null;
}
