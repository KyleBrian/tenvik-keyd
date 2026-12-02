import assert from "node:assert/strict";
import test from "node:test";
import { addToOrganisationWithin, auth0EmailMatchesIdentity } from "./identity";
import type { TenantClient } from "./db";

test("adding an organisation member writes the membership and linked staff role", async () => {
  const membershipWrites: unknown[] = [];
  const staffWrites: unknown[] = [];
  let staffLookup = 0;
  const tx = {
    tenantMembership: {
      async upsert(args: unknown) {
        membershipWrites.push(args);
        return {};
      },
    },
    staffUser: {
      async findFirst() {
        staffLookup += 1;
        return null;
      },
      async create(args: unknown) {
        staffWrites.push(args);
        return {};
      },
    },
  } as unknown as TenantClient;

  await addToOrganisationWithin(tx, {
    identityId: "identity-1",
    tenantId: "tenant-1",
    role: "admin",
    email: "OWNER@EXAMPLE.COM",
    fullName: "ISP Owner",
    phone: "254712345009",
  });

  assert.equal(membershipWrites.length, 1);
  assert.deepEqual(membershipWrites[0], {
    where: {
      identityId_tenantId: {
        identityId: "identity-1",
        tenantId: "tenant-1",
      },
    },
    create: {
      identityId: "identity-1",
      tenantId: "tenant-1",
      role: "admin",
      status: "active",
    },
    update: { role: "admin", status: "active" },
  });
  assert.equal(staffLookup, 2);
  assert.deepEqual(staffWrites[0], {
    data: {
      tenantId: "tenant-1",
      identityId: "identity-1",
      email: "owner@example.com",
      fullName: "ISP Owner",
      role: "admin",
      status: "active",
      phone: "254712345009",
    },
  });
});


test("an old Auth0 session email cannot overwrite the confirmed identity email", () => {
  assert.equal(auth0EmailMatchesIdentity("new@example.com", "new@example.com"), true);
  assert.equal(auth0EmailMatchesIdentity("new@example.com", "old@example.com"), false);
  assert.equal(auth0EmailMatchesIdentity("New@Example.com", "new@example.com"), true);
});
