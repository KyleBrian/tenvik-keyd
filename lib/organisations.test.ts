import assert from "node:assert/strict";
import test from "node:test";
import { isOrganisationOperational, slugifyOrganisation } from "./organisations";
import { chooseOrganisation, type Organisation } from "./identity";
import { PLATFORM_TRIAL_DAYS, platformTrialState, platformTrialWindow } from "./platform/trial";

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

test("Tenvik organisation trial lasts fourteen days", () => {
  const start = new Date("2026-12-02T10:00:00.000Z");
  const trial = platformTrialWindow(start);
  assert.equal(PLATFORM_TRIAL_DAYS, 14);
  assert.equal(trial.endsAt.getTime() - trial.startedAt.getTime(), 14 * 24 * 60 * 60 * 1000);
});

test("Tenvik trial expiry is a date boundary and conversion wins", () => {
  const endsAt = new Date("2026-12-16T10:00:00.000Z");
  const trial = { startedAt: new Date("2026-12-02T10:00:00.000Z"), endsAt, convertedAt: null };
  assert.equal(platformTrialState(trial, new Date("2026-12-16T09:59:59.999Z")), "trialing");
  assert.equal(platformTrialState(trial, endsAt), "expired");
  assert.equal(platformTrialState({ ...trial, convertedAt: new Date("2026-12-10T10:00:00.000Z") }, endsAt), "converted");
});
