import assert from "node:assert/strict";
import test from "node:test";
import { reconcileStaleDiscoveryDevices, staleDiscoveryUpdateWhere } from "./staleness";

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


test("production reconciliation does not write when a collector fails", async () => {
  let writes = 0;
  const result = await reconcileStaleDiscoveryDevices({
    tenantId: "tenant-1",
    scope: "site",
    siteId: "site-1",
    touchedIds: [],
    outcomes: [{ ok: true }, { ok: false }],
  }, async () => { writes += 1; });
  assert.equal(result, null);
  assert.equal(writes, 0);
});

test("production reconciliation scopes a complete empty run to its site", async () => {
  const writes: unknown[] = [];
  const result = await reconcileStaleDiscoveryDevices({
    tenantId: "tenant-1",
    scope: "site",
    siteId: "site-1",
    touchedIds: [],
    outcomes: [{ ok: true }, { ok: true }],
  }, async (args) => { writes.push(args); });
  assert.deepEqual(result, { siteId: "site-1", status: statuses });
  assert.deepEqual(writes, [{
    where: { tenantId: "tenant-1", siteId: "site-1", status: statuses },
    data: {
      status: "unreachable",
      statusReason: "the device was not seen in the latest complete discovery of this site",
    },
  }]);
});

test("production reconciliation excludes every device found by the run", async () => {
  const writes: unknown[] = [];
  await reconcileStaleDiscoveryDevices({
    tenantId: "tenant-1",
    scope: "site",
    siteId: "site-1",
    touchedIds: ["device-1", "device-2", "device-1"],
    outcomes: [{ ok: true }],
  }, async (args) => { writes.push(args); });
  assert.deepEqual(writes[0], {
    where: {
      tenantId: "tenant-1",
      siteId: "site-1",
      id: { notIn: ["device-1", "device-2"] },
      status: statuses,
    },
    data: {
      status: "unreachable",
      statusReason: "the device was not seen in the latest complete discovery of this site",
    },
  });
});
