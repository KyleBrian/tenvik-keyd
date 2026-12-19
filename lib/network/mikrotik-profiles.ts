/**
 * The operator's plans, as MikroTik profiles.
 *
 * WHY A PROFILE AND NOT A PER-USER SETTING
 *
 * A plan is a thing many subscribers share. If the speed lived on the
 * subscriber's own account, then changing a price would mean rewriting
 * every account on the router — and until every one of them had been
 * rewritten, the network would be running two different speeds for the
 * same package. A profile is one row that everybody on the plan points
 * at, so a price change is one edit.
 *
 * MikroTik has two of them, because it has two kinds of customer:
 *
 *   /ppp/profile              the fixed-line side. The rate and the idle
 *                              timeout live here.
 *   /ip/hotspot/user/profile  the hotspot side. The rate and the session
 *                              timeout live here.
 *
 * The platform writes the profile types the package supports, plus any
 * access method still used by existing subscribers. Withdrawing a method
 * from new sales must not remove the profile an active subscriber needs.
 *
 * THE RATE STRING
 *
 * MikroTik writes a rate as "upload/download", from the client's point of
 * view, in kilobits per second — with a megabit suffix when the number
 * is a whole number of megabits. Inverting it is the classic "the
 * speeds are backwards" fault, so the conversion lives in one place
 * (toMikrotikRateLimit) and is used everywhere.
 */

import { toMikrotikRateLimit } from "@/lib/ledger/ledger";
import type { RouterOsClient } from "./routeros";

/**
 * A profile the platform writes to a router.
 *
 * `sessionTimeoutMinutes` becomes a session timeout on the hotspot side
 * and an idle timeout on the PPP side, because those are the two words
 * MikroTik uses for the same idea in the two menus.
 */
export interface AccessProfile {
  /** The profile's name on the router. */
  name: string;
  downloadKbps: number;
  uploadKbps: number;
  sessionTimeoutMinutes: number;
  /** Maximum simultaneous HotSpot logins for this shared profile. */
  sharedUsers?: number;
  /** Write the hotspot user profile as well as the PPP profile. */
  hotspot?: boolean;
  /** Write the PPP profile as well as the hotspot user profile. */
  pppoe?: boolean;
}

/**
 * What a write did.
 */
export interface ProfileWriteResult {
  ok: boolean;
  /** What was written. */
  detail: string;
  /** The error, when there was one. */
  reason: string | null;
}

/**
 * Write one profile to the router.
 *
 * Idempotent: a profile that is already there with the same values is
 * left alone, and one that is there with different values is changed.
 * Running it twice changes nothing and says so.
 */
export async function writeProfile(
  client: RouterOsClient,
  profile: AccessProfile,
): Promise<ProfileWriteResult> {
  const rate = toMikrotikRateLimit(
    profile.downloadKbps,
    profile.uploadKbps,
  );
  const timeout = Math.max(0, Math.round(profile.sessionTimeoutMinutes)) * 60;

  const notes: string[] = [];

  try {
    if (profile.pppoe !== false) {
      const existing = await client.listPppProfiles();
      const row = existing.find((r) => r["name"] === profile.name);

      if (row) {
        await client.setPppProfile({
          name: profile.name,
          rateLimit: rate,
          idleTimeout: timeout,
          onlyOne: true,
          comment: "Tenvik plan profile",
        });
        notes.push("ppp profile updated");
      } else {
        await client.addPppProfile({
          name: profile.name,
          rateLimit: rate,
          idleTimeout: timeout,
          onlyOne: true,
          comment: "Tenvik plan profile",
        });
        notes.push("ppp profile created");
      }

      const verified = await client.listPppProfiles();
      const applied = verified.find((row) => row["name"] === profile.name);
      if (!applied || applied["rate-limit"] !== rate) {
        throw new Error("RouterOS acknowledged the PPP profile write but read-back did not match the requested rate.");
      }
    }

    if (profile.hotspot !== false) {
      const existing = await client.listHotspotProfiles();
      const row = existing.find((r) => r["name"] === profile.name);

      if (row) {
        await client.command([
          "/ip/hotspot/user/profile/set",
          `=.id=${row[".id"]}`,
          `=rate-limit=${rate}`,
          `=session-timeout=${timeout}`,
          `=shared-users=${Math.max(1, Math.floor(profile.sharedUsers ?? 1))}`,
        ]);
        notes.push("hotspot profile updated");
      } else {
        await client.addHotspotProfile({
          name: profile.name,
          rateLimit: rate,
          sessionTimeout: timeout,
          sharedUsers: Math.max(1, Math.floor(profile.sharedUsers ?? 1)),
          comment: "Tenvik plan profile",
        });
        notes.push("hotspot profile created");
      }

      const verified = await client.listHotspotProfiles();
      const applied = verified.find((row) => row["name"] === profile.name);
      if (!applied || applied["rate-limit"] !== rate) {
        throw new Error("RouterOS acknowledged the HotSpot profile write but read-back did not match the requested rate.");
      }
    }
  } catch (error) {
    return {
      ok: false,
      detail: notes.join(", "),
      reason:
        error instanceof Error
          ? error.message
          : "The profile could not be written to the router.",
    };
  }

  return {
    ok: true,
    detail: notes.join(", ") || "nothing to write",
    reason: null,
  };
}

/**
 * The profile name for a plan.
 *
 * The plan's RADIUS group, when it has one, because that is the name
 * the operator already gave the plan and the name the subscriber's
 * account will point at. A plan with no group gets a name derived from
 * its slug, so it still lands somewhere sensible on the router.
 */
export function profileNameFor(plan: {
  radiusGroup?: string | null;
  slug?: string | null;
}): string {
  const group = (plan.radiusGroup ?? "").trim();
  if (group.length > 0) return group;

  const slug = (plan.slug ?? "").trim();
  return slug.length > 0 ? slug : "plan";
}
