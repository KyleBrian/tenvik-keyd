import { describe, it, expect } from "vitest";
import {
  createPortalSession,
  hashPortalToken,
  parsePortalToken,
  portalCookieOptions,
  portalSessionExpiresAt,
  PORTAL_SESSION_COOKIE,
  type PortalSessionRow,
  type PortalSessionStore,
} from "./session";

const TENANT = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";

function fakeStore(): PortalSessionStore & { rows: PortalSessionRow[] } {
  const rows: PortalSessionRow[] = [];
  return {
    rows,
    async create(params) {
      const row: PortalSessionRow = {
        id: `session-${rows.length + 1}`,
        tenantId: params.tenantId,
        customerId: params.customerId,
        tokenHash: params.tokenHash,
        expiresAt: params.expiresAt,
        revokedAt: null,
      };
      rows.push(row);
      return { id: row.id };
    },
    async findByTokenHash(tenantId, tokenHash) {
      return (
        rows.find((r) => r.tenantId === tenantId && r.tokenHash === tokenHash) ??
        null
      );
    },
    async findCustomer(tenantId, customerId) {
      if (customerId !== CUSTOMER) return null;
      return {
        id: CUSTOMER,
        accountNumber: "ACC-0001",
        fullName: "Grace Wanjiru",
        phone: "254712345001",
      };
    },
    async revoke(tenantId, sessionId) {
      const row = rows.find((r) => r.id === sessionId && r.tenantId === tenantId);
      if (row) row.revokedAt = new Date();
    },
  };
}

describe("the token", () => {
  it("carries the tenant, so the lookup can be scoped", async () => {
    const store = fakeStore();
    const { token } = await createPortalSession({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
    });

    expect(token.startsWith(`${TENANT}.`)).toBe(true);
    expect(parsePortalToken(token)?.tenantId).toBe(TENANT);
  });

  it("has a secret that is long enough to be unguessable", async () => {
    const store = fakeStore();
    const { token } = await createPortalSession({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
    });
    const secret = token.split(".")[1]!;
    expect(secret.length).toBeGreaterThanOrEqual(32);
  });

  it("stores only the hash", async () => {
    const store = fakeStore();
    const { token } = await createPortalSession({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
    });

    const stored = store.rows[0]!.tokenHash;
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    expect(stored).not.toContain(token);
    expect(stored).not.toContain(token.split(".")[1]!);
  });

  it("hashes the same token to the same digest", () => {
    expect(hashPortalToken("abc")).toBe(hashPortalToken("abc"));
    expect(hashPortalToken("abc")).not.toBe(hashPortalToken("abd"));
  });
});

describe("parsing a token", () => {
  it("rejects anything it did not issue", () => {
    expect(parsePortalToken("")).toBeNull();
    expect(parsePortalToken("no-tenant-here")).toBeNull();
    expect(parsePortalToken("short.secret")).toBeNull();
    expect(parsePortalToken(`${TENANT}.`)).toBeNull();
  });

  it("accepts one it did", () => {
    expect(parsePortalToken(`${TENANT}.abcdefghijklmnopqrstuvwxyz`)?.tenantId).toBe(
      TENANT,
    );
  });
});

describe("the cookie", () => {
  it("is httpOnly and same-site", () => {
    const options = portalCookieOptions(new Date(Date.now() + 1000));
    expect(options.httpOnly).toBe(true);
    expect(options.sameSite).toBe("lax");
    expect(options.path).toBe("/");
  });

  it("has a different name from the staff cookie", () => {
    // The staff cookie is "isp_session". If these ever collide, a
    // customer session could authenticate a staff route.
    expect(PORTAL_SESSION_COOKIE).not.toBe("isp_session");
    expect(PORTAL_SESSION_COOKIE).toBe("isp_portal");
  });
});

describe("the expiry", () => {
  it("is seven days out by default", () => {
    const now = new Date("2026-03-29T08:30:00Z");
    const expires = portalSessionExpiresAt(now);
    expect(expires.getTime() - now.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });
});

describe("revocation", () => {
  it("kills the session immediately", async () => {
    const store = fakeStore();
    const { token } = await createPortalSession({
      tenantId: TENANT,
      customerId: CUSTOMER,
      store,
    });

    const row = store.rows[0]!;
    await store.revoke(TENANT, row.id);

    const found = await store.findByTokenHash(TENANT, hashPortalToken(token));
    expect(found?.revokedAt).not.toBeNull();
  });
});
