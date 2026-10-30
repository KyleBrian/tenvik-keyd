import { describe, it, expect } from "vitest";
import type { PrismaClient } from "@prisma/client";
import {
  PASSWORD_ATTRIBUTE,
  PostgresRadiusSubscriberWriter,
  type RadiusSubscriberRow,
} from "./radcheck";

/**
 * A recorded raw statement.
 *
 * Prisma's tagged template turns the SQL into a statement plus a list of
 * parameters, so the SQL text is never the whole truth: the values the
 * template interpolated live in `values`, not in `sql`. Asserting on the
 * shape of the statement (which table it touches) and on the parameter
 * values is both what matters and far less brittle than asserting on exact
 * SQL text.
 */
interface RawCall {
  kind: "execute" | "query";
  /** The SQL template with every interpolated value replaced by "?". */
  sql: string;
  /** The interpolated values, in the order the template holds them. */
  values: unknown[];
}

interface FakeOptions {
  /**
   * How many rows each `$executeRaw` should report as affected. The writer
   * branches on this number, so the two idempotency paths need it to differ
   * between the UPDATE and the INSERT.
   */
  rowsAffected?: (sql: string) => number;
  /** What `$queryRaw` should return. */
  queryRows?: { count: bigint }[];
}

/**
 * A stand-in for the Prisma client.
 *
 * It records every statement it was asked to run and returns a
 * configurable number of affected rows, which is the only thing the writer
 * branches on. That is enough to drive the writer through both of its
 * idempotency paths without a PostgreSQL server anywhere.
 */
function fakeClient(options: FakeOptions = {}) {
  const calls: RawCall[] = [];

  const client = {
    calls,
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      calls.push({ kind: "execute", sql, values });
      return options.rowsAffected ? options.rowsAffected(sql) : 1;
    },
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join("?");
      calls.push({ kind: "query", sql, values });
      return options.queryRows ?? [{ count: 1n }];
    },
    // The writer runs its statements inside one transaction, so a crash
    // cannot leave a subscriber with no rate limit. The fake runs the
    // callback against itself and records the statements as usual — the
    // transaction itself is Postgres's job, not the writer's.
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn(client),
  };

  return client;
}

/** The statements that touched a given table. */
function touching(calls: RawCall[], table: string): RawCall[] {
  return calls.filter((call) => call.sql.includes(table));
}

/** The statements that ran through `$executeRaw` rather than `$queryRaw`. */
function writes(calls: RawCall[]): RawCall[] {
  return calls.filter((call) => call.kind === "execute");
}

const isInsert = (sql: string) => /^\s*INSERT\b/i.test(sql);
const isUpdate = (sql: string) => /^\s*UPDATE\b/i.test(sql);
const isDelete = (sql: string) => /^\s*DELETE\b/i.test(sql);

/** A subscriber to write, with the boring parts filled in. */
function subscriber(overrides: Partial<RadiusSubscriberRow> = {}): RadiusSubscriberRow {
  return {
    username: "acc0001",
    password: "pppoe-secret",
    groupName: "plan-5m",
    attributes: [{ attribute: "Mikrotik-Rate-Limit", value: "1M/5M" }],
    ...overrides,
  };
}

describe("PostgresRadiusSubscriberWriter", () => {
  describe("writing a subscriber", () => {
    it("writes the password into radcheck as a Cleartext-Password check", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.writeSubscriber(subscriber());

      const radcheck = touching(client.calls, "radcheck");
      expect(radcheck.length).toBeGreaterThan(0);

      const password = radcheck.find((call) => call.values.includes("pppoe-secret"));
      expect(password).toBeDefined();
      // The password has to go in under the attribute name FreeRADIUS looks
      // for, or the row exists and the subscriber still cannot dial in.
      expect(password!.values).toContain(PASSWORD_ATTRIBUTE);
      // And it has to be a check ("="), not a reply, or the attribute is
      // sent back to the NAS instead of being evaluated.
      expect(password!.sql).toContain("'='");
    });

    it("pins the attribute name FreeRADIUS expects a password under", () => {
      // MikroTik's PPPoE server and the stock FreeRADIUS schema both look
      // for the password under this exact name. A rename would silently
      // break every subscriber already in the field.
      expect(PASSWORD_ATTRIBUTE).toBe("Cleartext-Password");
    });

    it("updates the existing password row instead of inserting a second one", async () => {
      // The update reports one affected row, which is what Postgres says
      // when the row was already there.
      const client = fakeClient({
        rowsAffected: (sql) => (isUpdate(sql) ? 1 : 0),
      });
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.writeSubscriber(subscriber());

      const radcheck = touching(client.calls, "radcheck");
      // Exactly one statement against radcheck: the update. A second row
      // would leave FreeRADIUS with two passwords for one subscriber, and
      // which one it checked would depend on the order of the rows.
      expect(radcheck.length).toBe(1);
      expect(isUpdate(radcheck[0]!.sql)).toBe(true);
      expect(radcheck[0]!.values).toContain("pppoe-secret");
      // No insert happened, so no duplicate password row was created.
      expect(radcheck.filter((call) => isInsert(call.sql))).toHaveLength(0);
    });

    it("inserts the password row when the update matched nothing", async () => {
      // The update reports zero affected rows: the subscriber is new.
      const client = fakeClient({
        rowsAffected: (sql) => (isUpdate(sql) ? 0 : 1),
      });
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.writeSubscriber(subscriber());

      const radcheck = touching(client.calls, "radcheck");
      const insert = radcheck.find((call) => isInsert(call.sql));
      expect(insert).toBeDefined();
      expect(insert!.values).toContain("acc0001");
      expect(insert!.values).toContain(PASSWORD_ATTRIBUTE);
      expect(insert!.values).toContain("pppoe-secret");
      // The op is a check, so the row is evaluated rather than returned.
      expect(insert!.sql).toContain("'='");
    });

    it("replaces the group membership with a delete and an insert of the same pair", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.writeSubscriber(subscriber({ groupName: "plan-5m" }));

      const group = touching(client.calls, "radusergroup");
      expect(group.length).toBe(2);

      const remove = group.find((call) => isDelete(call.sql));
      expect(remove).toBeDefined();
      expect(remove!.sql).toContain("username =");
      // The delete has to take out the (username, groupname) membership. It
      // may be narrowed to the pair or to the subscriber alone — the pair
      // goes either way — but it must never reach outside this
      // subscriber's own membership.
      expect(remove!.values).toContain("acc0001");
      expect(
        remove!.values.every(
          (value) => value === "acc0001" || value === "plan-5m",
        ),
      ).toBe(true);

      const add = group.find((call) => isInsert(call.sql));
      expect(add).toBeDefined();
      expect(add!.values).toContain("acc0001");
      expect(add!.values).toContain("plan-5m");
    });

    it("removes the subscriber's other group memberships, so a plan change cannot leave two groups behind", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.writeSubscriber(subscriber({ groupName: "plan-10m" }));

      const remove = touching(client.calls, "radusergroup").find((call) =>
        isDelete(call.sql),
      )!;
      // FreeRADIUS merges the reply attributes of every group a user is
      // in, so a subscriber left in both "plan-5m" and "plan-10m" after a
      // plan change gets the faster of the two — and gets it for nothing.
      // The delete is therefore scoped to the subscriber rather than to
      // the pair being written, so the previous group cannot survive a
      // plan change and quietly grant the old speed.
      expect(remove.sql).not.toContain("groupname");
      expect(remove.values).toEqual(["acc0001"]);
    });

    it("writes the plan's reply attributes into radreply and not into radcheck", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.writeSubscriber(subscriber());

      const reply = touching(client.calls, "radreply");
      const insert = reply.find((call) => isInsert(call.sql));
      expect(insert).toBeDefined();
      expect(insert!.values).toContain("Mikrotik-Rate-Limit");
      expect(insert!.values).toContain("1M/5M");

      // A rate limit belongs in radreply. In radcheck it would be a
      // CONDITION the subscriber has to satisfy rather than a limit that
      // is applied, and the subscriber would be rejected instead of
      // throttled. radgroupcheck would apply it to every member of the
      // group, not just this subscriber.
      expect(insert!.sql).not.toContain("radcheck");
      expect(insert!.sql).not.toContain("radgroupcheck");
      expect(
        writes(client.calls).some((call) => call.sql.includes("radgroupcheck")),
      ).toBe(false);
    });

    it("deletes the subscriber's existing reply attributes before inserting the new ones", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.writeSubscriber(subscriber());

      const reply = touching(client.calls, "radreply");
      const deleteIndex = reply.findIndex((call) => isDelete(call.sql));
      expect(deleteIndex).toBeGreaterThanOrEqual(0);

      const insertIndexes = reply
        .map((call, index) => (isInsert(call.sql) ? index : -1))
        .filter((index) => index >= 0);
      expect(insertIndexes.length).toBeGreaterThan(0);
      // The delete has to come first, or the plan change would leave the
      // old rate limit behind and the subscriber would be throttled to
      // the speed they just stopped paying for.
      expect(Math.min(...insertIndexes)).toBeGreaterThan(deleteIndex);

      // And the delete has to be scoped to this subscriber, not a sweep of
      // the whole table.
      const remove = reply[deleteIndex]!;
      expect(remove.sql).toContain("WHERE username =");
      expect(remove.values).toContain("acc0001");
    });

    it("writes exactly one reply attribute for each attribute it is given", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      const attributes = [
        { attribute: "Mikrotik-Rate-Limit", value: "1M/5M" },
        { attribute: "Session-Timeout", value: "3600" },
      ];
      await writer.writeSubscriber(subscriber({ attributes }));

      const inserted = touching(client.calls, "radreply").filter((call) =>
        isInsert(call.sql),
      );
      expect(inserted.length).toBe(attributes.length);
      for (const attribute of attributes) {
        expect(
          inserted.some(
            (call) =>
              call.values.includes(attribute.attribute) &&
              call.values.includes(attribute.value),
          ),
        ).toBe(true);
      }
    });

    it("refuses a subscriber with no username", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await expect(
        writer.writeSubscriber(subscriber({ username: "" })),
      ).rejects.toThrow(/needs a username/);

      // A row written under an empty name is a row nobody can look up, and
      // nothing may be written at all.
      expect(client.calls).toHaveLength(0);
    });

    it("refuses a subscriber whose username is only whitespace", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await expect(
        writer.writeSubscriber(subscriber({ username: "   " })),
      ).rejects.toThrow(/needs a username/);
      expect(client.calls).toHaveLength(0);
    });

    it("refuses a subscriber with an empty password", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      // The message has to say the subscriber cannot authenticate. An
      // empty password would create a subscriber who appears to exist in
      // FreeRADIUS and is rejected for reasons nobody can see.
      await expect(
        writer.writeSubscriber(subscriber({ password: "" })),
      ).rejects.toThrow(/cannot authenticate/);
      expect(client.calls).toHaveLength(0);
    });
  });

  describe("suspending a subscriber", () => {
    it("deletes the password row", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.suspendSubscriber("acc0001");

      const radcheck = touching(client.calls, "radcheck");
      expect(radcheck.length).toBe(1);
      expect(isDelete(radcheck[0]!.sql)).toBe(true);
      expect(radcheck[0]!.values).toContain("acc0001");
      // Only the password row goes, so the subscriber's other check
      // attributes survive the suspension.
      expect(radcheck[0]!.values).toContain(PASSWORD_ATTRIBUTE);
    });

    it("leaves the reply attributes and the group membership alone", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.suspendSubscriber("acc0001");

      // The subscriber has to stay known to FreeRADIUS: their accounting
      // still arrives and the operator can see what happened. Only the
      // ability to authenticate goes.
      expect(
        writes(client.calls).some((call) => call.sql.includes("radreply")),
      ).toBe(false);
      expect(
        writes(client.calls).some((call) => call.sql.includes("radusergroup")),
      ).toBe(false);
    });
  });

  describe("removing a subscriber", () => {
    it("deletes the password, the reply attributes and the group membership", async () => {
      const client = fakeClient();
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.removeSubscriber("acc0001");

      for (const table of ["radcheck", "radreply", "radusergroup"]) {
        const hits = touching(client.calls, table);
        expect(hits.length).toBe(1);
        expect(isDelete(hits[0]!.sql)).toBe(true);
        expect(hits[0]!.values).toContain("acc0001");
      }
    });
  });

  describe("asking whether a subscriber exists", () => {
    it("is true when the count is positive", async () => {
      const client = fakeClient({ queryRows: [{ count: 1n }] });
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      expect(await writer.hasSubscriber("acc0001")).toBe(true);
    });

    it("is false when the count is zero", async () => {
      const client = fakeClient({ queryRows: [{ count: 0n }] });
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      expect(await writer.hasSubscriber("acc0001")).toBe(false);
    });

    it("asks about the password row of that one subscriber, and writes nothing", async () => {
      const client = fakeClient({ queryRows: [{ count: 1n }] });
      const writer = new PostgresRadiusSubscriberWriter(
        client as unknown as PrismaClient,
      );

      await writer.hasSubscriber("acc0001");

      const queries = client.calls.filter((call) => call.kind === "query");
      expect(queries.length).toBe(1);
      expect(queries[0]!.sql).toContain("radcheck");
      expect(queries[0]!.values).toContain("acc0001");
      expect(queries[0]!.values).toContain(PASSWORD_ATTRIBUTE);
      // A question must not change the answer.
      expect(writes(client.calls)).toHaveLength(0);
    });
  });
});
