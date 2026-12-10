/**
 * The before-the-write check for local accounts.
 *
 * The bug this test exists for: the check fired only for an explicit
 * "router_local", so a subscriber created with "automatic" was allowed
 * through and then failed at provisioning time, when nobody was looking.
 * Automatic resolves to a real authority, and the refusal has to follow the
 * same resolution the provisioning path uses.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  needsLocalAccountWrite,
  supportsAccessAccountReconcile,
} from "./access-account";

test("a connector below 1.3.0 cannot write local accounts", () => {
  assert.equal(supportsAccessAccountReconcile("1.2.0"), false);
  assert.equal(supportsAccessAccountReconcile("1.2.99"), false);
  assert.equal(supportsAccessAccountReconcile("0.9.9"), false);
  assert.equal(supportsAccessAccountReconcile(null), false);
  assert.equal(supportsAccessAccountReconcile("not-a-version"), false);
});

test("1.3.0 and later can write local accounts", () => {
  assert.equal(supportsAccessAccountReconcile("1.3.0"), true);
  assert.equal(supportsAccessAccountReconcile("1.3.4"), true);
  assert.equal(supportsAccessAccountReconcile("1.4.0"), true);
  assert.equal(supportsAccessAccountReconcile("2.0.0"), true);
});

test("an explicit local authority is always written on the router", () => {
  assert.equal(needsLocalAccountWrite("router_local", "router"), true);
  assert.equal(needsLocalAccountWrite("router_local", "none"), false);
});

test("automatic that resolves to the router is treated as local", () => {
  // This is the hole: the form says "automatic", the policy says the router,
  // and the account write needs the connector.
  assert.equal(needsLocalAccountWrite("router_local", "router"), true);
  assert.equal(needsLocalAccountWrite(null, "router"), true);
});

test("automatic that resolves to FreeRADIUS is not a router write", () => {
  assert.equal(needsLocalAccountWrite("freeradius", "freeradius"), false);
  assert.equal(needsLocalAccountWrite(null, "freeradius"), false);
});

test("no target means nothing is blocked here", () => {
  // An ambiguous or missing router fails later with its own message; the
  // connector check must not invent a different one.
  assert.equal(needsLocalAccountWrite("router_local", "none"), false);
  assert.equal(needsLocalAccountWrite("freeradius", "none"), false);
});
