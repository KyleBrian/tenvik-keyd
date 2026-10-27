import { describe, it, expect } from "vitest";
import {
  buildCoaThrottle,
  capBytesForPlan,
  capExceeded,
  coaSessionId,
  coaThrottleFromDecision,
  DEFAULT_FUP_THROTTLE_RATIO,
  evaluateFup,
  MIN_FUP_THROTTLE_KBPS,
  throttleAttributes,
  throttleKbpsFor,
  usedBytesForPeriod,
  vendorOf,
  type FupUsage,
} from "./fup";

const PERIOD_START = new Date("2025-03-01T00:00:00Z");
const PERIOD_END = new Date("2025-04-01T00:00:00Z");

const CAP = 100n * 1024n * 1024n * 1024n; // 100 GB

function usage(bytes: bigint, periodStart = PERIOD_START): FupUsage {
  return { inputOctets: bytes, outputOctets: 0n, periodStart };
}

describe("the cap", () => {
  it("is the plan's data cap", () => {
    expect(capBytesForPlan({ dataCapBytes: CAP })).toBe(CAP);
  });

  it("treats a zero cap as unlimited, not as already exceeded", () => {
    expect(capBytesForPlan({ dataCapBytes: 0n })).toBe(0n);
    expect(capBytesForPlan({ dataCapBytes: null })).toBe(0n);
    expect(capExceeded(999n, 0n)).toBe(false);
  });

  it("is exceeded only when the usage is strictly over it", () => {
    expect(capExceeded(CAP - 1n, CAP)).toBe(false);
    expect(capExceeded(CAP, CAP)).toBe(false);
    expect(capExceeded(CAP + 1n, CAP)).toBe(true);
  });
});

describe("evaluateFup", () => {
  it("does nothing while the subscriber is under the cap", () => {
    const decision = evaluateFup({
      usedBytes: CAP - 1n,
      capBytes: CAP,
      throttleKbps: 128,
    });

    expect(decision.exceeded).toBe(false);
    expect(decision.action).toBe("none");
    expect(decision.attributes).toEqual([]);
    expect(decision.overBytes).toBe(0n);
  });

  it("does nothing at exactly the cap", () => {
    const decision = evaluateFup({
      usedBytes: CAP,
      capBytes: CAP,
      throttleKbps: 128,
    });

    expect(decision.exceeded).toBe(false);
    expect(decision.action).toBe("none");
    expect(decision.attributes).toEqual([]);
    expect(decision.reason).toContain("Exactly at the cap");
  });

  it("throttles when the subscriber is over the cap", () => {
    const decision = evaluateFup({
      usedBytes: CAP + 5_000n,
      capBytes: CAP,
      throttleKbps: 128,
    });

    expect(decision.exceeded).toBe(true);
    expect(decision.action).toBe("throttle");
    expect(decision.overBytes).toBe(5_000n);
    expect(decision.attributes.length).toBeGreaterThan(0);
  });

  it("never throttles a subscriber on an unlimited plan", () => {
    const decision = evaluateFup({
      usedBytes: CAP * 1000n,
      capBytes: 0n,
      throttleKbps: 128,
    });

    expect(decision.exceeded).toBe(false);
    expect(decision.action).toBe("none");
    expect(decision.attributes).toEqual([]);
  });

  it("encodes the throttled rate in the router's dialect", () => {
    const mikrotik = evaluateFup({
      usedBytes: CAP + 1n,
      capBytes: CAP,
      throttleKbps: 256,
      vendor: "mikrotik",
    });
    expect(mikrotik.attributes).toEqual([
      { attribute: "Mikrotik-Rate-Limit", value: "256k/256k" },
    ]);

    const wispr = evaluateFup({
      usedBytes: CAP + 1n,
      capBytes: CAP,
      throttleKbps: 256,
      vendor: "wISPr",
    });
    expect(wispr.attributes.map((a) => a.attribute)).toEqual([
      "WISPr-Bandwidth-Max-Down",
      "WISPr-Bandwidth-Max-Up",
    ]);
  });
});

describe("usedBytesForPeriod", () => {
  it("counts only the rollups that start inside the period", () => {
    const used = usedBytesForPeriod(
      [
        usage(100n),
        usage(200n, new Date("2025-02-01T00:00:00Z")),
        usage(400n, new Date("2025-04-01T00:00:00Z")),
      ],
      PERIOD_START,
      PERIOD_END,
    );

    expect(used).toBe(100n);
  });

  it("adds the input and the output octets", () => {
    const used = usedBytesForPeriod(
      [{ inputOctets: 100n, outputOctets: 250n, periodStart: PERIOD_START }],
      PERIOD_START,
      PERIOD_END,
    );

    expect(used).toBe(350n);
  });

  it("is zero when there is no usage", () => {
    expect(usedBytesForPeriod([], PERIOD_START, PERIOD_END)).toBe(0n);
  });
});

describe("the throttled speed", () => {
  it("is a fraction of the plan speed", () => {
    expect(throttleKbpsFor({ downloadKbps: 10_000 })).toBe(
      Math.floor(10_000 * DEFAULT_FUP_THROTTLE_RATIO),
    );
  });

  it("never drops below the floor", () => {
    expect(throttleKbpsFor({ downloadKbps: 100 })).toBe(MIN_FUP_THROTTLE_KBPS);
    expect(throttleKbpsFor({ downloadKbps: 0 })).toBe(MIN_FUP_THROTTLE_KBPS);
  });

  it("can be overridden by the operator", () => {
    expect(throttleKbpsFor({ downloadKbps: 10_000 }, 512)).toBe(512);
    expect(throttleKbpsFor({ downloadKbps: 10_000 }, 0)).toBe(
      Math.floor(10_000 * DEFAULT_FUP_THROTTLE_RATIO),
    );
  });
});

describe("buildCoaThrottle", () => {
  it("produces a CoA attribute set, not only a rate", () => {
    const throttle = buildCoaThrottle({
      username: "acc0001",
      sessionId: "0x00A1B2C3",
      usedBytes: CAP + 1n,
      capBytes: CAP,
      throttleKbps: 128,
    });

    expect(throttle).not.toBeNull();

    const names = throttle!.attributes.map((a) => a.attribute);
    expect(names).toContain("Acct-Session-Id");
    expect(names).toContain("Mikrotik-Rate-Limit");

    // The session identifier is what makes the packet addressable, and it
    // has to survive in the form the NAS issued it.
    const session = throttle!.attributes.find(
      (a) => a.attribute === "Acct-Session-Id",
    );
    expect(session!.value).toBe("00a1b2c3");
    expect(throttle!.sessionId).toBe("00a1b2c3");
  });

  it("produces nothing when the subscriber is within the allowance", () => {
    expect(
      buildCoaThrottle({
        username: "acc0001",
        sessionId: "abc",
        usedBytes: CAP,
        capBytes: CAP,
        throttleKbps: 128,
      }),
    ).toBeNull();
  });

  it("produces nothing when the plan is unlimited", () => {
    expect(
      buildCoaThrottle({
        username: "acc0001",
        sessionId: "abc",
        usedBytes: CAP * 10n,
        capBytes: 0n,
        throttleKbps: 128,
      }),
    ).toBeNull();
  });

  it("carries the session id of a non-hex session id unchanged", () => {
    // A UUID-shaped session id must not be mangled: the NAS matches the
    // session id exactly.
    const throttle = buildCoaThrottle({
      username: "acc0001",
      sessionId: "d3b07384-d9a0-4e1a",
      usedBytes: CAP + 1n,
      capBytes: CAP,
      throttleKbps: 128,
    });

    const session = throttle!.attributes.find(
      (a) => a.attribute === "Acct-Session-Id",
    );
    expect(session!.value).toBe("d3b07384-d9a0-4e1a");
  });

  it("builds the same set from a decision that has already been made", () => {
    const decision = evaluateFup({
      usedBytes: CAP + 1n,
      capBytes: CAP,
      throttleKbps: 128,
    });

    const throttle = coaThrottleFromDecision({
      username: "acc0001",
      sessionId: "abc123",
      decision,
    });

    expect(throttle!.attributes).toEqual([
      { attribute: "Acct-Session-Id", value: "abc123" },
      { attribute: "Mikrotik-Rate-Limit", value: "128k/128k" },
    ]);
  });
});

describe("coaSessionId", () => {
  it("strips the RouterOS prefix and lower-cases the id", () => {
    expect(coaSessionId("0x00A1B2C3")).toBe("00a1b2c3");
  });

  it("leaves a session id that is not hex alone", () => {
    expect(coaSessionId("d3b07384-d9a0-4e1a")).toBe("d3b07384-d9a0-4e1a");
  });
});

describe("vendorOf", () => {
  it("normalises the plan's vendor", () => {
    expect(vendorOf({ radiusVendor: "mikrotik" })).toBe("mikrotik");
    expect(vendorOf({ radiusVendor: "wISPr" })).toBe("wISPr");
    expect(vendorOf({ radiusVendor: "WISPR" })).toBe("wISPr");
    expect(vendorOf({ radiusVendor: "cisco" })).toBe("cisco");
    expect(vendorOf({ radiusVendor: null })).toBe("mikrotik");
  });
});

describe("throttleAttributes", () => {
  it("is empty for a speed of zero rather than a broken attribute", () => {
    expect(throttleAttributes(0, "mikrotik")).toEqual([
      { attribute: "Mikrotik-Rate-Limit", value: "0k/0k" },
    ]);
  });
});
