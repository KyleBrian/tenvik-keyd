import assert from "node:assert/strict";
import test from "node:test";

import { radiusUsernameFor } from "@/lib/radius/username";
import { sessionSubscriberIdMap } from "./session-log";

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
