/**
 * Tests for the access-account reconciliation.
 *
 * The comparison is the part that matters: it is what tells an operator
 * that a subscriber is being billed and cannot connect, and that somebody
 * has made an account by hand which nobody is paying for.
 *
 * The reading is tested against a client that answers with rows, because
 * the shape of a RouterOS row is worth pinning down — the platform should
 * not care that the router calls it "limit-up" and not "upload".
 */
import { describe, it, expect } from "vitest";
import {
  readAccessAccounts,
  reconcileAccounts,
  limitForPlan,
  type AccessAccount,
  type ExpectedAccount,
} from "./accounts";
import type { RouterOsClient, RouterOsReply } from "./routeros";

/** A client that answers with canned rows. */
class StubClient {
  constructor(private readonly rows: Record<string, RouterOsReply[]>) {}

  async command(words: string[]): Promise<RouterOsReply[]> {
    return this.rows[words[0] ?? ""] ?? [];
  }
}

function stub(rows: Record<string, RouterOsReply[]>): RouterOsClient {
  return new StubClient(rows) as unknown as RouterOsClient;
}

function expected(over: Partial<ExpectedAccount> = {}): ExpectedAccount {
  return {
    name: "acct-001",
    kind: "pppoe",
    subscriptionId: "sub-1",
    customerName: "Amina",
    planName: "Home 5",
    downloadKbps: 5000,
    uploadKbps: 1000,
    status: "active",
    ...over,
  };
}

function account(over: Partial<AccessAccount> = {}): AccessAccount {
  return {
    id: "*1",
    name: "acct-001",
    kind: "pppoe",
    profile: null,
    limitUp: null,
    limitDown: null,
    disabled: false,
    comment: null,
    active: false,
    uptime: null,
    bytesIn: null,
    bytesOut: null,
    ...over,
  };
}

describe("reading the accounts", () => {
  it("keeps hotspot users and PPPoE secrets apart", async () => {
    const client = stub({
      "/ip/hotspot/user/print": [
        { ".id": "*1", name: "walk-in", profile: "1h", "limit-up": "1000000" },
      ],
      "/ppp/secret/print": [
        { ".id": "*2", name: "acct-001", profile: "default" },
      ],
    });

    const { accounts, errors } = await readAccessAccounts(client);

    expect(errors).toEqual([]);
    expect(accounts).toHaveLength(2);
    expect(accounts.find((a) => a.kind === "hotspot")?.name).toBe("walk-in");
    expect(accounts.find((a) => a.kind === "pppoe")?.name).toBe("acct-001");
  });

  it("marks the accounts that have a live session", async () => {
    const client = stub({
      "/ip/hotspot/user/print": [{ ".id": "*1", name: "walk-in" }],
      "/ip/hotspot/user/active/print": [{ name: "walk-in" }],
      "/ppp/secret/print": [{ ".id": "*2", name: "acct-001" }],
      "/ppp/active/print": [],
    });

    const { accounts } = await readAccessAccounts(client);

    expect(accounts.find((a) => a.name === "walk-in")?.active).toBe(true);
    expect(accounts.find((a) => a.name === "acct-001")?.active).toBe(false);
  });

  it("reads a router that has no hotspot package without losing the rest", async () => {
    const client = {
      async command(words: string[]): Promise<RouterOsReply[]> {
        if (words[0] === "/ip/hotspot/user/print") {
          throw new Error("no such command prefix");
        }
        if (words[0] === "/ppp/secret/print") {
          return [{ ".id": "*2", name: "acct-001" }];
        }
        return [];
      },
    } as unknown as RouterOsClient;

    const { accounts, errors } = await readAccessAccounts(client);

    expect(accounts.map((a) => a.name)).toEqual(["acct-001"]);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join(" ")).toContain("hotspot users");
  });

  it("reads the router's own spelling of the speed limits", async () => {
    const client = stub({
      "/ip/hotspot/user/print": [
        { ".id": "*1", name: "walk-in", "limit-up": "2000000", "limit-down": "10000000" },
      ],
    });

    const { accounts } = await readAccessAccounts(client);

    expect(accounts[0]!.limitUp).toBe("2000000");
    expect(accounts[0]!.limitDown).toBe("10000000");
  });
});

describe("comparing the router with the records", () => {
  it("says nothing is missing when the router agrees", () => {
    const result = reconcileAccounts([expected()], [account()]);

    expect(result.expectedCount).toBe(1);
    expect(result.presentCount).toBe(1);
    expect(result.missing).toEqual([]);
    expect(result.orphaned).toEqual([]);
  });

  it("names the subscriber who is billed and cannot connect", () => {
    const result = reconcileAccounts([expected()], []);

    expect(result.missing).toHaveLength(1);
    expect(result.missing[0]!.customerName).toBe("Amina");
    expect(result.presentCount).toBe(0);
  });

  it("names the account somebody made by hand", () => {
    const result = reconcileAccounts(
      [expected()],
      [account(), account({ id: "*9", name: "hand-made" })],
    );

    expect(result.orphaned.map((a) => a.name)).toEqual(["hand-made"]);
  });

  it("does not call a missing account orphaned", () => {
    const result = reconcileAccounts([expected()], []);

    expect(result.orphaned).toEqual([]);
  });

  it("keeps a disabled account apart from a missing one", () => {
    const result = reconcileAccounts(
      [expected()],
      [account({ disabled: true })],
    );

    expect(result.missing).toEqual([]);
    expect(result.disabled).toHaveLength(1);
    expect(result.disabled[0]!.name).toBe("acct-001");
  });

  it("does not match a PPPoE account against a hotspot account of the same name", () => {
    const result = reconcileAccounts(
      [expected({ kind: "hotspot" })],
      [account({ kind: "pppoe" })],
    );

    expect(result.missing).toHaveLength(1);
    expect(result.orphaned).toHaveLength(1);
  });
});

describe("the limits a plan carries", () => {
  it("are in bits per second, which is what the router wants", () => {
    expect(limitForPlan(5000, 1000)).toEqual({
      limitDown: "5000000",
      limitUp: "1000000",
    });
  });

  it("are never negative", () => {
    expect(limitForPlan(-5, -5)).toEqual({ limitDown: "0", limitUp: "0" });
  });
});
