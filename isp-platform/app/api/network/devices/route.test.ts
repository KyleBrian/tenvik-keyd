/**
 * Tests for the router registry: /api/network/devices.
 *
 * The route holds two very different kinds of thing. The ordinary fields —
 * a name, an address, a CoA port — are read back freely, because that is
 * what a dashboard needs to draw a table. The RouterOS password and the
 * RADIUS shared secret are write-only, and most of what follows is about
 * them, because a credential that leaves the platform through a list
 * endpoint is the one failure nobody notices until it matters.
 *
 * Two modules are mocked: the session and the database. Everything else is
 * the real thing — in particular the encryption, because the interesting
 * question is not "was a value passed through encryptSecret" but "what
 * exactly landed in the column".
 *
 * The transaction client is mocked by hand rather than with a library, and
 * it only carries the methods the route actually calls. If the route
 * starts using another one, the test fails loudly instead of quietly
 * receiving undefined.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { GET, POST, PUT } from "./route";
import { apiStaff, apiPermission, type StaffSession } from "@/lib/auth";
import { withTenant, type TenantClient } from "@/lib/db";
import { decryptSecret, encryptSecret, secretContext } from "@/lib/crypto";

// The session and the database are the two doors out of the building.
vi.mock("@/lib/auth", () => ({ apiStaff: vi.fn(), apiPermission: vi.fn() }));
vi.mock("@/lib/db", () => ({ withTenant: vi.fn() }));

/** A 32-byte hex key, the same shape the diagnostic endpoint recommends. */
const HEX_KEY =
  "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
const TENANT_ID = "tenant-1";

const SESSION: StaffSession = {
  staffUserId: "staff-1",
  tenantId: TENANT_ID,
  email: "ops@example.co.ke",
  fullName: "Ops Person",
  role: "admin",
  tenantName: "Example ISP",
  sessionId: "session-1",
};

/**
 * The transaction client, by hand.
 *
 * Only the methods the route calls exist here. Every one of them is a
 * vi.fn() so a test can say exactly what the database answered.
 */
function fakeTx() {
  return {
    nasDevice: {
      // The defaults are the empty answers, so a test that only cares about
      // the permission check does not have to arrange a database row just
      // to get past the mapping. A test that cares sets its own.
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({
        id: "device-1",
        name: "Branch Router",
        nasName: "10.0.0.1",
        wiringStatus: "unknown",
      }),
      update: vi.fn().mockResolvedValue({
        id: "device-1",
        name: "Branch Router",
        hasRouterPassword: true,
        hasRadiusSecret: true,
      }),
    },
    tenant: {
      findUnique: vi.fn().mockResolvedValue(null),
      update: vi.fn().mockResolvedValue({ radiusServerIp: "10.0.0.9" }),
    },
  };
}

type FakeTx = ReturnType<typeof fakeTx>;

let tx: FakeTx;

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
  // encryptSecret reads the key at call time, so it is set here rather than
  // at import time — the module body would run before any test hook.
  process.env.APP_ENCRYPTION_KEY = HEX_KEY;

  tx = fakeTx();
  vi.mocked(withTenant).mockImplementation(
    async (_tenantId, fn) => fn(tx as unknown as TenantClient),
  );
  signedIn();
});

/** A router row as it comes back from the database. */
function deviceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "device-1",
    name: "Branch Router",
    nasName: "10.0.0.1",
    shortName: null,
    vendor: "mikrotik",
    ipAddress: "10.0.0.1",
    coaPort: 3799,
    isActive: true,
    wiringStatus: "unknown",
    lastVerifiedAt: null,
    radiusServerIp: null,
    routerUsername: "admin",
    routerPassword: "enc:v1:salt:iv:tag:ciphertext-of-the-router-password",
    radiusSecret: "enc:v1:salt:iv:tag:ciphertext-of-the-radius-secret",
    ...overrides,
  };
}

/** A request with a form body, the way the dashboard posts one. */
function formRequest(
  url: string,
  method: "POST" | "PUT",
  fields: Record<string, string>,
): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return new Request(`http://localhost${url}`, { method, body: form });
}

/**
 * Read a response as text and as JSON.
 *
 * Both are needed: the text is what proves a secret is absent from the
 * body, because a JSON round-trip could hide a field the test did not
 * think to look at.
 */
async function readJson(res: Response) {
  const text = await res.text();
  return { text, body: JSON.parse(text) as Record<string, unknown> };
}

describe("GET /api/network/devices", () => {
  it("returns 401 when there is no session", async () => {
    signedOut();

    const res = await GET();

    expect(res.status).toBe(401);
    const { body } = await readJson(res);
    expect(body.error).toBe("unauthorised");
    // Nothing was asked of the database on behalf of nobody.
    expect(withTenant).not.toHaveBeenCalled();
  });

  it("returns 403 when the caller may not see the network", async () => {
    forbidden();

    const res = await GET();

    expect(res.status).toBe(403);
    const { body } = await readJson(res);
    expect(body.error).toBe("forbidden");
    expect(withTenant).not.toHaveBeenCalled();
  });

  it("asks for permission to view the network", async () => {
    await GET();

    expect(apiPermission).toHaveBeenCalledWith("viewNetwork");
  });

  it("returns the routers this tenant has", async () => {
    tx.nasDevice.findMany.mockResolvedValue([
      deviceRow({ id: "device-1", name: "Branch Router", nasName: "10.0.0.1" }),
      deviceRow({
        id: "device-2",
        name: "Core Router",
        nasName: "10.0.0.2",
        wiringStatus: "wired",
      }),
    ]);

    const res = await GET();

    expect(res.status).toBe(200);
    const { body } = await readJson(res);
    const devices = body.devices as Record<string, unknown>[];
    expect(devices).toHaveLength(2);
    expect(devices[0]!.name).toBe("Branch Router");
    expect(devices[0]!.nasName).toBe("10.0.0.1");
    expect(devices[1]!.wiringStatus).toBe("wired");
    // The read is scoped to the tenant in the session, not to a tenant
    // named in the request.
    expect(withTenant).toHaveBeenCalledWith(TENANT_ID, expect.any(Function));
  });

  it("never returns a secret", async () => {
    // The row carries both credentials, exactly as it would in the table.
    tx.nasDevice.findMany.mockResolvedValue([deviceRow()]);

    const res = await GET();
    const { text, body } = await readJson(res);
    const device = (body.devices as Record<string, unknown>[])[0]!;

    // The dashboard is told which credentials exist, not what they are.
    expect(device.hasRouterPassword).toBe(true);
    expect(device.hasRadiusSecret).toBe(true);

    // Neither the stored ciphertext nor any part of it is in the body.
    expect(text).not.toContain(
      "enc:v1:salt:iv:tag:ciphertext-of-the-router-password",
    );
    expect(text).not.toContain("ciphertext-of-the-router-password");
    expect(text).not.toContain(
      "enc:v1:salt:iv:tag:ciphertext-of-the-radius-secret",
    );
    expect(text).not.toContain("ciphertext-of-the-radius-secret");

    // The fields are not there under any other name either.
    expect(Object.keys(device)).not.toContain("routerPassword");
    expect(Object.keys(device)).not.toContain("radiusSecret");
  });

  it("never returns a plaintext password", async () => {
    tx.nasDevice.findMany.mockResolvedValue([
      deviceRow({
        // Even if something upstream stored a secret in the clear, the
        // endpoint must not hand it back out.
        routerPassword: "SuperSecret123!",
        radiusSecret: "SuperSecret123!",
      }),
    ]);

    const res = await GET();
    const { text, body } = await readJson(res);
    const device = (body.devices as Record<string, unknown>[])[0]!;

    expect(text).not.toContain("SuperSecret123!");
    expect(device.hasRouterPassword).toBe(true);
    expect(device.hasRadiusSecret).toBe(true);
  });

  it("says a credential is missing rather than returning an empty one", async () => {
    tx.nasDevice.findMany.mockResolvedValue([
      deviceRow({ routerPassword: null, radiusSecret: null }),
    ]);

    const res = await GET();
    const { body } = await readJson(res);
    const device = (body.devices as Record<string, unknown>[])[0]!;

    expect(device.hasRouterPassword).toBe(false);
    expect(device.hasRadiusSecret).toBe(false);
    expect(device.routerUsername).toBe("admin");
  });
});

describe("POST /api/network/devices", () => {
  it("returns 401 when there is no session", async () => {
    signedOut();

    const res = await POST(
      formRequest("/api/network/devices", "POST", { name: "Branch" }),
    );

    expect(res.status).toBe(401);
    const { body } = await readJson(res);
    expect(body.error).toBe("unauthorised");
    expect(tx.nasDevice.create).not.toHaveBeenCalled();
  });

  it("returns 403 when the caller may not manage the network", async () => {
    forbidden();

    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
      }),
    );

    expect(res.status).toBe(403);
    const { body } = await readJson(res);
    expect(body.error).toBe("forbidden");
    expect(tx.nasDevice.create).not.toHaveBeenCalled();
  });

  it("asks for permission to manage the network", async () => {
    await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
      }),
    );

    expect(apiPermission).toHaveBeenCalledWith("manageNetwork");
  });

  it("returns 400 when the name is missing", async () => {
    const res = await POST(
      formRequest("/api/network/devices", "POST", { nasName: "10.0.0.1" }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the router needs a name");
    expect(tx.nasDevice.create).not.toHaveBeenCalled();
  });

  it("returns 400 when the name is only whitespace", async () => {
    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "   ",
        nasName: "10.0.0.1",
      }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the router needs a name");
  });

  it("returns 400 when the address is missing", async () => {
    const res = await POST(
      formRequest("/api/network/devices", "POST", { name: "Branch Router" }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the router needs an address or a hostname");
    expect(tx.nasDevice.create).not.toHaveBeenCalled();
  });

  it("returns 400 when the CoA port is not a number", async () => {
    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
        coaPort: "not-a-port",
      }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the CoA port is not a port number");
  });

  it("returns 400 when the CoA port is out of range", async () => {
    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
        coaPort: "70000",
      }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the CoA port is not a port number");
  });

  it("returns 400 when the CoA port is zero", async () => {
    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
        coaPort: "0",
      }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the CoA port is not a port number");
  });

  it("returns 400 when the address is a URL", async () => {
    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "https://10.0.0.1",
      }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the router needs an address or a hostname");
    expect(tx.nasDevice.create).not.toHaveBeenCalled();
  });

  it("returns 400 when the address holds characters an address cannot hold", async () => {
    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1 router",
      }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the router needs an address or a hostname");
  });

  it("stores the RouterOS password and the RADIUS secret encrypted", async () => {
    tx.nasDevice.create.mockResolvedValue({
      id: "device-1",
      name: "Branch Router",
      nasName: "10.0.0.1",
      wiringStatus: "unknown",
    });

    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
        routerUsername: "admin",
        routerPassword: "router-pass",
        radiusSecret: "shared-secret",
      }),
    );

    expect(res.status).toBe(201);
    expect(tx.nasDevice.create).toHaveBeenCalledTimes(1);

    const payload = tx.nasDevice.create.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };

    const storedPassword = payload.data.routerPassword as string;
    const storedSecret = payload.data.radiusSecret as string;

    expect(storedPassword.startsWith("enc:v1:")).toBe(true);
    expect(storedSecret.startsWith("enc:v1:")).toBe(true);

    // The plaintext is nowhere in what is about to be written.
    expect(storedPassword).not.toContain("router-pass");
    expect(storedSecret).not.toContain("shared-secret");
    expect(JSON.stringify(payload)).not.toContain("router-pass");
    expect(JSON.stringify(payload)).not.toContain("shared-secret");

    // And the platform can still read them back: the ciphertext is bound
    // to this tenant and this column.
    expect(
      decryptSecret(storedPassword, {
        context: secretContext(TENANT_ID, "router_password"),
      }),
    ).toBe("router-pass");
    expect(
      decryptSecret(storedSecret, {
        context: secretContext(TENANT_ID, "radius_secret"),
      }),
    ).toBe("shared-secret");
  });

  it("stores the router against the tenant in the session", async () => {
    tx.nasDevice.create.mockResolvedValue({
      id: "device-1",
      name: "Branch Router",
      nasName: "10.0.0.1",
      wiringStatus: "unknown",
    });

    await POST(
      formRequest("/api/network/devices", "POST", {
        name: "  Branch Router  ",
        nasName: "10.0.0.1",
      }),
    );

    const payload = tx.nasDevice.create.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(payload.data.tenantId).toBe(TENANT_ID);
    expect(payload.data.name).toBe("Branch Router");
    expect(payload.data.nasName).toBe("10.0.0.1");
    expect(payload.data.vendor).toBe("mikrotik");
    expect(payload.data.coaPort).toBe(3799);
    expect(payload.data.wiringStatus).toBe("unknown");
  });

  it("returns 201 and the router it created", async () => {
    tx.nasDevice.create.mockResolvedValue({
      id: "device-1",
      name: "Branch Router",
      nasName: "10.0.0.1",
      wiringStatus: "unknown",
    });

    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
      }),
    );

    expect(res.status).toBe(201);
    const { body } = await readJson(res);
    expect(body.device).toEqual({
      id: "device-1",
      name: "Branch Router",
      nasName: "10.0.0.1",
      wiringStatus: "unknown",
    });
  });

  it("returns 409 when the same address is already registered", async () => {
    // Prisma's unique-constraint error.
    tx.nasDevice.create.mockRejectedValue({ code: "P2002" });

    const res = await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
      }),
    );

    expect(res.status).toBe(409);
    const { body } = await readJson(res);
    expect(body.error).toBe("a router with that address is already registered");
  });

  it("does not disguise an unexpected database failure", async () => {
    tx.nasDevice.create.mockRejectedValue(new Error("connection reset"));

    // The route only knows how to answer for the one error it recognises.
    // Anything else must reach the error handler rather than be dressed up
    // as a duplicate address.
    await expect(
      POST(
        formRequest("/api/network/devices", "POST", {
          name: "Branch Router",
          nasName: "10.0.0.1",
        }),
      ),
    ).rejects.toThrow("connection reset");
  });

  it("stores null for a secret that was not submitted", async () => {
    tx.nasDevice.create.mockResolvedValue({
      id: "device-1",
      name: "Branch Router",
      nasName: "10.0.0.1",
      wiringStatus: "unknown",
    });

    await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
      }),
    );

    const payload = tx.nasDevice.create.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    // Not submitted is not the same as empty. An empty string would be a
    // credential the platform believes is configured.
    expect(payload.data.routerPassword).toBeNull();
    expect(payload.data.radiusSecret).toBeNull();
  });

  it("stores null for a secret submitted as an empty string", async () => {
    tx.nasDevice.create.mockResolvedValue({
      id: "device-1",
      name: "Branch Router",
      nasName: "10.0.0.1",
      wiringStatus: "unknown",
    });

    await POST(
      formRequest("/api/network/devices", "POST", {
        name: "Branch Router",
        nasName: "10.0.0.1",
        routerPassword: "",
        radiusSecret: "",
      }),
    );

    const payload = tx.nasDevice.create.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    expect(payload.data.routerPassword).toBeNull();
    expect(payload.data.radiusSecret).toBeNull();
  });
});

describe("PUT /api/network/devices", () => {
  it("returns 401 when there is no session", async () => {
    signedOut();

    const res = await PUT(
      formRequest("/api/network/devices", "PUT", { id: "device-1" }),
    );

    expect(res.status).toBe(401);
    const { body } = await readJson(res);
    expect(body.error).toBe("unauthorised");
    expect(tx.nasDevice.update).not.toHaveBeenCalled();
  });

  it("returns 403 when the caller may not manage the network", async () => {
    forbidden();

    const res = await PUT(
      formRequest("/api/network/devices", "PUT", {
        id: "device-1",
        routerPassword: "router-pass",
      }),
    );

    expect(res.status).toBe(403);
    const { body } = await readJson(res);
    expect(body.error).toBe("forbidden");
    expect(tx.nasDevice.update).not.toHaveBeenCalled();
  });

  it("returns 400 when no router is named", async () => {
    const res = await PUT(
      formRequest("/api/network/devices", "PUT", {
        routerPassword: "router-pass",
      }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("which router?");
  });

  it("returns 404 when the router is not registered", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(null);

    const res = await PUT(
      formRequest("/api/network/devices", "PUT", {
        id: "device-missing",
        routerPassword: "router-pass",
      }),
    );

    expect(res.status).toBe(404);
    const { body } = await readJson(res);
    expect(body.error).toBe("that router is not registered");
    expect(tx.nasDevice.update).not.toHaveBeenCalled();
  });

  it("replaces the password with a new encrypted value", async () => {
    const oldSecret = encryptSecret("old-pass", {
      context: secretContext(TENANT_ID, "router_password"),
    });
    tx.nasDevice.findFirst.mockResolvedValue(
      deviceRow({ routerPassword: oldSecret }),
    );
    tx.nasDevice.update.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) =>
        deviceRow({ routerPassword: data.routerPassword as string }),
    );

    const res = await PUT(
      formRequest("/api/network/devices", "PUT", {
        id: "device-1",
        routerPassword: "new-pass",
      }),
    );

    expect(res.status).toBe(200);
    expect(tx.nasDevice.update).toHaveBeenCalledTimes(1);

    const payload = tx.nasDevice.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    const stored = payload.data.routerPassword as string;

    expect(stored.startsWith("enc:v1:")).toBe(true);
    expect(stored).not.toBe(oldSecret);
    expect(stored).not.toContain("new-pass");
    expect(
      decryptSecret(stored, {
        context: secretContext(TENANT_ID, "router_password"),
      }),
    ).toBe("new-pass");
  });

  it("never returns the new password", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.nasDevice.update.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) =>
        deviceRow({ routerPassword: data.routerPassword as string }),
    );

    const res = await PUT(
      formRequest("/api/network/devices", "PUT", {
        id: "device-1",
        routerPassword: "new-pass",
      }),
    );

    const { text, body } = await readJson(res);
    expect(text).not.toContain("new-pass");
    expect(text).not.toContain("enc:v1:");
    // The dashboard is told that a password is set.
    expect((body.device as Record<string, unknown>).hasRouterPassword).toBe(
      true,
    );
  });

  it("leaves the stored password alone when no new one is submitted", async () => {
    tx.nasDevice.findFirst.mockResolvedValue(deviceRow());
    tx.nasDevice.update.mockResolvedValue(deviceRow());

    const res = await PUT(
      formRequest("/api/network/devices", "PUT", {
        id: "device-1",
        radiusServerIp: "10.0.0.9",
      }),
    );

    expect(res.status).toBe(200);
    const payload = tx.nasDevice.update.mock.calls[0]![0] as {
      data: Record<string, unknown>;
    };
    // The column is not in the update at all, so the stored secret cannot
    // be blanked by a form that did not carry it.
    expect(payload.data.routerPassword).toBeUndefined();
    expect(payload.data.radiusSecret).toBeUndefined();
    expect(payload.data.radiusServerIp).toBe("10.0.0.9");
  });
});
