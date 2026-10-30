/**
 * Tests for the router scanner.
 *
 * A scan is the first thing an operator does with a router, and it is the
 * only step that is allowed to be free — it reads and writes nothing. So
 * the things worth testing here are:
 *
 *   1. it refuses to reach an address it should not reach,
 *   2. it reports a failure instead of throwing, because a diagnostic that
 *      throws loses the message it was carrying,
 *   3. it reads the wiring state honestly, including the difference between
 *      "not configured" and "I was not told where to look".
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const { router } = vi.hoisted(() => ({
  router: {
    login: vi.fn(),
    systemResource: vi.fn(),
    radiusClientConfigured: vi.fn(),
    pppRadiusEnabled: vi.fn(),
    hotspotRadiusEnabled: vi.fn(),
    coaIncomingEnabled: vi.fn(),
    activePppSessions: vi.fn(),
    activeHotspotUsers: vi.fn(),
    close: vi.fn(),
  },
}));

vi.mock("@/lib/network/routeros", () => ({
  RouterOsClient: vi.fn(() => router),
}));

import {
  identityFromResource,
  isAllowedRouterHost,
  readLiveSessions,
  scanRouter,
} from "./scan";

beforeEach(() => {
  vi.clearAllMocks();
  router.login.mockResolvedValue(undefined);
  router.systemResource.mockResolvedValue({
    "board-name": "RB4011",
    version: "7.13.3",
    uptime: "3d4h5m6s",
    "free-memory": "182.4 MiB",
    "cpu-load": 7,
  });
  router.radiusClientConfigured.mockResolvedValue(true);
  router.pppRadiusEnabled.mockResolvedValue(true);
  router.hotspotRadiusEnabled.mockResolvedValue(false);
  router.coaIncomingEnabled.mockResolvedValue(true);
  router.activePppSessions.mockResolvedValue([]);
  router.activeHotspotUsers.mockResolvedValue([]);
});

describe("isAllowedRouterHost", () => {
  it("allows the private addresses a router actually lives on", () => {
    expect(isAllowedRouterHost("10.44.0.2")).toBe(true);
    expect(isAllowedRouterHost("192.168.1.1")).toBe(true);
    expect(isAllowedRouterHost("172.16.9.4")).toBe(true);
    expect(isAllowedRouterHost("127.0.0.1")).toBe(true);
  });

  it("refuses the link-local range, where the cloud metadata service lives", () => {
    // A platform that can be told to connect to 169.254.169.254 will hand
    // back somebody else's credentials to whoever asked, and no router is
    // ever addressed there.
    expect(isAllowedRouterHost("169.254.169.254")).toBe(false);
    expect(isAllowedRouterHost("169.254.0.1")).toBe(false);
  });

  it("refuses anything that is not an address", () => {
    expect(isAllowedRouterHost("")).toBe(false);
    expect(isAllowedRouterHost("router.example.com")).toBe(false);
    expect(isAllowedRouterHost("10.44.0")).toBe(false);
    expect(isAllowedRouterHost("10.44.0.256")).toBe(false);
    expect(isAllowedRouterHost("0.0.0.0")).toBe(false);
    expect(isAllowedRouterHost("224.0.0.1")).toBe(false);
  });
});

describe("identityFromResource", () => {
  it("takes the board name as the model when there is one", () => {
    const identity = identityFromResource({
      "board-name": "hAP ac²",
      version: "7.13.3",
      uptime: "1h2m3s",
    });

    expect(identity.model).toBe("hAP ac²");
    expect(identity.version).toBe("7.13.3");
    expect(identity.uptime).toBe("1h2m3s");
  });

  it("copes with a router that answers with nothing", () => {
    const identity = identityFromResource({});
    expect(identity.model).toBeNull();
    expect(identity.version).toBeNull();
  });
});

describe("scanRouter", () => {
  it("reports the identity, the wiring and the sessions", async () => {
    const scan = await scanRouter({
      host: "10.44.0.2",
      username: "admin",
      password: "pass",
      radiusIp: "10.44.0.1",
    });

    expect(scan.ok).toBe(true);
    expect(scan.identity?.model).toBe("RB4011");
    expect(scan.wiring?.pppRadius).toBe(true);
    expect(scan.wiring?.hotspotRadius).toBe(false);
    expect(scan.error).toBeNull();
    expect(router.close).toHaveBeenCalled();
  });

  it("says the RADIUS client is unknown when it was not told where to look", async () => {
    // "Unknown" and "not set" are different answers, and reporting a
    // client that was never looked for as "not configured" is worse than
    // saying nothing.
    const scan = await scanRouter({
      host: "10.44.0.2",
      username: "admin",
      password: "pass",
    });

    expect(scan.wiring?.radiusClient).toBeNull();
    expect(router.radiusClientConfigured).not.toHaveBeenCalled();
  });

  it("reports a failure instead of throwing", async () => {
    router.login.mockRejectedValue(new Error("RouterOS login failed: invalid credentials"));

    const scan = await scanRouter({
      host: "10.44.0.2",
      username: "admin",
      password: "wrong",
    });

    expect(scan.ok).toBe(false);
    expect(scan.error).toContain("invalid credentials");
    expect(scan.identity).toBeNull();
    // The socket is closed even when the scan failed.
    expect(router.close).toHaveBeenCalled();
  });
});

describe("readLiveSessions", () => {
  it("keeps PPPoE and hotspot apart", async () => {
    router.activePppSessions.mockResolvedValue([
      {
        ".id": "*1",
        name: "acc0001",
        address: "10.44.0.55",
        "caller-id": "AA:BB:CC:DD:EE:FF",
        uptime: "1h2m3s",
        bytes: "100/200",
      },
    ]);
    router.activeHotspotUsers.mockResolvedValue([
      {
        ".id": "*2",
        name: "voucher-7",
        address: "10.44.0.60",
        "mac-address": "11:22:33:44:55:66",
        uptime: "45s",
        "bytes-in": "10",
        "bytes-out": "20",
      },
    ]);

    const sessions = await readLiveSessions(router as never);

    expect(sessions).toHaveLength(2);

    const pppoe = sessions.find((s) => s.accessType === "pppoe")!;
    expect(pppoe.username).toBe("acc0001");
    expect(pppoe.ipAddress).toBe("10.44.0.55");
    expect(pppoe.macAddress).toBe("AA:BB:CC:DD:EE:FF");
    expect(pppoe.uptimeSeconds).toBe(3723);
    expect(pppoe.bytesIn).toBe("100");
    expect(pppoe.bytesOut).toBe("200");

    const hotspot = sessions.find((s) => s.accessType === "hotspot")!;
    expect(hotspot.username).toBe("voucher-7");
    expect(hotspot.bytesIn).toBe("10");
    expect(hotspot.bytesOut).toBe("20");
  });
});
