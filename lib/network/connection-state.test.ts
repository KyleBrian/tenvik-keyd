/**
 * Tests for the connection state.
 *
 * The rule these tests exist to protect is the one the operator complained
 * about: a live session with an expired allowance must never be reported
 * as a working connection. If that distinction is lost, the screen goes
 * back to saying "online" for a customer who has no internet, and the
 * whole reason the third state exists disappears.
 */

import { describe, it, expect } from "vitest";
import {
  entitlementHasEnded,
  classifyConnection,
  summariseConnections,
  mergeClientObservations,
  formatBytes,
  formatRate,
  formatUptime,
  describeConnectionState,
  type ConnectionState,
  type EntitlementFacts,
} from "./connection-state";

const NOW = new Date("2026-03-01T12:00:00.000Z");

function facts(overrides: Partial<EntitlementFacts> = {}): EntitlementFacts {
  return {
    status: "active",
    isTrial: false,
    trialEndsAt: null,
    currentPeriodEnd: new Date("2026-02-28T00:00:00.000Z"),
    ...overrides,
  };
}

describe("entitlementHasEnded", () => {
  it("says a paid-up subscriber is entitled", () => {
    expect(
      entitlementHasEnded(
        facts({ currentPeriodEnd: new Date("2026-03-15T00:00:00.000Z") }),
        NOW,
      ),
    ).toBe(false);
  });

  it("says a subscriber whose period has run out is not entitled", () => {
    expect(
      entitlementHasEnded(
        facts({ currentPeriodEnd: new Date("2026-02-28T00:00:00.000Z") }),
        NOW,
      ),
    ).toBe(true);
  });

  it("treats the exact end of the period as expired", () => {
    // Midnight is the moment the allowance runs out, not the second
    // after it.
    expect(
      entitlementHasEnded(
        facts({ currentPeriodEnd: new Date("2026-03-01T12:00:00.000Z") }),
        NOW,
      ),
    ).toBe(true);
  });

  it("serves a subscriber in grace", () => {
    // Grace is the leniency the platform gives a late payer. Serving
    // them during grace is the entire point of grace.
    expect(
      entitlementHasEnded(
        facts({
          status: "grace",
          currentPeriodEnd: new Date("2026-02-01T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe(false);
  });

  it("does not serve a suspended subscriber", () => {
    expect(
      entitlementHasEnded(
        facts({
          status: "suspended",
          currentPeriodEnd: new Date("2026-03-15T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("does not serve a cancelled subscriber", () => {
    expect(
      entitlementHasEnded(
        facts({
          status: "cancelled",
          currentPeriodEnd: new Date("2026-03-15T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("expires a trial when the trial ends, even inside the billing cycle", () => {
    expect(
      entitlementHasEnded(
        facts({
          isTrial: true,
          trialEndsAt: new Date("2026-02-20T00:00:00.000Z"),
          currentPeriodEnd: new Date("2026-03-15T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it("serves a trial that has not ended", () => {
    expect(
      entitlementHasEnded(
        facts({
          isTrial: true,
          trialEndsAt: new Date("2026-03-10T00:00:00.000Z"),
          currentPeriodEnd: new Date("2026-03-15T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe(false);
  });

  it("serves a trial with no end date rather than guessing", () => {
    expect(
      entitlementHasEnded(
        facts({
          isTrial: true,
          trialEndsAt: null,
          currentPeriodEnd: new Date("2026-01-01T00:00:00.000Z"),
        }),
        NOW,
      ),
    ).toBe(false);
  });
});

describe("classifyConnection", () => {
  it("calls a live session with an allowance online", () => {
    expect(classifyConnection({ live: true, expired: false })).toBe("online");
  });

  it("calls a live session without an allowance expired", () => {
    expect(classifyConnection({ live: true, expired: true })).toBe("expired");
  });

  it("calls a client with no session offline", () => {
    expect(classifyConnection({ live: false, expired: false })).toBe("offline");
  });

  it("calls a client with no session offline even if the allowance has run out", () => {
    // There is no session to expire. The state is offline; the arrears
    // are a separate fact, shown elsewhere.
    expect(classifyConnection({ live: false, expired: true })).toBe("offline");
  });
});

describe("summariseConnections", () => {
  it("counts each state and the total", () => {
    const states: ConnectionState[] = [
      "online",
      "online",
      "expired",
      "offline",
      "offline",
      "offline",
    ];

    expect(summariseConnections(states)).toEqual({
      online: 2,
      expired: 1,
      offline: 3,
      total: 6,
    });
  });

  it("counts nothing as nothing", () => {
    expect(summariseConnections([])).toEqual({
      online: 0,
      expired: 0,
      offline: 0,
      total: 0,
    });
  });
});

describe("mergeClientObservations", () => {
  it("merges sightings of the same MAC into one client", () => {
    const clients = mergeClientObservations([
      { macAddress: "AA:BB:CC:DD:EE:01", ipAddress: "10.44.0.10", source: "dhcp" },
      { macAddress: "AA:BB:CC:DD:EE:01", ipAddress: "10.44.0.11", source: "session" },
    ]);

    expect(clients).toHaveLength(1);
    expect(clients[0]!.macAddress).toBe("AA:BB:CC:DD:EE:01");
    expect(clients[0]!.ipAddresses).toEqual(["10.44.0.10", "10.44.0.11"]);
    expect(clients[0]!.sources).toEqual(["dhcp", "session"]);
  });

  it("normalises the MAC before comparing, so a lease and a session agree", () => {
    const clients = mergeClientObservations([
      { macAddress: "aa:bb:cc:dd:ee:02", ipAddress: "10.44.0.12", source: "dhcp" },
      { macAddress: "AA-BB-CC-DD-EE-02", ipAddress: "10.44.0.12", source: "session" },
    ]);

    expect(clients).toHaveLength(1);
    expect(clients[0]!.macAddress).toBe("AA:BB:CC:DD:EE:02");
  });

  it("keeps two different MACs apart", () => {
    const clients = mergeClientObservations([
      { macAddress: "AA:BB:CC:DD:EE:03", ipAddress: "10.44.0.13", source: "dhcp" },
      { macAddress: "AA:BB:CC:DD:EE:04", ipAddress: "10.44.0.13", source: "dhcp" },
    ]);

    expect(clients).toHaveLength(2);
  });

  it("keys a sighting with no MAC on its address", () => {
    const clients = mergeClientObservations([
      { macAddress: null, ipAddress: "10.44.0.20", source: "allocation" },
      { macAddress: null, ipAddress: "10.44.0.20", source: "session" },
    ]);

    expect(clients).toHaveLength(1);
    expect(clients[0]!.ipAddresses).toEqual(["10.44.0.20"]);
  });

  it("drops a sighting with neither a MAC nor an address", () => {
    const clients = mergeClientObservations([
      { macAddress: null, ipAddress: null, source: "dhcp" },
    ]);

    expect(clients).toEqual([]);
  });

  it("collects the hostnames a client asked for", () => {
    const clients = mergeClientObservations([
      {
        macAddress: "AA:BB:CC:DD:EE:05",
        ipAddress: "10.44.0.30",
        hostname: "living-room-tv",
        source: "dhcp",
      },
      {
        macAddress: "AA:BB:CC:DD:EE:05",
        ipAddress: "10.44.0.30",
        hostname: "living-room-tv",
        source: "session",
      },
    ]);

    expect(clients[0]!.hostnames).toEqual(["living-room-tv"]);
  });
});

describe("the presentation helpers", () => {
  it("reads bytes in units a person reads", () => {
    expect(formatBytes(0n)).toBe("0 B");
    expect(formatBytes(512n)).toBe("512 B");
    expect(formatBytes(2048n)).toBe("2.0 KB");
    expect(formatBytes(5n * 1024n * 1024n * 1024n)).toBe("5.0 GB");
  });

  it("keeps the sign of a negative byte count rather than pretending", () => {
    expect(formatBytes(-2048n)).toBe("-2.0 KB");
  });

  it("reads a rate in units a person reads", () => {
    expect(formatRate(0)).toBe("0 bps");
    expect(formatRate(999)).toBe("999 bps");
    expect(formatRate(1500)).toBe("1.5 Kbps");
    expect(formatRate(2_500_000)).toBe("2.5 Mbps");
    expect(formatRate(3_000_000_000)).toBe("3.00 Gbps");
  });

  it("reads an uptime in words", () => {
    expect(formatUptime(0)).toBe("just now");
    expect(formatUptime(45)).toBe("45 seconds");
    expect(formatUptime(120)).toBe("2 minutes");
    expect(formatUptime(3600)).toBe("1 hour");
    expect(formatUptime(90_000)).toBe("1 day");
  });

  it("says what each state means in plain words", () => {
    expect(describeConnectionState("online")).toBe(
      "Connected and in credit",
    );
    expect(describeConnectionState("expired")).toBe(
      "Connected, but the internet has expired",
    );
    expect(describeConnectionState("offline")).toBe("Not connected");
  });
});
