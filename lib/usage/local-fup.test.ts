import assert from "node:assert/strict";
import test from "node:test";

import {
  collectLocalFupTargets,
  isLocalFupQueueForSubscription,
  legacyLocalFupQueueComment,
  localFupQueueComment,
  localFupQueueCommentPrefix,
  localFupQueueName,
  localFupQueueOwner,
} from "./local-fup";

test("collects every distinct live IP per router", () => {
  const result = collectLocalFupTargets([
    { nasDeviceId: "router-a", ipAddress: "10.10.0.8/24" },
    { nasDeviceId: "router-a", ipAddress: "10.10.0.9" },
    { nasDeviceId: "router-a", ipAddress: "10.10.0.8" },
    { nasDeviceId: "router-b", ipAddress: "2001:db8::8/64" },
  ]);

  assert.equal(result.invalidCount, 0);
  assert.deepEqual(result.byRouter.get("router-a"), ["10.10.0.8/32", "10.10.0.9/32"]);
  assert.deepEqual(result.byRouter.get("router-b"), ["2001:db8::8/128"]);
});

test("counts incomplete session identities so callers can fail closed", () => {
  const result = collectLocalFupTargets([
    { nasDeviceId: "router-a", ipAddress: "10.10.0.8" },
    { nasDeviceId: null, ipAddress: "10.10.0.9" },
    { nasDeviceId: "router-b", ipAddress: null },
    { nasDeviceId: "router-c", ipAddress: "not-an-ip" },
  ]);

  assert.equal(result.invalidCount, 3);
  assert.deepEqual(result.byRouter.get("router-a"), ["10.10.0.8/32"]);
});

test("queue names are deterministic and distinct for separate IP targets", () => {
  const first = localFupQueueName("acct-001", "10.10.0.8/32", "tenant-a");
  const repeat = localFupQueueName("acct-001", "10.10.0.8/32", "tenant-a");
  const second = localFupQueueName("acct-001", "10.10.0.9/32", "tenant-a");
  const otherTenant = localFupQueueName("acct-001", "10.10.0.8/32", "tenant-b");

  assert.equal(first, repeat);
  assert.notEqual(first, second);
  assert.notEqual(first, otherTenant);
});

test("ownership comments round-trip usernames containing delimiters", () => {
  const username = "customer:branch one";
  const comment = localFupQueueComment("tenant-a", username, "2001:db8::8/128");

  assert.equal(
    comment,
    `${localFupQueueCommentPrefix("tenant-a", username)}2001:db8::8/128`,
  );
  assert.equal(localFupQueueOwner(comment, "tenant-a"), username);
  assert.equal(localFupQueueOwner(comment, "tenant-b"), null);
  assert.equal(isLocalFupQueueForSubscription(comment, "tenant-a", username), true);
  assert.equal(isLocalFupQueueForSubscription(comment, "tenant-a", "other-user"), false);
});

test("legacy single-queue comments remain recognizable for safe cleanup", () => {
  const comment = legacyLocalFupQueueComment("tenant-a", "acct-001");

  assert.equal(localFupQueueOwner(comment, "tenant-a"), "acct-001");
  assert.equal(isLocalFupQueueForSubscription(comment, "tenant-a", "acct-001"), true);

  const delimited = legacyLocalFupQueueComment("tenant-a", "customer:branch");
  assert.equal(localFupQueueOwner(delimited, "tenant-a"), "customer:branch");
});
