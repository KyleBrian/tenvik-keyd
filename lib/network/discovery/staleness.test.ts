import assert from "node:assert/strict";
import test from "node:test";
import { staleDiscoveryUpdateWhere } from "./staleness";

const statuses = { in: ["discovered", "unsupported"] };

test("a complete site run scopes stale marking to that site", () => {
  assert.deepEqual(
    staleDiscoveryUpdateWhere({
      scope: "site",
      siteId: "site-1",
      touchedIds: ["device-1"],
      collectorsComplete: true,
    }),
    { siteId: "site-1", id: { notIn: ["device-1"] }, status: statuses },
  );
});

test("a complete empty site run still reconciles that site's prior discoveries", () => {
  assert.deepEqual(
    staleDiscoveryUpdateWhere({
      scope: "site",
      siteId: "site-1",
      touchedIds: [],
      collectorsComplete: true,
    }),
    { siteId: "site-1", status: statuses },
  );
});

test("found devices remain excluded from stale marking", () => {
  assert.deepEqual(
    staleDiscoveryUpdateWhere({
      scope: "site",
      siteId: "site-1",
      touchedIds: ["device-1", "device-2"],
      collectorsComplete: true,
    }),
    {
      siteId: "site-1",
      id: { notIn: ["device-1", "device-2"] },
      status: statuses,
    },
  );
});

test("a failed collector prevents stale-device updates", () => {
  assert.equal(
    staleDiscoveryUpdateWhere({
      scope: "site",
      siteId: "site-1",
      touchedIds: [],
      collectorsComplete: false,
    }),
    null,
  );
});

test("a seed-router run never marks the rest of its site stale", () => {
  assert.equal(
    staleDiscoveryUpdateWhere({
      scope: "seed",
      siteId: "site-1",
      touchedIds: [],
      collectorsComplete: true,
    }),
    null,
  );
});

test("a subnet sweep does not mark non-MikroTik devices unreachable", () => {
  assert.equal(
    staleDiscoveryUpdateWhere({
      scope: "subnet",
      siteId: null,
      touchedIds: [],
      collectorsComplete: true,
    }),
    null,
  );
});
