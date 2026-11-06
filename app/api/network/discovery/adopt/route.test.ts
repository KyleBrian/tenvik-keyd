/**
 * Tests for the adoption endpoint: /api/network/discovery/adopt.
 *
 * THE FOUR THINGS THIS ENDPOINT CAN GET WRONG
 *
 *   1. ADOPTING SOMEBODY ELSE'S DEVICE. The device is looked up inside
 *      the session's own tenant, so a device belonging to another
 *      operator is not found and cannot be adopted.
 *
 *   2. CHANGING THE ROUTER WITHOUT BEING ASKED. The RADIUS configuration
 *      is only written when the request says so.
 *
 *   3. ECHOING THE PASSWORD. It is used for one connection and dropped.
 *
 *   4. LETTING ANYBODY IN. The endpoint writes to a live device, so it
 *      needs the same permission the rest of the network surface needs.
 *
 * The session and the database are mocked. The adoption itself is mocked
 * too, because what is being tested here is the endpoint's behaviour and
 * not the RouterOS conversation — which has its own test.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { POST } from "./route";
import { apiPermission, type StaffSession } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { adoptDevice } from "@/lib/network/discovery/adopt";

vi.mock("@/lib/auth", () => ({
  apiStaff: vi.fn(),
  apiPermission: vi.fn(),
  auditContext: vi.fn().mockReturnValue({
    tenantId: "tenant-1",
    actorStaffId: "staff-1",
    actorRole: "admin",
    actorEmail: "ops@example.co.ke",
    ip: null,
    userAgent: null,
    requestId: null,
  }),
}));
vi.mock("@/lib/db", () => ({ withTenant: vi.fn() }));
vi.mock("@/lib/network/discovery/adopt", () => ({ adoptDevice: vi.fn() }));

// The rate limiter keeps its own counters in the database. It is not
// what this test is about, and a limiter that touches the database would
// make the test depend on one.
vi.mock("@/lib/rate-limit", () => ({
  limit: vi.fn().mockResolvedValue(null),
  BUDGETS: { general: { ip: { limit: 1, windowMs: 1 } } },
}));

const SESSION: StaffSession = {
  staffUserId: "staff-1",
  tenantId: "tenant-1",
  email: "ops@example.co.ke",
  fullName: "Ops Person",
  role: "admin",
  tenantName: "Example ISP",
  sessionId: "session-1",
};

function signedIn(session: StaffSession = SESSION) {
  vi.mocked(apiPermission).mockResolvedValue({ ok: true, session });
}

function signedOut() {
  vi.mocked(apiPermission).mockResolvedValue({
    ok: false,
    status: 401,
    error: "unauthorised",
  });
}

function forbidden() {
  vi.mocked(apiPermission).mockResolvedValue({
    ok: false,
    status: 403,
    error: "forbidden",
  });
}

/** A successful adoption. */
function adoption(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    outcome: "created",
    device: {
      id: "nas-1",
      name: "Westlands Core",
      nasName: "10.0.0.1",
      ipAddress: "10.0.0.1",
      siteId: "site-1",
    },
    facts: {
      model: "CCR2004-1G-12S+2XS",
      osVersion: "7.14.3",
      serialNumber: "H20231012ABC",
      identity: "Westlands Core",
      macAddress: "D4:CA:6D:11:22:33",
      ipAddress: "10.0.0.1",
      apiPort: 8728,
      uptime: "3w2d1h",
    },
    radiusApplied: false,
    radiusReason: "the RADIUS settings were left alone",
    matchedBy: null,
    error: null,
    detail: "registered CCR2004-1G-12S+2XS at 10.0.0.1",
    timings: {},
    ...overrides,
  };
}

/** A request with a JSON body. */
function jsonRequest(body: Record<string, unknown>): Request {
  return new Request("https://platform.example/api/network/discovery/adopt", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(withTenant).mockResolvedValue(undefined as never);
  signedIn();
});

describe("adopting a device", () => {
  it("needs the permission", async () => {
    forbidden();

    const response = await POST(jsonRequest({ deviceId: "discovered-1" }));

    expect(response.status).toBe(403);
    expect(vi.mocked(adoptDevice)).not.toHaveBeenCalled();
  });

  it("refuses an anonymous caller", async () => {
    signedOut();

    const response = await POST(jsonRequest({ deviceId: "discovered-1" }));

    expect(response.status).toBe(401);
    expect(vi.mocked(adoptDevice)).not.toHaveBeenCalled();
  });

  it("refuses a caller who may not manage the network", async () => {
    forbidden();

    const response = await POST(jsonRequest({ deviceId: "discovered-1" }));

    expect(response.status).toBe(403);
    expect(vi.mocked(adoptDevice)).not.toHaveBeenCalled();
  });

  it("asks which device", async () => {
    const response = await POST(jsonRequest({}));

    expect(response.status).toBe(400);
    expect(vi.mocked(adoptDevice)).not.toHaveBeenCalled();
  });

  it("adopts the device in the session's own tenant", async () => {
    vi.mocked(adoptDevice).mockResolvedValue(adoption() as never);

    const response = await POST(
      jsonRequest({ deviceId: "discovered-1", password: "router-pass" }),
    );

    expect(response.status).toBe(201);
    expect(vi.mocked(adoptDevice)).toHaveBeenCalledTimes(1);

    const call = vi.mocked(adoptDevice).mock.calls[0]![0] as {
      tenantId: string;
      deviceId: string;
      password: string | null;
    };

    expect(call.tenantId).toBe("tenant-1");
    expect(call.deviceId).toBe("discovered-1");
    expect(call.password).toBe("router-pass");
  });

  it("does not apply the RADIUS configuration unless it is asked for", async () => {
    vi.mocked(adoptDevice).mockResolvedValue(adoption() as never);

    await POST(jsonRequest({ deviceId: "discovered-1", password: "router-pass" }));

    const call = vi.mocked(adoptDevice).mock.calls[0]![0] as {
      applyRadius: boolean;
    };
    expect(call.applyRadius).toBe(false);
  });

  it("applies the RADIUS configuration when it is asked for", async () => {
    vi.mocked(adoptDevice).mockResolvedValue(
      adoption({ radiusApplied: true, radiusReason: null }) as never,
    );

    await POST(
      jsonRequest({
        deviceId: "discovered-1",
        password: "router-pass",
        applyRadius: true,
      }),
    );

    const call = vi.mocked(adoptDevice).mock.calls[0]![0] as {
      applyRadius: boolean;
    };
    expect(call.applyRadius).toBe(true);
  });

  it("never echoes the password back", async () => {
    vi.mocked(adoptDevice).mockResolvedValue(adoption() as never);

    const response = await POST(
      jsonRequest({ deviceId: "discovered-1", password: "super-secret-value" }),
    );

    const body = await response.text();
    expect(body).not.toContain("super-secret-value");
  });

  it("reports a failed adoption as a reason, not a crash", async () => {
    vi.mocked(adoptDevice).mockResolvedValue(
      adoption({
        ok: false,
        outcome: null,
        device: null,
        facts: null,
        error: "authentication failed",
        detail: "the router at 10.0.0.1 refused the login",
      }) as never,
    );

    const response = await POST(
      jsonRequest({ deviceId: "discovered-1", password: "wrong" }),
    );

    expect(response.status).toBe(422);

    const body = (await response.json()) as { detail?: string };
    expect(body.detail).toContain("refused the login");
  });

  it("reports an updated router as an update rather than a new one", async () => {
    vi.mocked(adoptDevice).mockResolvedValue(
      adoption({
        outcome: "updated",
        matchedBy: "the MAC address",
        detail: "updated the router already managed by the MAC address",
      }) as never,
    );

    const response = await POST(
      jsonRequest({ deviceId: "discovered-1", password: "router-pass" }),
    );

    expect(response.status).toBe(200);

    const body = (await response.json()) as { outcome?: string };
    expect(body.outcome).toBe("updated");
  });

  it("accepts a form post as well as JSON", async () => {
    vi.mocked(adoptDevice).mockResolvedValue(adoption() as never);

    const form = new FormData();
    form.set("deviceId", "discovered-1");
    form.set("password", "router-pass");
    form.set("applyRadius", "on");

    const response = await POST(
      new Request("https://platform.example/api/network/discovery/adopt", {
        method: "POST",
        body: form,
      }),
    );

    expect(response.status).toBe(201);

    const call = vi.mocked(adoptDevice).mock.calls[0]![0] as {
      deviceId: string;
      applyRadius: boolean;
    };
    expect(call.deviceId).toBe("discovered-1");
    expect(call.applyRadius).toBe(true);
  });
});
