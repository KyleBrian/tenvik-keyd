import assert from "node:assert/strict";
import test from "node:test";

import type { TenantClient } from "@/lib/db";
import { radiusUsernameFor } from "@/lib/radius/username";
import { loadUsageMeasurementState } from "./measurement";

test("shared RADIUS measurement rows normalize to the platform username", async () => {
  const tenantId = "tenant-alpha";
  const username = "subscriber-1";
  const namespaced = radiusUsernameFor(tenantId, username, true);
  const older = new Date("2026-12-04T10:00:00.000Z");
  const newer = new Date("2026-12-04T10:15:00.000Z");
  const tx = {
    $queryRaw: async () => [
      {
        username: namespaced,
        latest_sample_at: older,
        latest_live_sample_at: older,
        has_live_session: true,
      },
      {
        username,
        latest_sample_at: newer,
        latest_live_sample_at: null,
        has_live_session: false,
      },
    ],
  } as unknown as TenantClient;

  const state = await loadUsageMeasurementState(tx, {
    tenantId,
    source: "radius",
    sharedRadius: true,
    requests: [{ username, periodStart: new Date("2026-12-01T00:00:00.000Z") }],
  });

  assert.equal(state.size, 1);
  assert.deepEqual(state.get(username), {
    latestSampleAt: newer,
    latestLiveSampleAt: older,
    hasLiveSession: true,
  });
});

test("tenant-owned RADIUS usernames remain unchanged", async () => {
  const tenantId = "tenant-alpha";
  const username = "subscriber-2";
  const sampledAt = new Date("2026-12-04T10:15:00.000Z");
  const tx = {
    $queryRaw: async () => [{
      username,
      latest_sample_at: sampledAt,
      latest_live_sample_at: null,
      has_live_session: false,
    }],
  } as unknown as TenantClient;

  const state = await loadUsageMeasurementState(tx, {
    tenantId,
    source: "radius",
    sharedRadius: false,
    requests: [{ username, periodStart: new Date("2026-12-01T00:00:00.000Z") }],
  });

  assert.equal(state.get(username)?.latestSampleAt, sampledAt);
  assert.equal(state.get(username)?.hasLiveSession, false);
});

test("measurement lookups are chunked instead of capped globally", async () => {
  let calls = 0;
  const tx = {
    $queryRaw: async () => {
      calls += 1;
      return [];
    },
  } as unknown as TenantClient;
  const requests = Array.from({ length: 501 }, (_, index) => ({
    username: `subscriber-${index}`,
    periodStart: new Date("2026-12-01T00:00:00.000Z"),
  }));

  const state = await loadUsageMeasurementState(tx, {
    tenantId: "tenant-alpha",
    source: "routeros",
    sharedRadius: false,
    requests,
  });

  assert.equal(calls, 2);
  assert.equal(state.size, 0);
});


test("baseline-only open sessions are live but remain unmeasured", async () => {
  let queryText = "";
  const tx = {
    $queryRaw: async (query: { sql?: string }) => {
      queryText = query.sql ?? "";
      return [{
        username: "subscriber-baseline",
        latest_sample_at: null,
        latest_live_sample_at: null,
        has_live_session: true,
      }];
    },
  } as unknown as TenantClient;

  const state = await loadUsageMeasurementState(tx, {
    tenantId: "tenant-alpha",
    source: "routeros",
    sharedRadius: false,
    requests: [{
      username: "subscriber-baseline",
      periodStart: new Date("2026-12-01T00:00:00.000Z"),
    }],
  });

  assert.match(queryText, /is_baseline\s*=\s*false/);
  assert.match(queryText, /is_freshness_sample\s*=\s*true/);
  assert.deepEqual(state.get("subscriber-baseline"), {
    latestSampleAt: null,
    latestLiveSampleAt: null,
    hasLiveSession: true,
  });
});

test("a real zero-byte counter observation still establishes measurement", async () => {
  const sampledAt = new Date("2026-12-04T10:15:00.000Z");
  const tx = {
    $queryRaw: async () => [{
      username: "subscriber-zero",
      latest_sample_at: sampledAt,
      latest_live_sample_at: sampledAt,
      has_live_session: true,
    }],
  } as unknown as TenantClient;

  const state = await loadUsageMeasurementState(tx, {
    tenantId: "tenant-alpha",
    source: "routeros",
    sharedRadius: false,
    requests: [{
      username: "subscriber-zero",
      periodStart: new Date("2026-12-01T00:00:00.000Z"),
    }],
  });

  assert.deepEqual(state.get("subscriber-zero"), {
    latestSampleAt: sampledAt,
    latestLiveSampleAt: sampledAt,
    hasLiveSession: true,
  });
});
