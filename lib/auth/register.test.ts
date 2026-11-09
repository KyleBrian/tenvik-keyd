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
import { verifyPassword, createSession } from "@/lib/auth";
import {
  findIdentityByEmail,
  staffRowsForEmail,
  verifyPasswordAcrossOrganisations,
} from "@/lib/identity";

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
      phone: "254712345009",
    });
    expect(result.ok).toBe(false);
  });

  it("refuses a bad email", async () => {
    const result = await registerOperator({
      organisation: "Test ISP",
      yourName: "Alice",
      email: "not-an-email",
      password: "password123",
      phone: "254712345009",
    });
    expect(result.ok).toBe(false);
  });

  it("refuses a short password", async () => {
    const result = await registerOperator({
      organisation: "Test ISP",
      yourName: "Alice",
      email: "a@example.co.ke",
      password: "short",
      phone: "254712345009",
    });
    expect(result.ok).toBe(false);
  });

  it("refuses a missing phone number", async () => {
    // The phone number is how M-Pesa payment confirmations reach the
    // operator, so it is part of the account and not a nice-to-have.
    const result = await registerOperator({
      organisation: "Test ISP",
      yourName: "Alice",
      email: "a@example.co.ke",
      password: "password123",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("validation");
    expect(result.error).toContain("phone number");
  });

  it("refuses a phone number that cannot be one", async () => {
    const result = await registerOperator({
      organisation: "Test ISP",
      yourName: "Alice",
      email: "a@example.co.ke",
      password: "password123",
      phone: "123",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("validation");
  });

  it("creates a tenant that can actually bill", async () => {
    const result = await registerOperator({
      organisation: "Register Test ISP",
      yourName: "Alice Admin",
      email: "alice@register-test.co.ke",
      password: "password123",
      phone: "0712345009",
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

    // The account has to be usable with the password the operator actually
    // typed. A hash of anything else — a generated password, a placeholder —
    // would create an account nobody can sign in to, and the operator would
    // only find out when they tried.
    expect(
      staff[0]?.passwordHash
        ? await verifyPassword("password123", staff[0].passwordHash)
        : false,
    ).toBe(true);

    // And the phone number is stored in its canonical form, so that
    // "0712345009" and "+254 712 345 009" are the same handset to every
    // comparison the platform makes.
    expect(staff[0]?.phone).toBe("254712345009");
  }, 30000);

  it("gives a second operator with the same name its own tenant", async () => {
    const first = await registerOperator({
      organisation: "Duplicate Name ISP",
      yourName: "Bob",
      email: "bob@dup-one.co.ke",
      password: "password123",
      phone: "254712345009",
    });
    const second = await registerOperator({
      organisation: "Duplicate Name ISP",
      yourName: "Bob",
      email: "bob@dup-two.co.ke",
      password: "password123",
      phone: "254712345009",
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    created.push(first.slug, second.slug);

    expect(first.slug).not.toBe(second.slug);
    expect(first.tenantId).not.toBe(second.tenantId);
  }, 30000);

  it("produces an account the operator can sign in to", async () => {
    // The whole point of the signup. An account that exists is not the same
    // as an account that can be used: the person has to be able to sign in
    // with the password they typed, and the sign-in has to know which
    // organisation to land them in.
    const email = "carol@signin-test.co.ke";
    const password = "a-real-password";

    const result = await registerOperator({
      organisation: "Sign In Test ISP",
      yourName: "Carol Admin",
      email,
      password,
      phone: "254712345009",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    created.push(result.slug);

    // The sign-in resolves the person by email, across every organisation
    // they belong to.
    const rows = await staffRowsForEmail(email);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("active");
    expect(rows[0]?.tenantId).toBe(result.tenantId);

    // And the password that was typed is the one that works — and only
    // that one.
    expect(await verifyPasswordAcrossOrganisations(rows, password)).toBe(true);
    expect(
      await verifyPasswordAcrossOrganisations(rows, "not-the-password"),
    ).toBe(false);

    // The membership is what tells the sign-in where to land. Without it
    // the person authenticates and is then told they belong to nowhere.
    const identity = await findIdentityByEmail(email);
    expect(identity).not.toBeNull();
    expect(identity?.organisations).toHaveLength(1);
    expect(identity?.organisations[0]?.tenantId).toBe(result.tenantId);
    expect(identity?.organisations[0]?.status).toBe("active");

    // And the session the sign-in writes has to be writable.
    const session = await createSession({
      staffUserId: rows[0]!.id,
      tenantId: result.tenantId,
    });
    expect(session.token).toBeTruthy();
    const stored = await prisma.session.findFirst({
      where: { staffUserId: rows[0]!.id },
    });
    expect(stored).not.toBeNull();
  }, 30000);
});
