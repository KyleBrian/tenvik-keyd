/**
 * Tests for the session normaliser.
 *
 * These are pure functions on purpose: RouterOS reports traffic and uptime
 * in formats that are easy to misread, and a silent misreading here means a
 * silent wrong number on an invoice.
 */
import { describe, it, expect } from "vitest";
import {
  parseRouterOsUptime,
  parseRouterOsBytes,
  normaliseMac,
  normaliseRouterOsSessions,
} from "./session-log";

describe("RouterOS parsing", () => {
  it("reads uptime in days, hours, minutes and seconds", () => {
    expect(parseRouterOsUptime("45s")).toBe(45n);
    expect(parseRouterOsUptime("3m20s")).toBe(200n);
    expect(parseRouterOsUptime("1h2m3s")).toBe(3723n);
    expect(parseRouterOsUptime("2d3h4m5s")).toBe(183845n);
  });

  it("does not throw on rubbish", () => {
    expect(parseRouterOsUptime(undefined)).toBe(0n);
    expect(parseRouterOsUptime("not a duration")).toBe(0n);
    expect(parseRouterOsUptime("")).toBe(0n);
  });

  it("reads the in/out byte pair", () => {
    expect(parseRouterOsBytes("1024/2048")).toEqual({
      bytesIn: 1024n,
      bytesOut: 2048n,
    });
    expect(parseRouterOsBytes(undefined)).toEqual({ bytesIn: 0n, bytesOut: 0n });
  });

  it("normalises MACs and rejects non-MACs", () => {
    expect(normaliseMac("a4:2b:8c:1d:3e:4f")).toBe("A4:2B:8C:1D:3E:4F");
    expect(normaliseMac("a4-2b-8c-1d-3e-4f")).toBe("A4:2B:8C:1D:3E:4F");
    expect(normaliseMac("A42B8C1D3E4F")).toBeNull();
    expect(normaliseMac(undefined)).toBeNull();
  });
});

describe("session normalisation", () => {
  it("reads a PPPoE session, taking the MAC from caller-id", () => {
    const [session] = normaliseRouterOsSessions(
      [
        {
          ".id": "*1",
          name: "subscriber01",
          service: "pppoe",
          "caller-id": "A4:2B:8C:1D:3E:4F",
          address: "100.64.0.5",
          bytes: "5000/9000",
          uptime: "1h0m0s",
        },
      ],
      "pppoe",
      { now: new Date("2026-01-01T12:00:00Z") },
    );

    expect(session).toMatchObject({
      accessType: "pppoe",
      username: "subscriber01",
      macAddress: "A4:2B:8C:1D:3E:4F",
      ipAddress: "100.64.0.5",
      bytesIn: 5000n,
      bytesOut: 9000n,
      seconds: 3600n,
    });
    expect(session?.startedAt.toISOString()).toBe("2026-01-01T11:00:00.000Z");
  });

  it("reads a hotspot session, taking the MAC from mac-address", () => {
    const [session] = normaliseRouterOsSessions(
      [
        {
          ".id": "*7",
          name: "guest01",
          "mac-address": "AA:BB:CC:DD:EE:FF",
          address: "10.0.0.22",
          "bytes-in": "1000",
          "bytes-out": "2000",
          uptime: "10m0s",
        },
      ],
      "hotspot",
      { now: new Date("2026-01-01T12:00:00Z") },
    );

    expect(session).toMatchObject({
      accessType: "hotspot",
      username: "guest01",
      macAddress: "AA:BB:CC:DD:EE:FF",
      ipAddress: "10.0.0.22",
      bytesIn: 1000n,
      bytesOut: 2000n,
      seconds: 600n,
    });
  });

  it("keeps PPPoE and hotspot apart", () => {
    const pppoe = normaliseRouterOsSessions([{ name: "a" }], "pppoe");
    const hotspot = normaliseRouterOsSessions([{ name: "a" }], "hotspot");
    expect(pppoe[0]?.accessType).toBe("pppoe");
    expect(hotspot[0]?.accessType).toBe("hotspot");
  });

  it("survives a row with nothing in it", () => {
    const [session] = normaliseRouterOsSessions([{}], "pppoe");
    expect(session.macAddress).toBeNull();
    expect(session.ipAddress).toBeNull();
    expect(session.bytesIn).toBe(0n);
  });
});
