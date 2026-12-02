import assert from "node:assert/strict";
import test from "node:test";
import { staleDiscoveryScopeWhere } from "./staleness";

test("a site run scopes stale marking to that site", () => {
  assert.deepEqual(staleDiscoveryScopeWhere("site", "site-1"), {
    siteId: "site-1",
  });
});

test("a subnet run scopes stale marking to the exact swept hosts", () => {
  assert.deepEqual(
    staleDiscoveryScopeWhere("subnet", null, ["192.168.1.2", "192.168.1.3"]),
    { ipAddress: { in: ["192.168.1.2", "192.168.1.3"] } },
  );
});

test("a subnet with no hosts cannot mark anything stale", () => {
  assert.equal(staleDiscoveryScopeWhere("subnet", null, []), null);
});

test("a seed-router run never marks the rest of its site stale", () => {
  assert.equal(staleDiscoveryScopeWhere("seed", "site-1"), null);
});

test("duplicate subnet hosts are removed", () => {
  assert.deepEqual(
    staleDiscoveryScopeWhere("subnet", null, ["10.0.0.2", "10.0.0.2"]),
    { ipAddress: { in: ["10.0.0.2"] } },
  );
});
