import assert from "node:assert/strict";
import test from "node:test";
import { isOrganisationOperational, slugifyOrganisation } from "./organisations";
import { chooseOrganisation, type Organisation } from "./identity";

const organisations: Organisation[] = [
  {
    tenantId: "tenant-b",
    tenantName: "Boreal ISP",
    tenantSlug: "boreal-isp",
    role: "viewer",
    status: "active",
    lastUsedAt: null,
  },
  {
    tenantId: "tenant-a",
    tenantName: "Aster ISP",
    tenantSlug: "aster-isp",
    role: "admin",
    status: "active",
    lastUsedAt: null,
  },
  {
    tenantId: "tenant-disabled",
    tenantName: "Disabled ISP",
    tenantSlug: "disabled-isp",
    role: "admin",
    status: "disabled",
    lastUsedAt: new Date("2026-01-01T00:00:00Z"),
  },
];

test("archived organisations cannot be opened as active workspaces", () => {
  assert.equal(isOrganisationOperational("active"), true);
  assert.equal(isOrganisationOperational("archived"), false);
});

test("organisation slugs are normalized and bounded", () => {
  assert.equal(slugifyOrganisation("Aster & Boreal Networks"), "aster-boreal-networks");
  assert.equal(slugifyOrganisation("---"), "operator");
  assert.ok(slugifyOrganisation("A".repeat(60)).length <= 40);
});

test("organisation selection respects active membership and requested org", () => {
  assert.equal(chooseOrganisation(organisations, "boreal-isp")?.tenantId, "tenant-b");
  assert.equal(chooseOrganisation(organisations, "disabled-isp")?.tenantId, "tenant-a");
  assert.equal(chooseOrganisation(organisations)?.tenantId, "tenant-a");
});
