/**
 * Tests for the router probe: /api/network/probe.
 *
 * This endpoint takes an address and a set of credentials and opens an
 * outbound connection to it, so it is the one endpoint in the platform that
 * can be pointed at a host of the caller's choosing. Three things have to
 * hold, and they are what these tests check:
 *
 *   1. it is behind the network permission, not merely behind "is this
 *      anybody at all",
 *   2. it refuses an address it should not reach, in particular the
 *      link-local range where a cloud instance keeps its metadata service,
 *   3. it never answers with the password it was given.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

const { scanRouter, isAllowedRouterHost } = vi.hoisted(() => ({
  scanRouter: vi.fn(),
  isAllowedRouterHost: vi.fn(() => true),
}));

vi.mock("@/lib/network/scan", () => ({
  scanRouter,
  isAllowedRouterHost,
}));

vi.mock("@/lib/auth", () => ({
  apiPermission: vi.fn(),
}));

import { POST } from "./route";
import { apiPermission } from "@/lib/auth";

const SESSION = {
  staffUserId: "staff-1",
  tenantId: "tenant-1",
  email: "ops@example.co.ke",
  fullName: "Ops Person",
  role: "admin" as const,
  tenantName: "Example ISP",
  sessionId: "session-1",
};

const SCAN = {
  ok: true,
  host: "10.44.0.2",
  identity: {
    model: "RB4011",
    version: "7.13.3",
    uptime: "3d4h5m6s",
    freeMemory: "182.4 MiB",
    cpuLoad: "7",
  },
  wiring: {
    radiusClient: true,
    pppRadius: true,
    hotspotRadius: false,
    coaIncoming: true,
  },
  sessions: [],
  error: null,
  durationMs: 42,
};

beforeEach(() => {
  vi.clearAllMocks();
  isAllowedRouterHost.mockReturnValue(true);
  scanRouter.mockResolvedValue(SCAN);
  vi.mocked(apiPermission).mockResolvedValue({
    ok: true,
    session: SESSION,
  } as never);
});

/** A JSON request with the given body. */
function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/network/probe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/network/probe", () => {
  it("refuses an unauthenticated caller", async () => {
    vi.mocked(apiPermission).mockResolvedValue({
      ok: false,
      status: 401,
      error: "unauthorised",
    } as never);

    const response = await POST(jsonRequest({ host: "10.44.0.2" }));

    expect(response.status).toBe(401);
    expect(scanRouter).not.toHaveBeenCalled();
  });

  it("refuses a caller without the network permission", async () => {
    vi.mocked(apiPermission).mockResolvedValue({
      ok: false,
      status: 403,
      error: "forbidden",
    } as never);

    const response = await POST(jsonRequest({ host: "10.44.0.2" }));

    expect(response.status).toBe(403);
    expect(scanRouter).not.toHaveBeenCalled();
  });

  it("asks for the network permission specifically", async () => {
    await POST(
      jsonRequest({
        host: "10.44.0.2",
        username: "admin",
        password: "secret",
      }),
    );

    expect(apiPermission).toHaveBeenCalledWith("manageNetwork");
  });

  it("refuses an address it is not allowed to reach", async () => {
    isAllowedRouterHost.mockReturnValue(false);

    const response = await POST(
      jsonRequest({
        host: "169.254.169.254",
        username: "admin",
        password: "secret",
      }),
    );

    expect(response.status).toBe(400);
    expect(scanRouter).not.toHaveBeenCalled();
  });

  it("refuses a request with no address", async () => {
    const response = await POST(
      jsonRequest({ username: "admin", password: "secret" }),
    );

    expect(response.status).toBe(400);
    expect(scanRouter).not.toHaveBeenCalled();
  });

  it("refuses a request with no credentials", async () => {
    const response = await POST(jsonRequest({ host: "10.44.0.2" }));

    expect(response.status).toBe(400);
    expect(scanRouter).not.toHaveBeenCalled();
  });

  it("scans the router and reports what it found", async () => {
    const response = await POST(
      jsonRequest({
        host: "10.44.0.2",
        username: "admin",
        password: "secret",
        radiusIp: "10.44.0.1",
      }),
    );

    expect(response.status).toBe(200);
    expect(scanRouter).toHaveBeenCalledWith({
      host: "10.44.0.2",
      port: undefined,
      username: "admin",
      password: "secret",
      radiusIp: "10.44.0.1",
      timeoutMs: 8000,
    });

    const payload = await response.json();
    expect(payload.identity.model).toBe("RB4011");
    expect(payload.wiring.pppRadius).toBe(true);
  });

  it("never answers with the password it was given", async () => {
    const response = await POST(
      jsonRequest({
        host: "10.44.0.2",
        username: "admin",
        password: "super-secret-value",
      }),
    );

    const body = await response.text();
    expect(body).not.toContain("super-secret-value");
  });

  it("reads a form post as well as JSON", async () => {
    const form = new FormData();
    form.set("host", "10.44.0.2");
    form.set("username", "admin");
    form.set("password", "secret");

    const response = await POST(
      new Request("http://localhost/api/network/probe", {
        method: "POST",
        body: form,
      }),
    );

    expect(response.status).toBe(200);
    expect(scanRouter).toHaveBeenCalledWith(
      expect.objectContaining({ host: "10.44.0.2", username: "admin" }),
    );
  });

  it("reports a scan that failed as a result, not as an error", async () => {
    scanRouter.mockResolvedValue({
      ...SCAN,
      ok: false,
      identity: null,
      wiring: null,
      error: "RouterOS login failed: invalid credentials",
    });

    const response = await POST(
      jsonRequest({
        host: "10.44.0.2",
        username: "admin",
        password: "wrong",
      }),
    );

    // The probe did its job. The answer is "that did not work".
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.ok).toBe(false);
    expect(payload.error).toContain("invalid credentials");
  });
});
