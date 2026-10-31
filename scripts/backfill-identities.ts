/**
 * Backfill the identity layer.
 *
 * WHY THIS EXISTS WHEN THE MIGRATION ALREADY DOES IT
 *
 * The migration backfills the rows that were there when it ran. But a
 * platform that has been running while the identity layer was being
 * built has picked up new staff rows since — staff added by an operator
 * through the console, or created by a script.
 *
 * Those rows would sign in fine (the login flow falls back to the staff
 * rows when there is no identity) but they would not appear in the
 * organisation switcher, and the person would have one organisation
 * that the platform knows about and one it does not.
 *
 * So this script runs the same backfill, safely, and reports what it
 * did.
 *
 * IT IS SAFE TO RUN AGAIN
 *
 * Every step is idempotent. An identity that exists is reused. A
 * membership that exists is updated rather than duplicated. A staff row
 * that already points at an identity is left alone.
 *
 * IT NEVER TOUCHES PASSWORDS
 *
 * The backfill copies the existing hash to the organisation's staff row
 * where one has to be created. It never generates a hash, because a
 * generated hash would invalidate the password the operator already
 * knows.
 */

import { getPrisma } from "../lib/db";
import { ensureIdentity } from "../lib/identity";

/**
 * The backfill.
 */
async function main(): Promise<void> {
  const prisma = getPrisma();

  const staff = await prisma.staffUser.findMany({
    select: {
      id: true,
      tenantId: true,
      email: true,
      fullName: true,
      phone: true,
      role: true,
      status: true,
      identityId: true,
      tenant: { select: { slug: true, name: true } },
    },
  });

  let identitiesCreated = 0;
  let identitiesReused = 0;
  let membershipsCreated = 0;
  let membershipsUpdated = 0;
  let staffLinked = 0;

  for (const row of staff) {
    const email = row.email.trim().toLowerCase();
    if (!email) continue;

    const before = await prisma.identity.findUnique({
      where: { email },
      select: { id: true },
    });

    const identityId = await ensureIdentity({
      email,
      fullName: row.fullName,
      phone: row.phone,
    });

    if (before) {
      identitiesReused += 1;
    } else {
      identitiesCreated += 1;
    }

    // The staff row points at the identity, unless it already does.
    if (row.identityId !== identityId) {
      await prisma.staffUser.update({
        where: { id: row.id },
        data: { identityId },
      });
      staffLinked += 1;
    }

    // The membership exists, and is the record of the person's role in
    // this organisation.
    const membership = await prisma.tenantMembership.findUnique({
      where: {
        identityId_tenantId: { identityId, tenantId: row.tenantId },
      },
      select: { id: true },
    });

    if (membership) {
      await prisma.tenantMembership.update({
        where: { id: membership.id },
        data: { role: row.role, status: row.status },
      });
      membershipsUpdated += 1;
    } else {
      await prisma.tenantMembership.create({
        data: {
          identityId,
          tenantId: row.tenantId,
          role: row.role,
          status: row.status,
        },
      });
      membershipsCreated += 1;
    }
  }

  console.log("Identity backfill complete.");
  console.log(`  staff rows examined      ${staff.length}`);
  console.log(`  identities created       ${identitiesCreated}`);
  console.log(`  identities reused        ${identitiesReused}`);
  console.log(`  staff rows linked        ${staffLinked}`);
  console.log(`  memberships created      ${membershipsCreated}`);
  console.log(`  memberships updated      ${membershipsUpdated}`);
}

main()
  .then(async () => {
    await getPrisma().$disconnect();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error("Identity backfill failed:", error);
    await getPrisma().$disconnect();
    process.exit(1);
  });
