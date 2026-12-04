import assert from "node:assert/strict";
import test from "node:test";

import { writeProfile } from "./mikrotik-profiles";
import type { RouterOsClient } from "./routeros";

test("HotSpot profile writes the configured session timeout and device count", async () => {
  const added: unknown[] = [];
  const client = {
    listHotspotProfiles: async () => [],
    addHotspotProfile: async (params: unknown) => {
      added.push(params);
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
});
