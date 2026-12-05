import assert from "node:assert/strict";
import test from "node:test";
import {
  SESSION_RENEW_INTERVAL_MS,
  SESSION_TTL_DAYS,
  SESSION_TTL_MS,
  renewSessionRecord,
  sessionExpiryFrom,
} from "./session-policy";

test("operator sessions use a 14-day sliding expiry", () => {
  assert.equal(SESSION_TTL_DAYS, 14);
  assert.equal(SESSION_TTL_MS, 14 * 24 * 60 * 60 * 1000);
});

test("active clients renew at a lower frequency than ordinary navigation", () => {
  assert.equal(SESSION_RENEW_INTERVAL_MS, 12 * 60 * 60 * 1000);
  assert.ok(SESSION_RENEW_INTERVAL_MS < SESSION_TTL_MS);
});

test("session expiry is calculated from the supplied clock", () => {
  const now = new Date("2026-12-05T09:00:00.000Z");
  assert.equal(
    sessionExpiryFrom(now).toISOString(),
    "2026-12-19T09:00:00.000Z",
  );
});

test("renewal binds expiry extension to the exact live session token", async () => {
  const now = new Date("2026-12-05T09:00:00.000Z");
  let received: unknown;
  const expiresAt = await renewSessionRecord(
    async (args) => {
      received = args;
      return { count: 1 };
    },
    { sessionId: "session-1", tokenHash: "a".repeat(64), now },
  );

  assert.equal(expiresAt?.toISOString(), "2026-12-19T09:00:00.000Z");
  assert.deepEqual(received, {
    where: {
      id: "session-1",
      tokenHash: "a".repeat(64),
      revokedAt: null,
      expiresAt: { gt: now },
    },
    data: { expiresAt },
  });
});

test("renewal cannot resurrect an expired or revoked database session", async () => {
  const result = await renewSessionRecord(
    async () => ({ count: 0 }),
    {
      sessionId: "session-revoked",
      tokenHash: "b".repeat(64),
      now: new Date("2026-12-05T09:00:00.000Z"),
    },
  );
  assert.equal(result, null);
});
