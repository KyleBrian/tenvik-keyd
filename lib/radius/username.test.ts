import { describe, it, expect } from "vitest";
import {
  isSharedRadiusDatabase,
  platformUsernameFor,
  radiusUsernameFor,
  tenantPrefix,
} from "./username";

/**
 * The username a subscriber has inside FreeRADIUS.
 *
 * The thing these tests protect is a cross-tenant leak. Two operators can
 * both have a subscriber called "acc0001" — that is normal, an account
 * number means nothing outside the operator that issued it. On a shared
 * FreeRADIUS they would be the same row, so one operator's subscriber could
 * authenticate on the other's router and their usage would land on the
 * wrong account.
 */

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";

describe("tenantPrefix", () => {
  it("is stable for the same tenant", () => {
    expect(tenantPrefix(TENANT_A)).toBe(tenantPrefix(TENANT_A));
  });

  it("differs between tenants", () => {
    expect(tenantPrefix(TENANT_A)).not.toBe(tenantPrefix(TENANT_B));
  });

  it("is short enough to sit in front of an account number", () => {
    expect(tenantPrefix(TENANT_A).length).toBeLessThanOrEqual(12);
  });

  it("contains only characters that are safe in a RADIUS username", () => {
    expect(tenantPrefix(TENANT_A)).toMatch(/^[0-9a-f]+$/);
  });
});

describe("isSharedRadiusDatabase", () => {
  it("a tenant with its own database has one to themselves", () => {
    expect(isSharedRadiusDatabase("postgresql://radius@db/radius")).toBe(false);
  });

  it("a tenant without one shares the deployment-wide database", () => {
    expect(isSharedRadiusDatabase(null)).toBe(true);
    expect(isSharedRadiusDatabase("")).toBe(true);
    expect(isSharedRadiusDatabase("   ")).toBe(true);
  });
});

describe("radiusUsernameFor", () => {
  it("leaves the username alone when the database is the tenant's own", () => {
    expect(radiusUsernameFor(TENANT_A, "acc0001", false)).toBe("acc0001");
  });

  it("namespaces the username when the database is shared", () => {
    const name = radiusUsernameFor(TENANT_A, "acc0001", true);
    expect(name).not.toBe("acc0001");
    expect(name.endsWith(".acc0001")).toBe(true);
  });

  it("gives two operators on a shared database different usernames", () => {
    const a = radiusUsernameFor(TENANT_A, "acc0001", true);
    const b = radiusUsernameFor(TENANT_B, "acc0001", true);
    expect(a).not.toBe(b);
  });

  it("gives the same operator the same username every time", () => {
    expect(radiusUsernameFor(TENANT_A, "acc0001", true)).toBe(
      radiusUsernameFor(TENANT_A, "acc0001", true),
    );
  });
});

describe("platformUsernameFor", () => {
  it("is the inverse of radiusUsernameFor on a shared database", () => {
    const radiusName = radiusUsernameFor(TENANT_A, "acc0001", true);
    expect(platformUsernameFor(TENANT_A, radiusName, true)).toBe("acc0001");
  });

  it("is the identity on a tenant's own database", () => {
    expect(platformUsernameFor(TENANT_A, "acc0001", false)).toBe("acc0001");
  });

  it("refuses another operator's username", () => {
    // This is the accounting reader's guard. A row in the shared
    // FreeRADIUS belonging to an operator this deployment does not serve
    // must not be attributed to one of ours.
    const other = radiusUsernameFor(TENANT_B, "acc0001", true);
    expect(platformUsernameFor(TENANT_A, other, true)).toBeNull();
  });

  it("refuses a username that carries no prefix at all", () => {
    // A row written before the namespacing was introduced.
    expect(platformUsernameFor(TENANT_A, "acc0001", true)).toBeNull();
  });
});
