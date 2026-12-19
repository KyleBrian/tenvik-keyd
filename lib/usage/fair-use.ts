/**
 * The fair-use board.
 *
 * WHAT AN OPERATOR ASKS OF THE USAGE SCREEN
 *
 * Three questions, in this order:
 *
 *   "Who is close to their cap?"
 *   "Who has been throttled, and why?"
 *   "What did the throttle actually do?"
 *
 * The board answers the first two; the throttle log answers the third. They
 * are read from the same rows, because a figure computed twice can disagree
 * with itself and an operator who is told two different things about the
 * same subscriber will believe neither.
 *
 * THE POLICY IS NOT REIMPLEMENTED HERE
 *
 * `lib/usage/fup.ts` decides what happens when a cap is crossed, and the
 * enforcement job acts on that decision. This module calls `evaluateFup` and
 * `throttleKbpsFor` rather than re-deriving "used > cap" — so the rate the
 * screen shows is the rate the job would push to the router, and the state
 * the screen shows is the state the job would act on.
 *
 * AN UNMEASURED PERIOD IS NOT AN EMPTY ONE
 *
 * A subscriber whose current period has no rollup has NOT used nothing —
 * they have not been measured. In a table of figures the two look the same,
 * and only one of them is a fact an operator can act on. So `usedBytes` is
 * null when the period has no rollup, and the board says "not measured"
 * rather than printing a zero that reads like a reading.
 *
 * WHICH SUBSCRIPTIONS THE BOARD COVERS
 *
 * The active and grace subscriptions — the same set the enforcement job
 * checks. A suspended subscriber is not on the network and is not burning
 * allowance, so it is not "close to its cap"; it is on the throttle log if a
 * throttle was pushed to it before it was suspended.
 *
 * WHAT A THROTTLE RECORD IS
 *
 * `fair_use_enforcement_states.attributes` holds the last attribute set
 * successfully applied by the fair-use worker. The subscriber's
 * `radius_provisions` row remains the next-login Access-Accept projection;
 * a live-session CoA must not overwrite that profile.
 */

import { withTenant } from "@/lib/db";
import { readFairUseSettings } from "@/lib/settings";
import { accountingSourceForSubscription } from "@/lib/network/access-policy";
import { resolveRadiusTarget } from "@/lib/radius/database";
import {
  capBytesForPlan,
  evaluateFup,
  resolveFairUsePolicy,
  isUsageMeasurementFresh,
  throttleRatesFor,
  usedBytesForPeriod,
  vendorOf,
} from "@/lib/usage/fup";
import {
  projectPlanToAttributes,
  type RadiusAttribute,
} from "@/lib/radius/provisioner";
import { Prisma } from "@prisma/client";
import { loadUsageMeasurementState } from "./measurement";

// ---------------------------------------------------------------------------
// The shapes
// ---------------------------------------------------------------------------

/**
 * What the fair-use policy decided about a subscriber.
 *
 * "unlimited" and "unmeasured" are not decisions — they are the absence of
 * one, and they are kept apart from each other because they call for
 * different work: an unlimited subscriber has nothing to watch, an
 * unmeasured one has a cap nobody has checked.
 */
export type FupState =
  | "within"
  | "over"
  | "throttled"
  | "unlimited"
  | "unmeasured";

/** A throttle that was pushed to a subscriber's NAS. */
export interface ThrottleRecord {
  subscriptionId: string;
  username: string;
  customerName: string;
  accountNumber: string;
  planName: string;
  /**
   * The session the CoA addressed.
   *
   * The platform does not store the session id the CoA packet carried — it
   * records the rate and the time — so this is the session the session log
   * held at that moment, and it is null when the log holds none.
   */
  sessionKey: string | null;
  accessType: string | null;
  ipAddress: string | null;
  /** Download rate applied, in kbps. Null when the record does not say. */
  kbps: number | null;
  /** Upload rate applied, in kbps. Null when the record does not say. */
  uploadKbps: number | null;
  /** The attribute list as it was recorded. */
  attributes: RadiusAttribute[];
  /** When it was applied. */
  appliedAt: Date;
}

/** One subscriber, measured against their plan's cap. */
export interface FairUseRow {
  subscriptionId: string;
  username: string;
  accountingSource: "radius" | "routeros" | "unknown";
  customerName: string;
  accountNumber: string;
  planId: string;
  planName: string;
  status: string;
  isTrial: boolean;
  periodStart: Date;
  periodEnd: Date;
  /** Null when the current period has not been metered. */
  usedBytes: bigint | null;
  /** Whether the current-period total is estimated, directly observed, or awaiting its first rollup. */
  measurementQuality: "estimated" | "observed" | "pending" | "unmeasured";
  /** A live session is blocked from a new FUP decision until its counters reconcile. */
  enforcementPaused: boolean;
  /** Why current measurement or source confidence is limited. */
  measurementIssue: "source_unresolved" | "source_unavailable" | "no_live_sample" | "sample_stale" | "router_poll_unhealthy" | "no_current_period_sample" | null;
  /** Zero means the plan has no cap. */
  capBytes: bigint;
  /** What is left of the allowance. Negative when the subscriber is over. */
  remainingBytes: bigint | null;
  /** How far over the cap the subscriber is. Zero when not over. */
  overBytes: bigint | null;
  /** Percentage of the cap used. Null when there is no cap. */
  percent: number | null;
  /** The policy's download throttle, bounded by the purchased download rate. */
  throttleKbps: number;
  throttleDownloadKbps: number;
  throttleUploadKbps: number;
  /** The effective action after package and access-type policy are applied. */
  policyAction: "none" | "throttle" | "monitor_only";
  state: FupState;
  /** The policy's own words, for the row. */
  reason: string;
  /** Whether a live session's accounting samples are recent enough to enforce. */
  measurementFresh: boolean;
  /** The throttle that was pushed, when there was one. */
  throttle: ThrottleRecord | null;
}

/** The counts the page's figures are read from. */
export interface FairUseSummary {
  /** Every subscription on the board. */
  subscribers: number;
  /** The ones whose plan has a cap. */
  capped: number;
  /** The ones whose plan has no cap. */
  unlimited: number;
  /** The capped ones whose current period has been metered. */
  measured: number;
  /** The capped ones whose current period has not been metered. */
  unmeasured: number;
  within: number;
  over: number;
  throttled: number;
  /** The metered bytes over the whole board. */
  usedBytes: bigint;
  /** The allowance of the capped subscribers, together. */
  capBytes: bigint;
}

/** One plan, with the subscribers on it and what they are worth. */
export interface PlanUsageRow {
  planId: string;
  planName: string;
  priceMinor: bigint;
  /** Every subscription on the plan that is on the board. */
  subscribers: number;
  /** The ones that are paying. A trial is free. */
  paying: number;
  /** The ones that are on a trial. */
  trials: number;
  /** The metered bytes over the current period. */
  usedBytes: bigint;
  /** The subscribers whose current period has been metered. */
  measured: number;
  /** The allowance of the subscribers on this plan, together. */
  capBytes: bigint;
  /** What the paying subscribers are worth in a month. */
  revenueMinor: bigint;
}

export interface FairUseBoard {
  rows: FairUseRow[];
  summary: FairUseSummary;
  plans: PlanUsageRow[];
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

/**
 * The operator's house throttle rate.
 *
 * The enforcement job reads FUP_THROTTLE_KBPS, and the board reads it too,
 * so that the rate on the screen is the rate the job would push. An
 * override that is not a positive whole number is ignored, exactly as the
 * job ignores it.
 */
function throttleOverride(): number | null {
  const raw = process.env.FUP_THROTTLE_KBPS;
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * The attribute list as a list of attributes.
 *
 * The column is JSON, because the projection is a list of RADIUS attributes
 * whose shape depends on the vendor's dialect. A row that holds something
 * else is treated as holding nothing rather than being trusted.
 */
function asAttributes(value: Prisma.JsonValue | null): RadiusAttribute[] {
  if (!Array.isArray(value)) return [];

  const out: RadiusAttribute[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }
    const attribute = (item as { attribute?: unknown }).attribute;
    const attributeValue = (item as { value?: unknown }).value;
    if (typeof attribute !== "string" || typeof attributeValue !== "string") {
      continue;
    }
    out.push({ attribute, value: attributeValue });
  }
  return out;
}

/** Do two attribute lists say the same thing? */
function sameAttributes(
  a: readonly RadiusAttribute[],
  b: readonly RadiusAttribute[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (item, index) =>
      item.attribute === b[index]?.attribute && item.value === b[index]?.value,
  );
}

/**
 * Is this attribute list the subscriber's plan rate, or something else?
 *
 * The plan's own projection is written when the service is provisioned and
 * when it is released; the throttle is written when the cap is enforced.
 * Anything that is not the plan rate is a throttle.
 */
function isThrottleRecord(
  attributes: readonly RadiusAttribute[],
  plan: { downloadKbps: number; uploadKbps: number; radiusVendor: string },
): boolean {
  if (attributes.length === 0) return false;
  // Local-auth MikroTik enforcement uses a managed RouterOS simple queue,
  // not a RADIUS rate attribute. The marker is written to enforcement state
  // so the fair-use board and throttle log can report the actual queue rates.
  if (attributes.some((item) =>
    item.attribute === "Tenvik-Local-Queue" ||
    item.attribute === "Tenvik-Connector-Queue"
  )) {
    return true;
  }

  const projection = projectPlanToAttributes(
    {
      downloadKbps: plan.downloadKbps,
      uploadKbps: plan.uploadKbps,
    },
    vendorOf(plan),
  );

  return !sameAttributes(attributes, projection);
}

/**
 * The speed a recorded attribute list says.
 *
 * The three dialects say it in three ways. This helper reads the download
 * direction; the upload direction is parsed separately. Null when the list does not carry a rate at all — which
 * is not the same as a speed of zero.
 */
export function throttleKbpsFromAttributes(
  attributes: readonly RadiusAttribute[],
): number | null {
  for (const item of attributes) {
    if (item.attribute === "Tenvik-Local-Queue" || item.attribute === "Tenvik-Connector-Queue") {
      const rawDownload = item.value.split("/")[0] ?? item.value;
      const kbps = Number.parseInt(rawDownload, 10);
      if (Number.isFinite(kbps) && kbps > 0) return kbps;
      continue;
    }

    if (item.attribute === "Mikrotik-Rate-Limit") {
      // "rx/tx", where rx is the client's upload and tx its download.
      const parts = item.value.split("/");
      const download = parts[1] ?? parts[0];
      if (!download) continue;
      const kbps = parseMikrotikRate(download);
      if (kbps !== null) return kbps;
      continue;
    }

    if (item.attribute === "WISPr-Bandwidth-Max-Down") {
      const bps = Number.parseInt(item.value, 10);
      if (Number.isFinite(bps) && bps > 0) return Math.floor(bps / 1000);
      continue;
    }

    if (item.attribute === "Cisco-AVPair-Attribute-Desc") {
      const match = /ISP-DOWN-(\d+)-ISP-UP-(\d+)/.exec(item.value);
      if (!match) continue;
      const bps = Number.parseInt(match[1] ?? "", 10);
      if (Number.isFinite(bps) && bps > 0) return Math.floor(bps / 1000);
      continue;
    }
  }

  return null;
}

/** Read the upload direction from the last applied vendor or local queue attributes. */
export function throttleUploadKbpsFromAttributes(
  attributes: readonly RadiusAttribute[],
): number | null {
  for (const item of attributes) {
    if (item.attribute === "Tenvik-Local-Queue" || item.attribute === "Tenvik-Connector-Queue") {
      const rawUpload = item.value.split("/")[1] ?? item.value;
      const kbps = Number.parseInt(rawUpload, 10);
      if (Number.isFinite(kbps) && kbps > 0) return kbps;
      continue;
    }
    if (item.attribute === "Mikrotik-Rate-Limit") {
      const rawUpload = item.value.split("/")[0];
      if (!rawUpload) continue;
      const kbps = parseMikrotikRate(rawUpload);
      if (kbps !== null) return kbps;
      continue;
    }
    if (item.attribute === "WISPr-Bandwidth-Max-Up") {
      const bps = Number.parseInt(item.value, 10);
      if (Number.isFinite(bps) && bps > 0) return Math.floor(bps / 1000);
      continue;
    }
    if (item.attribute === "Cisco-AVPair-Attribute-Desc") {
      const match = /ISP-DOWN-(\d+)-ISP-UP-(\d+)/.exec(item.value);
      if (!match) continue;
      const bps = Number.parseInt(match[2] ?? "", 10);
      if (Number.isFinite(bps) && bps > 0) return Math.floor(bps / 1000);
    }
  }
  return null;
}

/** "2M" is 2048 kilobits, "512k" is 512. */
function parseMikrotikRate(value: string): number | null {
  const match = /^(\d+)([kKmM]?)$/.exec(value.trim());
  if (!match) return null;

  const amount = Number.parseInt(match[1] ?? "", 10);
  if (!Number.isFinite(amount)) return null;

  const unit = (match[2] ?? "").toLowerCase();
  return unit === "m" ? amount * 1000 : amount;
}

/**
 * The board, the summary and the plan breakdown, read together.
 *
 * One transaction, so the figures on the page are read from the same
 * moment: an operator comparing "four over their cap" with the plan table
 * below it is looking at one set of rows, not two.
 */
export async function loadFairUseBoard(tenantId: string): Promise<FairUseBoard> {
  const override = throttleOverride();
  const tenantFairUse = await readFairUseSettings(tenantId);
  let radiusAvailable = false;
  let sourceResolutionAvailable = false;
  let sharedRadius = false;
  try {
    const radiusTarget = await resolveRadiusTarget(tenantId);
    radiusAvailable = Boolean(radiusTarget.url);
    sourceResolutionAvailable = true;
    sharedRadius = radiusTarget.shared;
  } catch {
    // A source that cannot be resolved is not safe to describe as fresh.
  }

  return withTenant(tenantId, async (tx) => {
    const subscriptions = await tx.subscription.findMany({
      where: { status: { in: ["active", "grace"] } },
      orderBy: { radiusUsername: "asc" },
      include: {
        customer: { select: { fullName: true, accountNumber: true } },
        plan: {
          select: {
            id: true,
            name: true,
            priceMinor: true,
            dataCapBytes: true,
            downloadKbps: true,
            uploadKbps: true,
            radiusVendor: true,
            fairUseEnabled: true,
            fairUseAccess: true,
            fairUseAction: true,
            fairUseThrottleKbps: true,
            onlineTimeLimitSeconds: true,
          },
        },
        fairUseEnforcementState: {
          select: { attributes: true, appliedAt: true, state: true, lastError: true },
        },
        radiusProvision: { select: { accountingSource: true } },
      },
    });

    const ids = subscriptions.map((s) => s.id);

    // The rollups for the board's subscriptions. Only the counters and the
    // period are read: the policy works on octets, and the rest of the row
    // would be noise.
    const rollups =
      ids.length === 0
        ? []
        : await tx.usageRollup.findMany({
            where: { subscriptionId: { in: ids } },
            select: {
              subscriptionId: true,
              inputOctets: true,
              outputOctets: true,
              periodStart: true,
              estimated: true,
              incomplete: true,
            },
          });

    const sourceFor = (subscription: (typeof subscriptions)[number]) =>
      accountingSourceForSubscription({
        requestedAuthority: subscription.authAuthority as "automatic" | "freeradius" | "router_local",
        accessType: subscription.accessType === "hotspot" ? "hotspot" : "pppoe",
        onlineTimeLimitSeconds: subscription.plan.onlineTimeLimitSeconds,
        radiusAvailable,
        assignedNasDeviceId: subscription.nasDeviceId,
        resolvedAccountingSource: subscription.radiusProvision?.accountingSource === "radius" || subscription.radiusProvision?.accountingSource === "routeros"
          ? subscription.radiusProvision.accountingSource
          : null,
      });
    const radiusSubscriptions = subscriptions.filter((subscription) => sourceFor(subscription) === "radius");
    const localSubscriptions = subscriptions.filter((subscription) => sourceFor(subscription) === "routeros");
    const localUsernames = localSubscriptions.map((subscription) => subscription.radiusUsername);

    const [radiusMeasurements, localMeasurements, activeSessions] = await Promise.all([
      radiusSubscriptions.length > 0
        ? loadUsageMeasurementState(tx, {
            tenantId,
            source: "radius",
            sharedRadius,
            requests: radiusSubscriptions.map((subscription) => ({
              username: subscription.radiusUsername,
              periodStart: subscription.currentPeriodStart,
            })),
          })
        : Promise.resolve(new Map()),
      localSubscriptions.length > 0
        ? loadUsageMeasurementState(tx, {
            tenantId,
            source: "routeros",
            sharedRadius: false,
            requests: localSubscriptions.map((subscription) => ({
              username: subscription.radiusUsername,
              periodStart: subscription.currentPeriodStart,
            })),
          })
        : Promise.resolve(new Map()),
      localUsernames.length > 0
        ? tx.networkSessionLog.findMany({
            where: {
              tenantId,
              username: { in: localUsernames },
              endedAt: null,
            },
            select: { username: true, nasDeviceId: true },
          })
        : Promise.resolve([]),
    ]);
    const measurementByUsername = new Map([...radiusMeasurements, ...localMeasurements]);
    const liveRouterIds = [...new Set(
      activeSessions.map((session) => session.nasDeviceId).filter((id): id is string => Boolean(id)),
    )];
    const routerPolls = liveRouterIds.length > 0
      ? await tx.nasDevice.findMany({
          where: { tenantId, id: { in: liveRouterIds } },
          select: { id: true, usagePolledAt: true, usagePollError: true },
        })
      : [];
    const routerPollById = new Map(routerPolls.map((router) => [router.id, router]));
    const localLiveUsernames = new Set(activeSessions.map((session) => session.username));
    const staleBefore = Date.now() - 45 * 60 * 1000;

    const bySubscription = new Map<string, typeof rollups>();
    for (const rollup of rollups) {
      const bucket = bySubscription.get(rollup.subscriptionId) ?? [];
      bucket.push(rollup);
      bySubscription.set(rollup.subscriptionId, bucket);
    }

    const rows: FairUseRow[] = [];
    const summary: FairUseSummary = {
      subscribers: subscriptions.length,
      capped: 0,
      unlimited: 0,
      measured: 0,
      unmeasured: 0,
      within: 0,
      over: 0,
      throttled: 0,
      usedBytes: 0n,
      capBytes: 0n,
    };

    for (const subscription of subscriptions) {
      const plan = subscription.plan;
      const capBytes = capBytesForPlan(plan);
      const fairUsePolicy = resolveFairUsePolicy(plan, tenantFairUse);
      const throttlePlan = {
        ...plan,
        fairUseThrottleKbps: fairUsePolicy.throttleKbps,
      };
      const throttleRates = throttleRatesFor(throttlePlan, tenantFairUse.configured ? null : override);
      const throttleKbps = throttleRates.downloadKbps;
      const vendor = vendorOf(plan);

      const subscriptionRollups = bySubscription.get(subscription.id) ?? [];
      const periodRollups = subscriptionRollups.filter(
        (r) =>
          r.periodStart >= subscription.currentPeriodStart &&
          r.periodStart < subscription.currentPeriodEnd,
      );

      // A synthetic zero baseline is not a measurement. The shared lookup
      // returns only real counter updates for the current period, plus the
      // latest recent update belonging to a still-open session.
      const measurement = measurementByUsername.get(subscription.radiusUsername);
      const latestSampleAt = measurement?.latestSampleAt ?? null;
      const accountingSource = sourceFor(subscription);
      const persistedSource = subscription.radiusProvision?.accountingSource === "radius" || subscription.radiusProvision?.accountingSource === "routeros"
        ? subscription.radiusProvision.accountingSource
        : null;
      const sourceKnown = Boolean(persistedSource) || sourceResolutionAvailable;
      const hasLiveSession = accountingSource === "radius"
        ? Boolean(measurement?.hasLiveSession)
        : localLiveUsernames.has(subscription.radiusUsername);
      const latestLiveSampleAt = measurement?.latestLiveSampleAt ?? null;
      const latestSampleForFreshness = hasLiveSession
        ? latestLiveSampleAt
        : latestSampleAt;
      const measurementIncomplete = periodRollups.some((rollup) => rollup.incomplete);
      const measured = !measurementIncomplete && (
        periodRollups.some((rollup) => !rollup.incomplete) ||
        latestSampleAt !== null
      );
      const liveSessionsForUser = activeSessions.filter(
        (session) => session.username === subscription.radiusUsername,
      );
      const routerPollsHealthy = accountingSource !== "routeros" || liveSessionsForUser.every((session) => {
        if (!session.nasDeviceId) return false;
        const poll = routerPollById.get(session.nasDeviceId);
        return Boolean(
          poll?.usagePolledAt &&
          poll.usagePolledAt.getTime() >= staleBefore &&
          !poll.usagePollError
        );
      });
      const measurementFresh = sourceKnown &&
        (accountingSource !== "radius" || radiusAvailable) &&
        isUsageMeasurementFresh({
          hasLiveSession,
          latestSampleAt: latestSampleForFreshness,
          now: new Date(),
          maxAgeMs: 45 * 60 * 1000,
          routerPollsHealthy,
        });
      const enforcementPaused = hasLiveSession && (!measurementFresh || !measured);
      const measurementIssue: FairUseRow["measurementIssue"] = !sourceKnown
        ? "source_unresolved"
        : accountingSource === "radius" && !radiusAvailable
          ? "source_unavailable"
          : hasLiveSession && !latestLiveSampleAt
            ? "no_live_sample"
            : hasLiveSession && latestLiveSampleAt.getTime() < staleBefore
              ? "sample_stale"
              : hasLiveSession && !routerPollsHealthy
                ? "router_poll_unhealthy"
                : hasLiveSession && !measured
                  ? "no_current_period_sample"
                  : null;
      const measurementQuality = measurementIncomplete
        ? "unmeasured"
        : periodRollups.length > 0
          ? (periodRollups.some((rollup) => rollup.estimated) ? "estimated" : "observed")
        : latestSampleAt !== null
          ? "pending"
          : "unmeasured";
      const usedBytes = measured
        ? usedBytesForPeriod(
            periodRollups,
            subscription.currentPeriodStart,
            subscription.currentPeriodEnd,
          )
        : null;

      const attributes = asAttributes(subscription.fairUseEnforcementState?.attributes ?? null);
      const appliedAt = subscription.fairUseEnforcementState?.appliedAt ?? null;
      const throttled =
        appliedAt !== null && isThrottleRecord(attributes, plan);

      const throttle: ThrottleRecord | null = throttled
        ? {
            subscriptionId: subscription.id,
            username: subscription.radiusUsername,
            customerName: subscription.customer.fullName,
            accountNumber: subscription.customer.accountNumber,
            planName: plan.name,
            sessionKey: null,
            accessType: null,
            ipAddress: null,
            kbps: throttleKbpsFromAttributes(attributes),
            uploadKbps: throttleUploadKbpsFromAttributes(attributes),
            attributes,
            appliedAt,
          }
        : null;

      let state: FupState;
      let reason: string;
      let policyAction: FairUseRow["policyAction"] = "none";
      let overBytes: bigint | null = null;

      if (capBytes <= 0n) {
        state = "unlimited";
        reason = "No data cap on this plan — unlimited.";
      } else if (usedBytes === null) {
        state = "unmeasured";
        reason = measurementIncomplete
          ? "A network session ended between counter observations without a final counter snapshot. The current period is incomplete; fair-use enforcement is paused rather than treating partial usage as complete."
          : "The current period has not been metered yet.";
      } else {
        const decision = evaluateFup({
          usedBytes,
          capBytes,
          throttleKbps,
          throttleDownloadKbps: throttleRates.downloadKbps,
          throttleUploadKbps: throttleRates.uploadKbps,
          vendor,
          accessType: subscription.accessType,
          fairUseEnabled: fairUsePolicy.enabled,
          fairUseAccess: fairUsePolicy.access,
          fairUseAction: fairUsePolicy.action,
        });

        policyAction = decision.action;

        if (!decision.exceeded) {
          state = "within";
          reason = decision.reason;
        } else if (throttled) {
          state = "throttled";
          reason = decision.reason;
        } else {
          state = "over";
          reason = decision.reason;
        }

        overBytes = decision.overBytes;
      }

      if (enforcementPaused) {
        reason += measurementIssue === "source_unresolved"
          ? " The accounting source could not be resolved; live fair-use enforcement is paused until the source is verified."
          : measurementIssue === "source_unavailable"
            ? " The FreeRADIUS accounting database is unavailable; live fair-use enforcement is paused."
            : measurementIssue === "no_live_sample"
          ? " A live session has no reliable counter sample; fair-use enforcement is paused."
          : measurementIssue === "sample_stale"
            ? " The live session's latest counter sample is stale; fair-use enforcement is paused."
            : measurementIssue === "router_poll_unhealthy"
              ? " The router usage poll is stale or failed; fair-use enforcement is paused."
              : " Current-period counters have not reconciled; fair-use enforcement is paused.";
      } else if (measurementIssue === "source_unresolved") {
        reason += " The accounting source could not be resolved; verify the subscriber's authentication configuration.";
      } else if (measurementIssue === "source_unavailable") {
        reason += " The FreeRADIUS accounting database is unavailable; new live-session enforcement will wait for it to recover.";
      }

      const percent =
        capBytes > 0n && usedBytes !== null
          ? Number((usedBytes * 10000n) / capBytes) / 100
          : null;

      const remainingBytes =
        usedBytes !== null && capBytes > 0n ? capBytes - usedBytes : null;

      rows.push({
        subscriptionId: subscription.id,
        username: subscription.radiusUsername,
        accountingSource: sourceResolutionAvailable ? accountingSource : "unknown",
        customerName: subscription.customer.fullName,
        accountNumber: subscription.customer.accountNumber,
        planId: plan.id,
        planName: plan.name,
        status: subscription.status,
        isTrial: subscription.isTrial,
        periodStart: subscription.currentPeriodStart,
        periodEnd: subscription.currentPeriodEnd,
        usedBytes,
        measurementQuality,
        enforcementPaused,
        measurementIssue,
        capBytes,
        remainingBytes,
        overBytes,
        percent,
        throttleKbps,
        throttleDownloadKbps: throttleRates.downloadKbps,
        throttleUploadKbps: throttleRates.uploadKbps,
        policyAction,
        state,
        reason,
        measurementFresh,
        throttle,
      });

      if (capBytes > 0n) {
        summary.capped += 1;
        summary.capBytes += capBytes;
        if (measured) {
          summary.measured += 1;
          summary.usedBytes += usedBytes ?? 0n;
        } else {
          summary.unmeasured += 1;
        }
      } else {
        summary.unlimited += 1;
      }

      if (state === "within") summary.within += 1;
      if (state === "over") summary.over += 1;
      if (state === "throttled") summary.throttled += 1;
    }

    return {
      rows: sortFairUseRows(rows),
      summary,
      plans: planBreakdown(rows, subscriptions),
    };
  });
}

/**
 * The board, ordered by how close to the cap each subscriber is.
 *
 * The ones over their cap come first, because they are the ones that need
 * a decision. The subscribers with no cap and the ones that have not been
 * measured have no percentage to be close by, so they come last — they are
 * not less important, they are simply not on this scale.
 */
export function sortFairUseRows(rows: FairUseRow[]): FairUseRow[] {
  return [...rows].sort((a, b) => {
    const aRank = a.percent === null ? 1 : 0;
    const bRank = b.percent === null ? 1 : 0;
    if (aRank !== bRank) return aRank - bRank;

    if (a.percent !== null && b.percent !== null && a.percent !== b.percent) {
      return b.percent - a.percent;
    }

    // Within a rank, the busier subscriber comes first, so the list reads
    // as "who is using the most" rather than as an alphabetical accident.
    const aUsed = a.usedBytes ?? 0n;
    const bUsed = b.usedBytes ?? 0n;
    if (aUsed !== bUsed) return aUsed > bUsed ? -1 : 1;

    return a.username.localeCompare(b.username);
  });
}

// ---------------------------------------------------------------------------
// The filters
// ---------------------------------------------------------------------------

/** The states the board can be narrowed to. */
export const FAIR_USE_STATES: FupState[] = [
  "within",
  "over",
  "throttled",
  "unlimited",
  "unmeasured",
];

export interface FairUseFilters {
  /** The state the operator is looking at. "all" for every one of them. */
  state: FupState | "all";
  /** The plan the operator is looking at. Null for every plan. */
  planId: string | null;
  /** Free text over the subscriber's name, username and account number. */
  search: string;
}

/**
 * Read the filters out of the query string.
 *
 * A filter is a GET, so the list is a link: an operator can send a colleague
 * "the subscribers over their cap on a selected package" and the colleague
 * opens the same list.
 */
export function parseFairUseFilters(
  params: Record<string, string | string[] | undefined>,
): FairUseFilters {
  const first = (value: string | string[] | undefined): string => {
    const raw = Array.isArray(value) ? value[0] : value;
    return (raw ?? "").trim();
  };

  const state = first(params.state);

  return {
    state: FAIR_USE_STATES.includes(state as FupState)
      ? (state as FupState)
      : "all",
    planId: first(params.plan) || null,
    search: first(params.q).slice(0, 120),
  };
}

/**
 * Apply the filters.
 *
 * The search is over the name, the username and the account number, because
 * those are the three things an operator has when a customer rings: the name
 * on the bill, the username they were told to type, and the account number
 * on the invoice.
 */
export function filterFairUseRows(
  rows: readonly FairUseRow[],
  filters: FairUseFilters,
): FairUseRow[] {
  const needle = filters.search.toLowerCase();

  return rows.filter((row) => {
    if (filters.state !== "all" && row.state !== filters.state) {
      return false;
    }
    if (filters.planId && row.planId !== filters.planId) {
      return false;
    }
    if (needle.length > 0) {
      const haystack =
        `${row.customerName} ${row.username} ${row.accountNumber} ${row.planName}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

/**
 * The plan breakdown.
 *
 * Usage is what every subscription on the plan metered in its current
 * period. Revenue is what the paying ones are worth in a month, and a trial
 * is not paying — it is a free month, and counting it as revenue would make
 * the plan look richer than it is.
 */function planBreakdown(
  rows: readonly FairUseRow[],
  subscriptions: readonly {
    id: string;
    isTrial: boolean;
    plan: { id: string; name: string; priceMinor: bigint };
  }[],
): PlanUsageRow[] {
  const byPlan = new Map<string, PlanUsageRow>();

  for (const subscription of subscriptions) {
    const existing = byPlan.get(subscription.plan.id) ?? {
      planId: subscription.plan.id,
      planName: subscription.plan.name,
      priceMinor: subscription.plan.priceMinor,
      subscribers: 0,
      paying: 0,
      trials: 0,
      usedBytes: 0n,
      measured: 0,
      capBytes: 0n,
      revenueMinor: 0n,
    };

    existing.subscribers += 1;
    if (subscription.isTrial) {
      existing.trials += 1;
    } else {
      existing.paying += 1;
      existing.revenueMinor += subscription.plan.priceMinor;
    }

    byPlan.set(subscription.plan.id, existing);
  }

  for (const row of rows) {
    const entry = byPlan.get(row.planId);
    if (!entry) continue;
    if (row.usedBytes !== null) {
      entry.usedBytes += row.usedBytes;
      entry.measured += 1;
    }
    entry.capBytes += row.capBytes;
  }

  return [...byPlan.values()].sort((a, b) =>
    b.subscribers !== a.subscribers
      ? b.subscribers - a.subscribers
      : b.revenueMinor > a.revenueMinor
        ? 1
        : b.revenueMinor < a.revenueMinor
          ? -1
          : 0,
  );
}

// ---------------------------------------------------------------------------
// The throttle log
// ---------------------------------------------------------------------------

export interface ThrottleLog {
  records: ThrottleRecord[];
  /** How many applied attribute sets were looked at. */
  scanned: number;
  /**
   * True when the scan was cut short, so the log may not be the whole
   * story. The page says so rather than letting a truncated list read as a
   * complete one.
   */
  truncated: boolean;
}

/**
 * The throttles that were pushed, most recent first.
 *
 * The log is read from `fair_use_enforcement_states`, which records the
 * latest attribute set successfully applied by the fair-use worker. It is
 * not a historical event log: a later restoration or throttle replaces the
 * previous applied state. The RADIUS provisioning row remains the profile
 * returned on the subscriber's next login.
 */
export async function loadThrottleLog(
  tenantId: string,
  limit = 50,
): Promise<ThrottleLog> {
  return withTenant(tenantId, async (tx) => {
    // The scan is bounded, because the attribute list is compared with the
    // plan's own projection in memory rather than in SQL — the projection
    // depends on the router's dialect, and a dialect is not something a
    // WHERE clause can hold. A tenant with more applied projections than
    // this has more subscribers than the log can show, and the page says
    // how many it looked at.
    const scan = Math.max(limit * 4, 200);

    const provisions = await tx.fairUseEnforcementState.findMany({
      where: { appliedAt: { not: null } },
      orderBy: { appliedAt: "desc" },
      take: scan,
      select: {
        subscriptionId: true,
        attributes: true,
        appliedAt: true,
        state: true,
        subscription: {
          select: {
            radiusUsername: true,
            customer: { select: { fullName: true, accountNumber: true } },
            plan: {
              select: {
                name: true,
                downloadKbps: true,
                uploadKbps: true,
                radiusVendor: true,
              },
            },
          },
        },
      },
    });

    const throttles: ThrottleRecord[] = [];
    let scanned = 0;

    for (const provision of provisions) {
      scanned += 1;
      const attributes = asAttributes(provision.attributes);
      if (!isThrottleRecord(attributes, provision.subscription.plan)) continue;
      if (!provision.appliedAt) continue;

      throttles.push({
        subscriptionId: provision.subscriptionId,
        username: provision.subscription.radiusUsername,
        customerName: provision.subscription.customer.fullName,
        accountNumber: provision.subscription.customer.accountNumber,
        planName: provision.subscription.plan.name,
        sessionKey: null,
        accessType: null,
        ipAddress: null,
        kbps: throttleKbpsFromAttributes(attributes),
        uploadKbps: throttleUploadKbpsFromAttributes(attributes),
        attributes,
        appliedAt: provision.appliedAt,
      });

      if (throttles.length >= limit) break;
    }

    const log: ThrottleLog = {
      records: throttles,
      scanned,
      truncated: scanned >= scan && throttles.length < limit,
    };

    if (throttles.length === 0) return log;

    // The session the CoA addressed is not stored — the platform records
    // the rate and the time — so the session shown is the one the session
    // log held for that subscriber at the moment the throttle was applied.
    const sessions = await tx.networkSessionLog.findMany({
      where: { subscriberId: { in: throttles.map((t) => t.subscriptionId) } },
      orderBy: { startedAt: "desc" },
      take: 1000,
      select: {
        subscriberId: true,
        sessionKey: true,
        accessType: true,
        ipAddress: true,
        startedAt: true,
      },
    });

    for (const throttle of throttles) {
      const session = sessions.find(
        (s) =>
          s.subscriberId === throttle.subscriptionId &&
          s.startedAt <= throttle.appliedAt,
      );
      if (!session) continue;

      throttle.sessionKey = session.sessionKey;
      throttle.accessType = session.accessType;
      throttle.ipAddress = session.ipAddress;
    }

    return log;
  });
}
