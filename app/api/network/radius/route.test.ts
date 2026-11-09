/**
 * Tests for the tenant's RADIUS server address: /api/network/radius.
 *
 * This value is pushed into a /radius entry on a MikroTik, so it has to be
 * an address and nothing else. A URL would be accepted by a careless
 * check and then put on the router verbatim, where it never matches
 * anything and every subscriber login fails.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { GET, POST } from "./route";
import { apiStaff, apiPermission, type StaffSession } from "@/lib/auth";
import { withTenant, type TenantClient } from "@/lib/db";

vi.mock("@/lib/auth", () => ({ apiStaff: vi.fn(), apiPermission: vi.fn() }));
vi.mock("@/lib/db", () => ({ withTenant: vi.fn() }));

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
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    tenant: {
      findUnique: vi.fn(),
      update: vi.fn(),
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
  tx = fakeTx();
  vi.mocked(withTenant).mockImplementation(
    async (_tenantId, fn) => fn(tx as unknown as TenantClient),
  );
  signedIn();
});

/** A request with a form body, the way the dashboard posts one. */
function formRequest(fields: Record<string, string>): Request {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return new Request("http://localhost/api/network/radius", {
    method: "POST",
    body: form,
  });
}

async function readJson(res: Response) {
  const text = await res.text();
  return { text, body: JSON.parse(text) as Record<string, unknown> };
}

describe("GET /api/network/radius", () => {
  it("returns 401 when there is no session", async () => {
    signedOut();

    const res = await GET();

    expect(res.status).toBe(401);
    const { body } = await readJson(res);
    expect(body.error).toBe("unauthorised");
    expect(tx.tenant.findUnique).not.toHaveBeenCalled();
  });

  it("returns 403 when the caller may not view the network", async () => {
    forbidden();

    const res = await GET();

    expect(res.status).toBe(403);
    const { body } = await readJson(res);
    expect(body.error).toBe("forbidden");
    expect(tx.tenant.findUnique).not.toHaveBeenCalled();
  });

  it("returns the operator's RADIUS server", async () => {
    tx.tenant.findUnique.mockResolvedValue({
      id: TENANT_ID,
      name: "Example ISP",
      radiusServerIp: "10.0.0.9",
    });

    const res = await GET();

    expect(res.status).toBe(200);
    const { body } = await readJson(res);
    expect(body.radiusServerIp).toBe("10.0.0.9");
    expect(body.name).toBe("Example ISP");
    // The read is scoped to the tenant in the session.
    expect(withTenant).toHaveBeenCalledWith(TENANT_ID, expect.any(Function));
  });

  it("returns nothing when no RADIUS server has been set yet", async () => {
    tx.tenant.findUnique.mockResolvedValue({
      id: TENANT_ID,
      name: "Example ISP",
      radiusServerIp: null,
    });

    const res = await GET();

    expect(res.status).toBe(200);
    const { body } = await readJson(res);
    expect(body.radiusServerIp).toBeNull();
  });
});

describe("POST /api/network/radius", () => {
  it("returns 401 when there is no session", async () => {
    signedOut();

    const res = await POST(formRequest({ radiusServerIp: "10.0.0.9" }));

    expect(res.status).toBe(401);
    const { body } = await readJson(res);
    expect(body.error).toBe("unauthorised");
    expect(tx.tenant.update).not.toHaveBeenCalled();
  });

  it("returns 400 when the address is empty", async () => {
    const res = await POST(formRequest({ radiusServerIp: "" }));

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the address cannot be empty");
    expect(tx.tenant.update).not.toHaveBeenCalled();
  });

  it("returns 400 when the address is only whitespace", async () => {
    const res = await POST(formRequest({ radiusServerIp: "   " }));

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("the address cannot be empty");
  });

  it("returns 400 when the address is a URL", async () => {
    // The value is written into a /radius entry as it stands.
    const res = await POST(
      formRequest({ radiusServerIp: "https://radius.example.com" }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("that is not an address or a hostname");
    expect(tx.tenant.update).not.toHaveBeenCalled();
  });

  it("returns 400 when the address is not an address", async () => {
    const res = await POST(
      formRequest({ radiusServerIp: "radius server 10.0.0.9" }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("that is not an address or a hostname");
  });

  it("returns 400 when the address carries a path", async () => {
    const res = await POST(
      formRequest({ radiusServerIp: "radius.example.com/admin" }),
    );

    expect(res.status).toBe(400);
    const { body } = await readJson(res);
    expect(body.error).toBe("that is not an address or a hostname");
  });

  it("updates the tenant and returns the new address", async () => {
    tx.tenant.update.mockResolvedValue({ radiusServerIp: "10.0.0.9" });

    const res = await POST(formRequest({ radiusServerIp: "10.0.0.9" }));

    expect(res.status).toBe(200);
    expect(tx.tenant.update).toHaveBeenCalledWith({
      where: { id: TENANT_ID },
      data: { radiusServerIp: "10.0.0.9" },
      select: { radiusServerIp: true },
    });

    const { body } = await readJson(res);
    expect(body.radiusServerIp).toBe("10.0.0.9");
  });

  it("accepts a hostname", async () => {
    tx.tenant.update.mockResolvedValue({
      radiusServerIp: "radius.example.com",
    });

    const res = await POST(
      formRequest({ radiusServerIp: "radius.example.com" }),
    );

    expect(res.status).toBe(200);
    const { body } = await readJson(res);
    expect(body.radiusServerIp).toBe("radius.example.com");
  });

  it("trims the address before storing it", async () => {
    tx.tenant.update.mockResolvedValue({ radiusServerIp: "10.0.0.9" });

    await POST(formRequest({ radiusServerIp: "  10.0.0.9  " }));

    expect(tx.tenant.update).toHaveBeenCalledWith({
      where: { id: TENANT_ID },
      data: { radiusServerIp: "10.0.0.9" },
      select: { radiusServerIp: true },
    });
  });
});
