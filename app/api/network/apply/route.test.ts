/**
 * Tests for the wiring step: /api/network/apply.
 *
 * This is the endpoint that reaches out and changes a real router, so it
 * is the one with the most ways to go wrong in ways that are hard to
 * notice. It has to refuse politely when the operator has not finished
 * setting the router up, it has to hand RouterOS the *decrypted* shared
 * secret and nothing else, and it has to record honestly whether the
 * router ended up wired.
 *
 * The RouterOS client is mocked, so no socket is opened and no router is
 * contacted. What is asserted here is the conversation the platform has
 * with that client, and the verdict it writes down afterwards.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { POST } from "./route";
import { apiStaff, apiPermission, type StaffSession } from "@/lib/auth";
import { withTenant, type TenantClient } from "@/lib/db";
import { RouterOsClient } from "@/lib/network/routeros";
import { encryptSecret, secretContext } from "@/lib/crypto";

vi.mock("@/lib/auth", () => ({ apiStaff: vi.fn(), apiPermission: vi.fn() }));
vi.mock("@/lib/db", () => ({ withTenant: vi.fn() }));

/**
 * The RouterOS client, mocked.
 *
 * vi.hoisted is needed because the mock factory for the module below
 * runs before the body of this file, and it has to hand back one object
 * that every test can inspect.
 */
const { router } = vi.hoisted(() => ({
  router: {
    login: vi.fn(),
    configureRadius: vi.fn(),
    verifyRadiusWiring: vi.fn(),
    close: vi.fn(),
  },
}));

vi.mock("@/lib/network/routeros", () => ({
  RouterOsClient: vi.fn(() => router),
}));

/** A 32-byte hex key, the same shape the diagnostic endpoint recommends. */
const HEX_KEY =
  "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
const TENANT_ID = "tenant-1";
const RADIUS_SERVER_IP = "10.0.0.9";
const SHARED_SECRET = "shared-secret";
const ROUTER_PASSWORD = "router-pass";

const SESSION: StaffSession = {
  staffUserId: "staff-1",
  tenantId: TENANT_ID,
  email: "ops@example.co.ke",
  fullName: "Ops Person",
  role: "admin",
  tenantName: "Example ISP",
  sessionId: "session-1",
};

/** What the wiring steps report. */
const CHANGES = [
  { step: "radius client", action: "created", detail: RADIUS_SERVER_IP },
  { step: "coa incoming", action: "updated", detail: "accept=yes port=3799" },
];

/** What the verification finds. */
const CHECKS = [
  {
    step: "radius client points at the RADIUS server",
    ok: true,
    detail: RADIUS_SERVER_IP,
  },
  { step: "ppp authenticates against RADIUS", ok: true, detail: "yes" },
];

/**
 * The transaction client, by hand.
 *
 * Only the methods the route calls exist here. Every one of them is a
 * vi.fn() so a test can say exactly what the database answered.
 */
function fakeTx() {
  return {
    nasDevice: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    tenant: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    // The route writes an audit row when the wiring finishes, so that the
    // operator can find out later what the platform did to their router.
    auditLog: {
      create: vi.fn(),
    },
  };
}

type FakeTx = ReturnType<typeof fakeTx>;

let tx: FakeTx;

const ORIGINAL_ROUTEROS_USER = process.env.ROUTEROS_USER;
const ORIGINAL_ROUTEROS_PASSWORD = process.env.ROUTEROS_PASSWORD;

/** A secret as the platform stores it: encrypted, bound to tenant+column. */
function stored(plaintext: string, field: "radius_secret" | "router_password") {
  return encryptSecret(plaintext, { context: secretContext(TENANT_ID, field) });
}

/** A router row as it comes back from the database. */
function deviceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "device-1",
    name: "Branch Router",
    nasName: "10.0.0.1",
    radiusSecret: stored(SHARED_SECRET, "radius_secret"),
    routerUsername: "admin",
    routerPassword: stored(ROUTER_PASSWORD, "router_password"),
    ipAddress: "10.0.0.1",
    coaPort: 3799,
    vendor: "mikrotik",
    radiusServerIp: null,
    ...overrides,
  };
}

/**
 * Who is calling.
 *
 * The auth module answers with either a session or a refusal, and the two
 * refusals mean different things: 401 is "sign in", 403 is "do not
 * bother". These helpers set both shapes of answer so a test can talk
 * about the caller rather than about the function the route happens to
 * call.
 */
function signedIn(session: StaffSession = SESSION) {
  vi.mocked(apiStaff).mockResolvedValue(session);
  vi.mocked(apiPermission).mockResolvedValue({ ok: true, session });
}

function signedOut() {
  vi.mocked(apiStaff).mockResolvedValue(null);
  vi.mocked(apiPermission).mockResolvedValue({
    ok: false,
    status: 401,
    error: "unauthorised",
  });
}

function forbidden() {
  vi.mocked(apiStaff).mockResolvedValue(null);
  vi.mocked(apiPermission).mockResolvedValue({
    ok: false,
    status: 403,
    error: "forbidden",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APP_ENCRYPTION_KEY = HEX_KEY;
  // The environment credentials are a fallback, and a fallback that is
  // present in the environment would quietly change what these tests mean.
  delete process.env.ROUTEROS_USER;
  delete process.env.ROUTEROS_PASSWORD;

  tx = fakeTx();
  vi.mocked(withTenant).mockImplementation(
    async (_tenantId, fn) => fn(tx as unknown as TenantClient),
  );
  signedIn();

  router.login.mockReset().mockResolvedValue(undefined);
  router.configureRadius.mockReset().mockResolvedValue(CHANGES);
  router.verifyRadiusWiring.mockReset().mockResolvedValue(CHECKS);
  router.close.mockReset();
});

afterAll(() => {
  if (ORIGINAL_ROUTEROS_USER === undefined) delete process.env.ROUTEROS_USER;
  else process.env.ROUTEROS_USER = ORIGINAL_ROUTEROS_USER;
  if (ORIGINAL_ROUTEROS_PASSWORD === undefined)
    delete process.env.ROUTEROS_PASSWORD;
  else process.env.ROUTEROS_PASSWORD = ORIGINAL_ROUTEROS_PASSWORD;
});

/** A request with a form body, the way the dashboard posts one. */
function applyRequest(fields: Record<string, string>): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return new Request("http://localhost/api/network/apply", {
    method: "POST",
    body: form,
  });
}

async function readJson(res: Response) {
  const text = await res.text();
  return { text, body: JSON.parse(text) as Record<string, unknown> };
}

describe("POST /api/network/apply", () => {
  it("returns 401 when there is no session", async () => {
    signedOut();

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(res.status).toBe(401);
    const { body } = await readJson(res);
    expect(body.error).toBe("unauthorised");
    expect(tx.nasDevice.findFirst).not.toHaveBeenCalled();
    expect(router.login).not.toHaveBeenCalled();
  });

  it("returns 403 when the caller may not manage the network", async () => {
    forbidden();

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(res.status).toBe(403);
    const { body } = await readJson(res);
    expect(body.error).toBe("forbidden");
    expect(tx.nasDevice.findFirst).not.toHaveBeenCalled();
    expect(router.login).not.toHaveBeenCalled();
  });

  it("returns 400 when no router is named", async () => {
    const res = await POST(applyRequest({}));

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("which router?");
  });

  it("returns 404 when the router is not registered", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(null);

    const res = await POST(applyRequest({ nasDeviceId: "device-missing" }));

    expect(res.status).toBe(404);
    const { body } = await readJson(res);
    expect(body.error).toBe("that router is not registered");
    expect(router.login).not.toHaveBeenCalled();
  });

  it("returns 400 when no RADIUS server is configured anywhere", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({ radiusServerIp: null });

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(String(body.error)).toMatch(/no RADIUS server is configured/);
    expect(router.login).not.toHaveBeenCalled();
  });

  it("returns 400 when the router has no shared secret", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(
      deviceRow({ radiusSecret: null }),
    );
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("no shared secret is configured for this router");
    expect(router.login).not.toHaveBeenCalled();
  });

  it("returns 400 when the shared secret cannot be decrypted", async () => {
    // A value that was never encrypted — a different key, or a row written
    // by an older build. The operator has to be told which.
    tx.nasDevice.findFirst.mockResolvedValue(
      deviceRow({ radiusSecret: "not-encrypted-at-all" }),
    );
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(String(body.error)).toMatch(/APP_ENCRYPTION_KEY/);
    expect(router.login).not.toHaveBeenCalled();
  });

  it("returns 400 when no RouterOS credentials are available at all", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(
      deviceRow({ routerUsername: null, routerPassword: null }),
    );
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(String(body.error)).toMatch(/no RouterOS credentials/);
    expect(router.login).not.toHaveBeenCalled();
  });

  it("falls back to the environment RouterOS credentials", async () => {
    process.env.ROUTEROS_USER = "env-admin";
    process.env.ROUTEROS_PASSWORD = "env-pass";
    tx.nasDevice.findFirst.mockResolvedValue(
      deviceRow({ routerUsername: null, routerPassword: null }),
    );
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(res.status).toBe(200);
    expect(RouterOsClient).toHaveBeenCalledWith({
      host: "10.0.0.1",
      username: "env-admin",
      password: "env-pass",
      timeoutMs: 10000,
    });
  });

  it("wires the router to the RADIUS server", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(res.status).toBe(200);
    expect(router.login).toHaveBeenCalledTimes(1);

    // The secret is written to the router decrypted — RouterOS stores it
    // in the clear, so there is nothing to be gained by sending ciphertext.
    expect(router.configureRadius).toHaveBeenCalledWith({
      serverIp: RADIUS_SERVER_IP,
      secret: SHARED_SECRET,
      coaPort: 3799,
    });
  });

  it("uses the router's own RADIUS server when it has one", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(
      deviceRow({ radiusServerIp: "10.0.0.8" }),
    );
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(router.configureRadius).toHaveBeenCalledWith({
      serverIp: "10.0.0.8",
      secret: SHARED_SECRET,
      coaPort: 3799,
    });
  });

  it("logs in with the router's own credentials", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(RouterOsClient).toHaveBeenCalledWith({
      host: "10.0.0.1",
      username: "admin",
      password: ROUTER_PASSWORD,
      timeoutMs: 10000,
    });
  });

  it("verifies the wiring afterwards", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(router.verifyRadiusWiring).toHaveBeenCalledWith({
      serverIp: RADIUS_SERVER_IP,
      coaPort: 3799,
    });
    // The connection is closed either way.
    expect(router.close).toHaveBeenCalledTimes(1);
  });

  it("returns the changes and the checks", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    const { body } = await readJson(res);
    expect(body.ok).toBe(true);
    expect(body.changes).toEqual(CHANGES);
    expect(body.checks).toEqual(CHECKS);
    expect(body.serverIp).toBe(RADIUS_SERVER_IP);
    expect(body.error).toBeNull();
    expect(body.device).toEqual({
      id: "device-1",
      name: "Branch Router",
      host: "10.0.0.1",
    });
  });

  it("never returns the shared secret", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    const { text } = await readJson(res);
    expect(text).not.toContain(SHARED_SECRET);
    expect(text).not.toContain(ROUTER_PASSWORD);
  });

  it("records the router as wired when every check passes", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });

    await POST(applyRequest({ nasDeviceId: "device-1" }));

    expect(tx.nasDevice.update).toHaveBeenCalledTimes(1);
    const payload = tx.nasDevice.update.mock.calls[0]![0] as {
      where: { id: string };
      data: Record<string, unknown>;
    };
    expect(payload.where.id).toBe("device-1");
    expect(payload.data.wiringStatus).toBe("wired");
    expect(payload.data.lastVerifiedAt).toBeInstanceOf(Date);
  });

  it("records the router as broken when a check fails", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });
    router.verifyRadiusWiring.mockResolvedValue([
      {
        step: "ppp authenticates against RADIUS",
        ok: false,
        detail: "no — the router authenticates subscribers locally",
      },
    ]);

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    const { body } = await readJson(res);
    expect(body.ok).toBe(false);

    const payload = tx.nasDevice.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(payload.data.wiringStatus).toBe("broken");
  });

  it("records the router as broken when the router refuses the connection", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.tenant.findUnique.mockResolvedValue({
      radiusServerIp: RADIUS_SERVER_IP,
    });
    router.login.mockRejectedValue(new Error("RouterOS login failed"));

    const res = await POST(applyRequest({ nasDeviceId: "device-1" }));

    const { body } = await readJson(res);
    expect(body.ok).toBe(false);
    expect(body.error).toBe("RouterOS login failed");

    const payload = tx.nasDevice.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(payload.data.wiringStatus).toBe("broken");
    // The socket is closed even when the login failed.
    expect(router.close).toHaveBeenCalledTimes(1);
  });
});
