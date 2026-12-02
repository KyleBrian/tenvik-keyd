/**
 * Tenvik's organisation-level trial.
 *
 * This is intentionally separate from lib/billing/trial.ts, which governs
 * internet-service trials sold by an ISP to its subscribers.
 */

export const PLATFORM_TRIAL_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface PlatformTrialWindow {
  startedAt: Date;
  endsAt: Date;
}

export interface PlatformTrialRecord {
  startedAt: Date;
  endsAt: Date;
  convertedAt: Date | null;
}

export type PlatformTrialState = "trialing" | "expired" | "converted";

/** Build the fixed 14-day trial window for a newly created organisation. */
export function platformTrialWindow(
  start: Date = new Date(),
): PlatformTrialWindow {
  const startedAt = new Date(start.getTime());
  return {
    startedAt,
    endsAt: new Date(startedAt.getTime() + PLATFORM_TRIAL_DAYS * DAY_MS),
  };
}

/**
 * Derive trial state without mutating records.
 *
 * Expiry here is a factual time boundary only. It does not suspend an ISP,
 * alter a subscriber, or decide what platform access should do after trial.
 */
export function platformTrialState(
  trial: PlatformTrialRecord,
  now: Date = new Date(),
): PlatformTrialState {
  if (trial.convertedAt) return "converted";
  return trial.endsAt.getTime() <= now.getTime() ? "expired" : "trialing";
}
