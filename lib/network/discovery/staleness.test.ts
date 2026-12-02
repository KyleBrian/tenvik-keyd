import assert from "node:assert/strict";
import test from "node:test";
import { staleDiscoveryUpdateWhere } from "./staleness";

const statuses = { in: ["discovered", "unsupported"] };

test("a complete site run scopes stale marking to that site", () => {
  assert.deepEqual(
    staleDiscoveryUpdateWhere({
      scope: "site",
      siteId: "site-1",
      subnetHosts: [],
      responsiveHosts: [],
      touchedIds: ["device-1"],
      collectorsComplete: true,
    }),
    { siteId: "site-1", id: { notIn: ["device-1"] }, status: statuses },
  );
});

test("a complete empty subnet run updates only hosts in the swept range", () => {
  assert.deepEqual(
    staleDiscoveryUpdateWhere({
      scope: "subnet",
      siteId: null,
      subnetHosts: ["192.168.1.2", "192.168.1.3"],
      responsiveHosts: [],
      touchedIds: [],
      collectorsComplete: true,
    }),
    {
      ipAddress: { in: ["192.168.1.2", "192.168.1.3"] },
      status: statuses,
    },
  );
});

test("a responding non-MikroTik host is not marked unreachable", () => {
  assert.deepEqual(
    staleDiscoveryUpdateWhere({
      scope: "subnet",
      siteId: null,
      subnetHosts: ["192.168.1.2", "192.168.1.3"],
      responsiveHosts: ["192.168.1.2"],
      touchedIds: ["router-1"],
      collectorsComplete: true,
    }),
    {
      ipAddress: {
        in: ["192.168.1.2", "192.168.1.3"],
        notIn: ["192.168.1.2"],
      },
      id: { notIn: ["router-1"] },
      status: statuses,
    },
  );
});

test("a failed collector prevents stale-device updates", () => {
  assert.equal(
    staleDiscoveryUpdateWhere({
      scope: "site",
      siteId: "site-1",
      subnetHosts: [],
      responsiveHosts: [],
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
      subnetHosts: [],
      responsiveHosts: [],
      touchedIds: [],
      collectorsComplete: true,
    }),
    null,
  );
});

test("a subnet with no hosts cannot mark anything stale", () => {
  assert.equal(
    staleDiscoveryUpdateWhere({
      scope: "subnet",
      siteId: null,
      subnetHosts: [],
      responsiveHosts: [],
      touchedIds: [],
      collectorsComplete: true,
    }),
    null,
  );
});
