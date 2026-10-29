import { describe, it, expect } from "vitest";
import {
  evaluateTrial,
  trialEndDate,
  trialDaysRemaining,
  statusAfterTrialEnd,
  trialRadiusGroup,
  trialMessage,
  TRIAL_DAYS,
} from "./trial";

const base = {
  id: "sub-1",
  tenantId: "t1",
  status: "active",
  isTrial: true,
  trialAutoConvert: false,
  trialConvertedAt: null,
  priceMinor: 250000n,
  customerId: "c1",
  customerPhone: "254712345001",
  currentPeriodEnd: new Date("2025-11-01T00:00:00Z"),
  planId: "p1",
};

const now = new Date("2025-10-17T00:00:00Z");

describe("trial lifecycle", () => {
  it("defaults to a 14-day trial", () => {
    expect(TRIAL_DAYS).toBe(14);
    const end = trialEndDate(new Date("2025-10-01T00:00:00Z"));
    expect(end.toISOString().slice(0, 10)).toBe("2025-10-15");
  });

  it("does nothing while the trial is still running", () => {
    const out = evaluateTrial(
      { ...base, trialEndsAt: new Date("2025-10-20T00:00:00Z") },
      now,
    );
    expect(out.action).toBe("none");
  });

  it("suspends an expired trial that was not set to auto-convert", () => {
    const out = evaluateTrial(
      { ...base, trialEndsAt: new Date("2025-10-10T00:00:00Z") },
      now,
    );
    expect(out.action).toBe("suspend");
  });

  it("converts an expired trial when auto-convert is on", () => {
    const out = evaluateTrial(
      {
        ...base,
        trialEndsAt: new Date("2025-10-10T00:00:00Z"),
        trialAutoConvert: true,
      },
      now,
    );
    expect(out.action).toBe("convert");
    if (out.action === "convert") {
      expect(out.amountMinor).toBe(250000n);
    }
  });

  it("suspends rather than granting an open-ended trial when the phone is missing", () => {
    const out = evaluateTrial(
      {
        ...base,
        trialEndsAt: new Date("2025-10-10T00:00:00Z"),
        trialAutoConvert: true,
        customerPhone: null,
      },
      now,
    );
    expect(out.action).toBe("suspend");
  });

  it("ignores a trial that has already been converted", () => {
    const out = evaluateTrial(
      {
        ...base,
        trialEndsAt: new Date("2025-10-01T00:00:00Z"),
        trialConvertedAt: new Date("2025-10-10T00:00:00Z"),
      },
      now,
    );
    expect(out.action).toBe("none");
  });

  it("ignores a non-trial subscription entirely", () => {
    const out = evaluateTrial(
      { ...base, isTrial: false, trialEndsAt: new Date("2025-10-01T00:00:00Z") },
      now,
    );
    expect(out.action).toBe("none");
  });

  it("marks the subscription expired when the trial lapses", () => {
    const out = statusAfterTrialEnd(
      { ...base, trialEndsAt: new Date("2025-10-01T00:00:00Z") },
      now,
    );
    expect(out).toBe("expired");
  });

  it("keeps the status while the trial is running", () => {
    const out = statusAfterTrialEnd(
      { ...base, trialEndsAt: new Date("2025-10-20T00:00:00Z") },
      now,
    );
    expect(out).toBe("active");
  });

  it("counts days remaining, and goes negative once expired", () => {
    expect(
      trialDaysRemaining(new Date("2025-10-20T00:00:00Z"), now),
    ).toBe(3);
    expect(trialDaysRemaining(new Date("2025-10-10T00:00:00Z"), now)).toBe(-7);
  });

  it("uses a distinct RADIUS group so trial limits are enforced by the profile", () => {
    expect(trialRadiusGroup("plan-10m")).toBe("trial-plan-10m");
    expect(trialRadiusGroup(null)).toBe("trial");
  });

  it("produces a customer-facing message", () => {
    expect(trialMessage(new Date("2025-10-20T00:00:00Z"), now)).toContain(
      "ends in 3 days",
    );
    expect(trialMessage(new Date("2025-10-10T00:00:00Z"), now)).toContain(
      "has ended",
    );
  });
});
