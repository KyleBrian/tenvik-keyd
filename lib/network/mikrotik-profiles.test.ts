import assert from "node:assert/strict";
import test from "node:test";

import { writeProfile } from "./mikrotik-profiles";
import type { RouterOsClient } from "./routeros";

test("HotSpot profile write is read back before it is reported as applied", async () => {
  const added: unknown[] = [];
  let profileRows: Array<Record<string, string>> = [];
  const client = {
    listPppProfiles: async () => [],
    listHotspotProfiles: async () => profileRows,
    addHotspotProfile: async (params: {
      name: string;
      rateLimit: string;
      sessionTimeout: number;
      sharedUsers: number;
    }) => {
      added.push(params);
      profileRows = [{
        name: params.name,
        "rate-limit": params.rateLimit,
        "session-timeout": String(params.sessionTimeout),
        "shared-users": String(params.sharedUsers),
      }];
      return [];
    },
  } as unknown as RouterOsClient;

  const result = await writeProfile(client, {
    name: "family-10m",
    downloadKbps: 10_000,
    uploadKbps: 2_000,
    sessionTimeoutMinutes: 45,
    sharedUsers: 4,
    pppoe: false,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(added[0], {
    name: "family-10m",
    rateLimit: "2M/10M",
    sessionTimeout: 2700,
    sharedUsers: 4,
    comment: "Tenvik plan profile",
  });
  assert.match(result.detail, /hotspot profile created/);
});

test("a profile write is not reported as applied when RouterOS read-back disagrees", async () => {
  const client = {
    listPppProfiles: async () => [],
    listHotspotProfiles: async () => [],
    addHotspotProfile: async () => [],
  } as unknown as RouterOsClient;

  const result = await writeProfile(client, {
    name: "family-10m",
    downloadKbps: 10_000,
    uploadKbps: 2_000,
    sessionTimeoutMinutes: 45,
    sharedUsers: 4,
    pppoe: false,
  });

  assert.equal(result.ok, false);
  assert.match(result.reason ?? "", /read-back did not match/);
});

test("a PPPoE-only package does not create an unused HotSpot profile", async () => {
  let pppRows: Array<Record<string, string>> = [];
  let hotspotReads = 0;
  const client = {
    listPppProfiles: async () => pppRows,
    addPppProfile: async (params: {
      name: string;
      rateLimit: string;
      idleTimeout: number;
      onlyOne: boolean;
      comment: string;
    }) => {
      pppRows = [{ name: params.name, "rate-limit": params.rateLimit }];
      return [];
    },
    listHotspotProfiles: async () => {
      hotspotReads += 1;
      return [];
    },
  } as unknown as RouterOsClient;

  const result = await writeProfile(client, {
    name: "fiber-20m",
    downloadKbps: 20_000,
    uploadKbps: 5_000,
    sessionTimeoutMinutes: 60,
    pppoe: true,
    hotspot: false,
  });

  assert.equal(result.ok, true);
  assert.equal(hotspotReads, 0);
  assert.match(result.detail, /ppp profile created/);
});
