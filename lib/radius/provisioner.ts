/**
 * RADIUS projection.
 *
 * Billing state is projected into the standard FreeRADIUS reply attributes.
 * The FreeRADIUS schema is used unmodified, so an operator can drop back to
 * stock FreeRADIUS at any time — the platform adds rows, it does not
 * redefine the protocol.
 *
 * Two traps are handled here rather than at the call site:
 *
 *   - MikroTik's `Mikrotik-Rate-Limit` is "rx/tx" where rx is the client's
 *     UPLOAD and tx is the client's DOWNLOAD. Inverting that is the most
 *     common cause of "the speeds are backwards" reports.
 *   - RouterOS stores `Acct-Session-Id` as uppercase hex with a 0x prefix.
 *     A CoA sent in that format is silently rejected, so session ids are
 *     normalised before they go out.
 */

import { toMikrotikRateLimit } from "@/lib/ledger/ledger";
import { profileNameFor } from "@/lib/network/mikrotik-profiles";

export type RadiusVendor = "mikrotik" | "wISPr" | "cisco";

export interface PlanAttributes {
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes?: bigint | null;
  /** Hard cumulative HotSpot traffic limit; distinct from fair-use dataCapBytes. */
  hotspotDataLimitBytes?: bigint | null;
  accessType?: "hotspot" | "pppoe";
  /** RouterOS HotSpot/PPP profile name to apply through Mikrotik-Group. */
  mikrotikProfile?: string | null;
  maxDevices?: number;
}

export interface RadiusAttribute {
  attribute: string;
  value: string;
}

/**
 * The one authoritative projection of a subscription's plan into a NAS reply.
 * Keep the live writer, provisioning record and read-back verifier on this
 * same projection so a policy cannot be recorded as applied without being sent.
 */
export function projectSubscriptionPlanToAttributes(plan: {
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes: bigint;
  hotspotDataLimitBytes: bigint;
  radiusVendor: string;
  radiusGroup: string | null;
  slug: string;
  maxDevices: number;
}, accessType: "hotspot" | "pppoe"): RadiusAttribute[] {
  const vendor =
    plan.radiusVendor === "cisco"
      ? "cisco"
      : plan.radiusVendor === "wISPr"
        ? "wISPr"
        : "mikrotik";

  return projectPlanToAttributes(
    {
      downloadKbps: plan.downloadKbps,
      uploadKbps: plan.uploadKbps,
      dataCapBytes: plan.dataCapBytes,
      hotspotDataLimitBytes: plan.hotspotDataLimitBytes,
      accessType,
      mikrotikProfile: profileNameFor(plan),
      maxDevices: plan.maxDevices,
    },
    vendor,
  );
}

/**
 * The RADIUS attributes for a plan, per vendor.
 *
 * WISPr attributes carry bits per second, which is what the FreeRADIUS
 * dictionary expects. MikroTik carries a rate string. Cisco carries a QoS
 * group description.
 */
export function projectPlanToAttributes(
  plan: PlanAttributes,
  vendor: RadiusVendor = "mikrotik",
): RadiusAttribute[] {
  const normalised: RadiusVendor =
    vendor.toLowerCase() === "wispr" ? "wISPr" : vendor;

  const down = Math.max(0, Math.floor(plan.downloadKbps || 0));
  const up = Math.max(0, Math.floor(plan.uploadKbps || 0));

  const interim: RadiusAttribute = { attribute: "Acct-Interim-Interval", value: "300" };

  switch (normalised) {
    case "wISPr":
      return [
        { attribute: "WISPr-Bandwidth-Max-Down", value: String(down * 1000) },
        { attribute: "WISPr-Bandwidth-Max-Up", value: String(up * 1000) },
        interim,
      ];
    case "cisco":
      return [
        {
          attribute: "Cisco-AVPair-Attribute-Desc",
          value: `qos-group=ISP-DOWN-${down * 1000}-ISP-UP-${up * 1000}`,
        },
        interim,
      ];
    case "mikrotik":
    default:
      return [
        ...(plan.mikrotikProfile
          ? [{ attribute: "Mikrotik-Group", value: plan.mikrotikProfile }]
          : []),
        {
          attribute: "Mikrotik-Rate-Limit",
          value: toMikrotikRateLimit(down, up),
        },
        ...(plan.accessType === "hotspot" && (plan.maxDevices ?? 0) > 0
          ? [{ attribute: "Port-Limit", value: String(Math.floor(plan.maxDevices!)) }]
          : []),
        ...(plan.accessType === "hotspot" &&
        (plan.hotspotDataLimitBytes ?? 0n) > 0n
          ? [
              {
                attribute: "Mikrotik-Total-Limit",
                value: (
                  (plan.hotspotDataLimitBytes ?? 0n) % 4_294_967_296n
                ).toString(),
              },
              ...((plan.hotspotDataLimitBytes ?? 0n) >= 4_294_967_296n
                ? [{
                    attribute: "Mikrotik-Total-Limit-Gigawords",
                    value: (
                      (plan.hotspotDataLimitBytes ?? 0n) / 4_294_967_296n
                    ).toString(),
                  }]
                : []),
            ]
          : []),
        interim,
      ];
  }
}

/**
 * Normalise a session id for CoA.
 *
 * RouterOS reports it as uppercase hex with a 0x prefix; the CoA packet
 * wants lowercase without the prefix. CoA sent in the stored format is
 * silently dropped, which looks exactly like "the router ignored my CoA".
 */
export function normalizeSessionId(sessionId: string): string {
  return sessionId
    .trim()
    .toLowerCase()
    .replace(/^0x/, "")
    .replace(/[^0-9a-f]/g, "");
}

/**
 * Fair-use policy attributes.
 *
 * A cap that has been exceeded reduces the speed rather than cutting the
 * session. Rejecting at authorisation would leave an already-connected
 * customer untouched until they happened to reconnect, which is the wrong
 * mechanism for fair use — the reduction has to be pushed with CoA.
 */
export function fupThrottle(
  usedBytes: bigint,
  capBytes: bigint,
  throttleKbps: number,
): RadiusAttribute[] {
  // No cap configured means no throttling. A zero cap is "unlimited", not
  // "already exceeded".
  if (capBytes <= 0n) return [];
  if (usedBytes <= capBytes) return [];

  const rate = toMikrotikRateLimit(throttleKbps, throttleKbps);
  return [{ attribute: "Mikrotik-Rate-Limit", value: rate }];
}

/**
 * The RADIUS group a subscriber is placed in.
 *
 * Trials get their own group so the restricted speed and data cap are
 * enforced by the RADIUS profile itself, not by application logic that a
 * customer can route around.
 */
export function radiusGroupFor(
  planGroup: string | null | undefined,
  isTrial: boolean,
): string {
  if (!planGroup) return isTrial ? "trial" : "default";
  return isTrial ? `trial-${planGroup}` : planGroup;
}

/**
 * Attributes for a disconnect request.
 *
 * MikroTik needs `/radius incoming set accept=yes` and UDP 3799 open
 * (RFC 5176). RouterOS does not support Packet of Disconnect at all — only
 * Disconnect-Message, which is a different packet type.
 */
export function disconnectAttributes(sessionId: string): RadiusAttribute[] {
  return [
    { attribute: "Acct-Session-Id", value: normalizeSessionId(sessionId) },
  ];
}
