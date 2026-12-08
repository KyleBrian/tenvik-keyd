import assert from "node:assert/strict";
import test from "node:test";

import { radiusUsernameFor } from "@/lib/radius/username";
import {
  normaliseRouterOsSessions,
  parseRouterOsBytes,
  parseRouterOsUptime,
  sessionSubscriberIdMap,
} from "./session-log";

test("RouterOS sessions using shared RADIUS usernames resolve to their tenant subscription", () => {
  const tenantId = "tenant-alpha";
  const subscription = {
    id: "subscription-1",
    radiusUsername: "hs712345678-11111111111141118111111111111111",
  };
  const ids = sessionSubscriberIdMap(tenantId, [subscription], true);
  const nasUsername = radiusUsernameFor(
    tenantId,
    subscription.radiusUsername,
    true,
  );

  assert.equal(ids.get(subscription.radiusUsername), subscription.id);
  assert.equal(ids.get(nasUsername), subscription.id);
});

test("tenant-owned RADIUS and local-auth sessions retain their plain username", () => {
  const tenantId = "tenant-alpha";
  const subscription = {
    id: "subscription-1",
    radiusUsername: "subscriber-1",
  };
  const ids = sessionSubscriberIdMap(tenantId, [subscription], false);

  assert.equal(ids.get(subscription.radiusUsername), subscription.id);
  assert.equal(ids.size, 1);
});

test("RouterOS uptime parser handles compound durations with integer arithmetic", () => {
  assert.equal(parseRouterOsUptime("1w2d3h4m5s"), 788645n);
  assert.equal(parseRouterOsUptime("45s"), 45n);
  assert.equal(parseRouterOsUptime("0s"), 0n);
});

test("RouterOS uptime parser rejects missing, empty and malformed observations", () => {
  assert.throws(() => parseRouterOsUptime(undefined), /valid uptime/);
  assert.throws(() => parseRouterOsUptime(""), /valid uptime/);
  assert.throws(() => parseRouterOsUptime("not-an-uptime"), /valid uptime/);
});

test("RouterOS byte parser preserves large counters as bigint", () => {
  assert.deepEqual(parseRouterOsBytes("9007199254740993/200"), {
    bytesIn: 9007199254740993n,
    bytesOut: 200n,
  });
});

test("RouterOS byte parser rejects missing, partial and malformed counter pairs", () => {
  assert.throws(() => parseRouterOsBytes(undefined), /valid bytes-in\/bytes-out pair/);
  assert.throws(() => parseRouterOsBytes("100/"), /valid bytes-in\/bytes-out pair/);
  assert.throws(() => parseRouterOsBytes("100"), /valid bytes-in\/bytes-out pair/);
  assert.throws(() => parseRouterOsBytes("-1/100"), /valid bytes-in\/bytes-out pair/);
});

test("PPPoE normalisation defaults missing counters to zero (RouterOS omits them on fresh sessions)", () => {
  const [session] = normaliseRouterOsSessions(
    [{ ".id": "*1", name: "subscriber-1", uptime: "10m" }],
    "pppoe",
    { now: new Date("2026-12-04T10:00:00.000Z") },
  );
  assert.equal(session.bytesIn, 0n);
  assert.equal(session.bytesOut, 0n);
});

test("HotSpot normalisation rejects a partial separate counter pair", () => {
  assert.throws(
    () => normaliseRouterOsSessions(
      [{
        ".id": "*2",
        user: "voucher-1",
        uptime: "30s",
        "bytes-in": "100",
      }],
      "hotspot",
      { now: new Date("2026-12-04T10:00:00.000Z") },
    ),
    /bytes-out counter/,
  );
});

test("valid RouterOS session counters and uptime are normalised without precision loss", () => {
  const now = new Date("2026-12-04T10:00:00.000Z");
  const [session] = normaliseRouterOsSessions(
    [{
      ".id": "*3",
      name: "subscriber-2",
      uptime: "1h2m3s",
      bytes: "9007199254740993/500",
      "caller-id": "AA:BB:CC:DD:EE:FF",
      address: "192.0.2.10",
    }],
    "pppoe",
    { now },
  );

  assert.ok(session);
  assert.equal(session.seconds, 3723n);
  assert.equal(session.bytesIn, 9007199254740993n);
  assert.equal(session.bytesOut, 500n);
  assert.equal(session.startedAt.toISOString(), "2026-12-04T08:57:57.000Z");
});
