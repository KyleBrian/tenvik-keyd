import { describe, it, expect } from "vitest";
import {
  deriveAccountStatus,
  filterAccounts,
  formatBytes,
  normaliseAccessUsername,
  parseAccountFilters,
  summariseAccounts,
  validateAccessAccountDraft,
  type AccessAccount,
} from "./access-accounts";

/**
 * The tests for the access-account console.
 *
 * Everything here is pure: the state of an account, the filters, the
 * numbers in the summary strip, and the rules a new account has to pass.
 * The parts that talk to the database are not tested here — they are the
 * platform's own reads, and a test that needed a database would be a test
 * that failed on a machine without one.
 */

const NOW = new Date("2025-10-17T00:00:00Z");

function account(overrides: Partial<AccessAccount> = {}): AccessAccount {
  return {
    id: "sub-1",
    username: "acc0001",
    subscriberName: "Grace Wanjiru",
    accountNumber: "ACC-0001",
    planId: "plan-1",
    planName: "Home 10 Mbps",
    accessType: "pppoe",
    status: "active",
    subscriptionStatus: "active",
    hasPassword: true,
    passwordChangedAt: new Date("2025-10-01T00:00:00Z"),
    lastLoginAt: new Date("2025-10-16T09:00:00Z"),
    sessions: 12,
    bytesIn: 1024n * 1024n * 1024n,
    bytesOut: 512n * 1024n * 1024n,
    siteId: "site-1",
    siteName: "Westlands",
    lastSeenRouter: "Edge PPPoE 01",
    lastSeenSite: "Westlands",
    lastSeenAt: new Date("2025-10-16T09:00:00Z"),
    createdAt: new Date("2025-04-01T00:00:00Z"),
    provisionState: "applied",
    ...overrides,
  };
}

describe("the state of an account", () => {
  it("is active when the subscriber is in service and the projection is there", () => {
    expect(
      deriveAccountStatus({
        subscriptionStatus: "active",
        hasProjection: true,
        projectionWithdrawn: false,
        ended: false,
      }),
    ).toBe("active");
  });

  it("is expired when the subscription has ended", () => {
    expect(
      deriveAccountStatus({
        subscriptionStatus: "cancelled",
        hasProjection: true,
        projectionWithdrawn: false,
        ended: true,
      }),
    ).toBe("expired");
  });

  it("prefers expired over disabled for a subscriber who has left", () => {
    // The subscriber is gone. There is nothing to switch back on, so the
    // useful answer is "expired", not "disabled".
    expect(
      deriveAccountStatus({
        subscriptionStatus: "suspended",
        hasProjection: true,
        projectionWithdrawn: true,
        ended: true,
      }),
    ).toBe("expired");
  });

  it("is disabled when access has been withdrawn", () => {
    expect(
      deriveAccountStatus({
        subscriptionStatus: "active",
        hasProjection: true,
        projectionWithdrawn: true,
        ended: false,
      }),
    ).toBe("disabled");
  });

  it("is disabled when the platform suspended the subscription", () => {
    expect(
      deriveAccountStatus({
        subscriptionStatus: "suspended",
        hasProjection: true,
        projectionWithdrawn: false,
        ended: false,
      }),
    ).toBe("disabled");
  });

  it("is unknown for a status the platform does not recognise", () => {
    // A guess here would be worse than "unknown": the operator would be
    // told an account is fine when the platform has never heard of the
    // state it is in.
    expect(
      deriveAccountStatus({
        subscriptionStatus: "hibernating",
        hasProjection: true,
        projectionWithdrawn: false,
        ended: false,
      }),
    ).toBe("unknown");
  });
});

describe("the filters", () => {
  const accounts = [
    account({ id: "1", username: "acc0001", subscriberName: "Grace Wanjiru", siteId: "site-1", planId: "plan-1" }),
    account({
      id: "2",
      username: "acc0002",
      subscriberName: "Peter Mwangi",
      accountNumber: "ACC-0002",
      siteId: "site-2",
      planId: "plan-2",
      status: "disabled",
      lastLoginAt: null,
      sessions: 0,
      bytesIn: 0n,
      bytesOut: 0n,
    }),
    account({
      id: "3",
      username: "acc0003",
      subscriberName: "Sarah Njeri",
      siteId: "site-1",
      planId: "plan-2",
      status: "expired",
    }),
  ];

  it("reads the filters out of the query string", () => {
    const filters = parseAccountFilters({
      status: "disabled",
      site: "site-2",
      plan: "plan-2",
      never: "1",
      q: "peter",
      accessType: "hotspot",
    });

    expect(filters).toEqual({
      status: "disabled",
      siteId: "site-2",
      planId: "plan-2",
      neverLoggedIn: true,
      search: "peter",
      accessType: "hotspot",
    });
  });

  it("ignores a status it does not know rather than failing", () => {
    expect(parseAccountFilters({ status: "on fire" }).status).toBe("all");
  });

  it("ignores an access type it does not know", () => {
    expect(parseAccountFilters({ accessType: "carrier-pigeon" }).accessType).toBeNull();
  });

  it("keeps the first value when a filter is given twice", () => {
    expect(parseAccountFilters({ status: ["active", "disabled"] }).status).toBe("active");
  });

  it("filters by state", () => {
    const filters = { ...parseAccountFilters({}), status: "disabled" as const };
    expect(filterAccounts(accounts, filters).map((a) => a.id)).toEqual(["2"]);
  });

  it("filters by site", () => {
    const filters = { ...parseAccountFilters({}), siteId: "site-1" };
    expect(filterAccounts(accounts, filters).map((a) => a.id)).toEqual(["1", "3"]);
  });

  it("filters by plan", () => {
    const filters = { ...parseAccountFilters({}), planId: "plan-2" };
    expect(filterAccounts(accounts, filters).map((a) => a.id)).toEqual(["2", "3"]);
  });

  it("filters to the accounts that have never been seen", () => {
    const filters = { ...parseAccountFilters({}), neverLoggedIn: true };
    expect(filterAccounts(accounts, filters).map((a) => a.id)).toEqual(["2"]);
  });

  it("searches the username and the subscriber's name", () => {
    expect(
      filterAccounts(accounts, { ...parseAccountFilters({}), search: "acc0003" }).map(
        (a) => a.id,
      ),
    ).toEqual(["3"]);

    expect(
      filterAccounts(accounts, { ...parseAccountFilters({}), search: "sarah" }).map(
        (a) => a.id,
      ),
    ).toEqual(["3"]);

    // The account number is on the bill, so it is searched too.
    expect(
      filterAccounts(accounts, { ...parseAccountFilters({}), search: "ACC-0002" }).map(
        (a) => a.id,
      ),
    ).toEqual(["2"]);
  });

  it("searches without regard to case", () => {
    expect(
      filterAccounts(accounts, { ...parseAccountFilters({}), search: "GRACE" }).map(
        (a) => a.id,
      ),
    ).toEqual(["1"]);
  });
});

describe("the summary strip", () => {
  it("counts the estate, not the filtered list", () => {
    const accounts = [
      account({ id: "1", status: "active" }),
      account({
        id: "2",
        status: "disabled",
        lastLoginAt: null,
        bytesIn: 0n,
        bytesOut: 0n,
      }),
      account({
        id: "3",
        status: "expired",
        createdAt: new Date(NOW.getTime() - 2 * 86400000),
        bytesIn: 10n,
        bytesOut: 5n,
      }),
    ];

    const summary = summariseAccounts(accounts, NOW);

    expect(summary.total).toBe(3);
    expect(summary.active).toBe(1);
    expect(summary.disabled).toBe(1);
    expect(summary.neverLoggedIn).toBe(1);
    expect(summary.newThisWeek).toBe(1);
    expect(summary.bytesIn).toBe(1024n * 1024n * 1024n + 10n);
    expect(summary.bytesOut).toBe(512n * 1024n * 1024n + 5n);
  });

  it("counts an account created a week ago as new this week", () => {
    const accounts = [
      account({ createdAt: new Date(NOW.getTime() - 7 * 86400000) }),
    ];
    expect(summariseAccounts(accounts, NOW).newThisWeek).toBe(1);
  });

  it("counts an account created eight days ago as not new", () => {
    const accounts = [
      account({ createdAt: new Date(NOW.getTime() - 8 * 86400000) }),
    ];
    expect(summariseAccounts(accounts, NOW).newThisWeek).toBe(0);
  });
});

describe("writing an account", () => {
  it("lowers the username and drops what a subscriber would mistype", () => {
    expect(normaliseAccessUsername("  ACC-0001  ")).toBe("acc-0001");
    expect(normaliseAccessUsername("Grace Wanjiru")).toBe("gracewanjiru");
    expect(normaliseAccessUsername("acc 0001")).toBe("acc0001");
  });

  it("refuses an empty username with a sentence the operator can act on", () => {
    const result = validateAccessAccountDraft({ username: "", password: "longenough1" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/username/i);
  });

  it("refuses a username that is too short", () => {
    const result = validateAccessAccountDraft({ username: "ab", password: "longenough1" });
    expect(result.ok).toBe(false);
  });

  it("refuses a password that is too short", () => {
    const result = validateAccessAccountDraft({ username: "acc0001", password: "short" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/eight characters/i);
  });

  it("refuses a password that is one character repeated", () => {
    const result = validateAccessAccountDraft({
      username: "acc0001",
      password: "aaaaaaaaaa",
    });
    expect(result.ok).toBe(false);
  });

  it("accepts an ordinary account", () => {
    const result = validateAccessAccountDraft({
      username: "acc0099",
      password: "correct-horse",
    });
    expect(result).toEqual({ ok: true, username: "acc0099" });
  });
});

describe("bytes", () => {
  it("reads in the units a person reads", () => {
    expect(formatBytes(0n)).toBe("0 B");
    expect(formatBytes(512n)).toBe("512 B");
    expect(formatBytes(1024n)).toBe("1.0 KB");
    expect(formatBytes(1024n * 1024n)).toBe("1.0 MB");
    expect(formatBytes(1024n * 1024n * 1024n)).toBe("1.0 GB");
    expect(formatBytes(1024n * 1024n * 1024n * 1024n)).toBe("1.00 TB");
  });
});
