/**
 * Registration tests.
 *
 * These run against the real database, because the thing being tested is
 * "does a new operator end up with a working tenant". A mocked tenant
 * would pass while the real one failed to have a chart of accounts.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { registerOperator, slugifyOrganisation } from "./register";
import { getPrisma, withTenant } from "@/lib/db";

const prisma = getPrisma();

const created: string[] = [];

async function cleanup() {
  for (const slug of created) {
    await prisma.tenant.deleteMany({ where: { slug } });
  }
  created.length = 0;
}

beforeAll(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("slugifyOrganisation", () => {
  it("makes a URL-safe slug", () => {
    expect(slugifyOrganisation("Example Broadband Ltd")).toBe("example-broadband-ltd");
    expect(slugifyOrganisation("  Acme  ISP  ")).toBe("acme-isp");
    expect(slugifyOrganisation("Karibu Network")).toBe("karibu-network");
  });

  it("never returns an empty slug", () => {
    expect(slugifyOrganisation("!!!")).toBe("operator");
    expect(slugifyOrganisation("")).toBe("operator");
  });
});

describe("registerOperator", () => {
  it("refuses a missing organisation", async () => {
    const result = await registerOperator({
      organisation: "",
      yourName: "Alice",
      email: "a@example.co.ke",
      password: "password123",
    });
    expect(result.ok).toBe(false);
  });

  it("refuses a bad email", async () => {
    const result = await registerOperator({
      organisation: "Test ISP",
      yourName: "Alice",
      email: "not-an-email",
      password: "password123",
    });
    expect(result.ok).toBe(false);
  });

  it("refuses a short password", async () => {
    const result = await registerOperator({
      organisation: "Test ISP",
      yourName: "Alice",
      email: "a@example.co.ke",
      password: "short",
    });
    expect(result.ok).toBe(false);
  });

  it("creates a tenant that can actually bill", async () => {
    const result = await registerOperator({
      organisation: "Register Test ISP",
      yourName: "Alice Admin",
      email: "alice@register-test.co.ke",
      password: "password123",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    created.push(result.slug);

    // The chart of accounts has to exist, or the first invoice fails.
    //
    // These reads go through withTenant(), like every other read of
    // tenant-scoped data in the platform. The ledger accounts and the plans
    // have FORCED row-level security, so a read with no tenant context
    // returns nothing at all — which is the point of the force, and the
    // reason this test had to change when it landed.
    const { accounts, plans, staff } = await withTenant(
      result.tenantId,
      async (tx) => ({
        accounts: await tx.ledgerAccount.findMany(),
        plans: await tx.plan.findMany(),
        // staff_users is one of the six tables the database does not
        // filter, because a sign-in has to find the operator by email
        // before it knows which operator they belong to. The application
        // layer filters it instead, so this read filters it too.
        staff: await tx.staffUser.findMany({
          where: { tenantId: result.tenantId },
        }),
      }),
    );

    expect(accounts.length).toBeGreaterThanOrEqual(7);
    expect(accounts.map((a) => a.code)).toContain("1200"); // Receivable
    expect(accounts.map((a) => a.code)).toContain("4000"); // Revenue

    // And there has to be something to sell.
    expect(plans.length).toBeGreaterThanOrEqual(5);
    expect(plans.map((p) => p.slug)).toContain("free-trial");

    // The administrator has to exist and be an administrator.
    expect(staff).toHaveLength(1);
    expect(staff[0]?.role).toBe("admin");
    expect(staff[0]?.passwordHash).toMatch(/^scrypt\$/);
  }, 30000);

  it("gives a second operator with the same name its own tenant", async () => {
    const first = await registerOperator({
      organisation: "Duplicate Name ISP",
      yourName: "Bob",
      email: "bob@dup-one.co.ke",
      password: "password123",
    });
    const second = await registerOperator({
      organisation: "Duplicate Name ISP",
      yourName: "Bob",
      email: "bob@dup-two.co.ke",
      password: "password123",
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    created.push(first.slug, second.slug);

    expect(first.slug).not.toBe(second.slug);
    expect(first.tenantId).not.toBe(second.tenantId);
  }, 30000);
});
