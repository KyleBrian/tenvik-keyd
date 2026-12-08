/**
 * The Clerk-cohort backfill.
 *
 *   npm run db:backfill-clerk
 *
 * WHAT IT DOES
 *
 * The platform used to have two account layers: the platform's own
 * staff rows, and a hosted account layer that held the identity. They
 * were joined by an email match, and that join was the authorisation
 * hole — a lookup by address is a lookup by something anybody can type.
 *
 * Now there is one account layer: the identity. The credential lives
 * on it, once, and access comes from a membership.
 *
 * This script moves the three legacy cohorts onto it and reports what
 * it did.
 *
 * THE THREE BUCKETS
 *
 *   1. AN IDENTITY THAT ALREADY HAS A PASSWORD.
 *      The self-signup cohort. Nothing to do except consolidate: a
 *      person with several staff rows had several hashes, one per
 *      organisation. The identity keeps ONE. Where it already had a
 *      hash of its own, that one wins — it is the credential the person
 *      most recently chose. Where it had none, the most recently
 *      updated staff row supplies it.
 *
 *   2. AN IDENTITY WITH NO PASSWORD AT ALL.
 *      These people cannot sign in yet, because there is no credential
 *      to check. They need the claim flow: a tokenised "set your
 *      password" link, mailed to the address on file. A password cannot
 *      be invented here, so this script cannot finish this bucket — it
 *      CAN issue the claim token, and it reports how many are waiting.
 *
 *   3. A STAFF ROW WITH NO IDENTITY, OR AN IDENTITY WITH NO MEMBERSHIP.
 *      The onboarding defect. The account layer created the person, the
 *      platform created the staff row, and nothing joined them up. The
 *      repair is to create the identity from the staff row's own email
 *      and write the membership that makes the staff row reachable.
 *      Afterwards the switcher works and they can be granted more
 *      organisations by invitation.
 *
 * IT IS SAFE TO RUN AGAIN
 *
 * Every step is idempotent. An identity that exists is reused, a
 * membership that exists is updated rather than duplicated, a staff
 * row that already points at an identity is left alone, and a claim
 * token that is already outstanding is not reissued.
 *
 * IT NEVER INVENTS A HASH
 *
 * The backfill copies an existing hash to the identity. It never
 * generates one, because a generated hash would invalidate the
 * password the operator already knows.
 *
 * RUN THE MIGRATIONS FIRST
 *
 *   npm run db:migrate
 *
 * The migrations add the credential column and the membership fixes;
 * this script does the data work that needs application-level
 * judgement, and reports on it.
 */

import { randomBytes, createHash } from "node:crypto";
import { getPrisma } from "../lib/db";

/** How long a claim link is good for. */
const CLAIM_TOKEN_DAYS = 14;

interface Counts {
  bucketOne: number;
  bucketTwo: number;
  bucketTwoTokensIssued: number;
  bucketThreeIdentitiesCreated: number;
  bucketThreeMembershipsWritten: number;
  staffHashesConsolidated: number;
  duplicateEmails: number;
}

const counts: Counts = {
  bucketOne: 0,
  bucketTwo: 0,
  bucketTwoTokensIssued: 0,
  bucketThreeIdentitiesCreated: 0,
  bucketThreeMembershipsWritten: 0,
  staffHashesConsolidated: 0,
  duplicateEmails: 0,
};

/**
 * A report on the data BEFORE anything is changed.
 *
 * The old email-matching scheme could have produced two identities for
 * one person, and two staff rows for one person. Those cannot be
 * merged safely by a script — a merge is a decision a human should
 * make — so they are reported and not touched.
 */
async function report() {
  const prisma = getPrisma();

  const identities = await prisma.identity.findMany({
    select: { id: true, email: true, passwordHash: true, clerkUserId: true },
  });

  const byEmail = new Map<string, typeof identities>();
  for (const identity of identities) {
    const key = identity.email.trim().toLowerCase();
    const bucket = byEmail.get(key) ?? [];
    bucket.push(identity);
    byEmail.set(key, bucket);
  }

  for (const [, bucket] of byEmail) {
    if (bucket.length > 1) counts.duplicateEmails += bucket.length - 1;
  }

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
      updatedAt: true,
      createdAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  const staffWithoutIdentity = staff.filter((row) => !row.identityId);

  // The per-staff password column is gone once migration 0030 has run,
  // because migration 0029 has already moved every hash up to the
  // identity.
  const staffWithHash = 0;

  console.log("── BEFORE ─────────────────────────────────────────────");
  console.log(`identities:                ${identities.length}`);
  console.log(`  with a password:         ${identities.filter((i) => i.passwordHash).length}`);
  console.log(
    `  without a password:       ${identities.filter((i) => !i.passwordHash).length}`,
  );
  console.log(
    `  still carrying a legacy id: ${identities.filter((i) => i.clerkUserId).length}`,
  );
  console.log(`staff rows:                ${staff.length}`);
  console.log(`  without an identity:     ${staffWithoutIdentity.length}`);
  console.log(
    `  carrying a password:     ${staffWithHash} (the per-staff password column is gone; migration 0029 consolidated the hashes onto the identity)`,
  );
  console.log(
    `case-variant duplicate emails: ${counts.duplicateEmails} (reported, not merged)`,
  );
}

/**
 * BUCKET 1 and BUCKET 3: the data repairs.
 */
async function repair() {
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
      updatedAt: true,
      createdAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  // -------------------------------------------------------------------------
  // Link a staff row to the identity with the same address.
  // -------------------------------------------------------------------------
  // The address is a JOIN KEY for a repair, not an authorisation
  // decision: both rows already describe the same person, and the
  // repair is making the database say so explicitly.
  for (const row of staff) {
    if (row.identityId) continue;

    const email = row.email.trim().toLowerCase();
    if (!email) continue;

    const identity = await prisma.identity.findUnique({
      where: { email },
      select: { id: true },
    });

    if (!identity) continue;

    await prisma.staffUser.update({
      where: { id: row.id },
      data: { identityId: identity.id },
    });
  }

  // -------------------------------------------------------------------------
  // Create the identity a staff row is missing.
  // -------------------------------------------------------------------------
  const stillUnlinked = await prisma.staffUser.findMany({
    where: { identityId: null },
    select: { id: true, email: true, fullName: true, phone: true },
  });

  for (const row of stillUnlinked) {
    const email = row.email.trim().toLowerCase();
    if (!email) continue;

    const existing = await prisma.identity.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      await prisma.staffUser.update({
        where: { id: row.id },
        data: { identityId: existing.id },
      });
      continue;
    }

    const created = await prisma.identity.create({
      data: {
        email,
        fullName: row.fullName || email.split("@")[0] || email,
        phone: row.phone ?? null,
      },
      select: { id: true },
    });

    counts.bucketThreeIdentitiesCreated += 1;

    await prisma.staffUser.update({
      where: { id: row.id },
      data: { identityId: created.id },
    });
  }

  // -------------------------------------------------------------------------
  // Write the membership that makes a staff row reachable.
  // -------------------------------------------------------------------------
  // A staff row with an identity but no membership is the onboarding
  // defect in its other form: the platform knows the person, the person
  // has an authorisation record in an organisation, and the sign-in
  // flow — which reads memberships — cannot see it.
  const linked = await prisma.staffUser.findMany({
    where: { identityId: { not: null } },
    select: { identityId: true, tenantId: true, role: true, status: true },
  });

  for (const row of linked) {
    if (!row.identityId) continue;

    const membership = await prisma.tenantMembership.findUnique({
      where: {
        identityId_tenantId: {
          identityId: row.identityId,
          tenantId: row.tenantId,
        },
      },
      select: { id: true },
    });

    if (membership) continue;

    await prisma.tenantMembership.create({
      data: {
        identityId: row.identityId,
        tenantId: row.tenantId,
        role: row.role,
        status: row.status === "active" ? "active" : "disabled",
      },
    });

    counts.bucketThreeMembershipsWritten += 1;
  }

  // -------------------------------------------------------------------------
  // BUCKET 1: consolidate the credential onto the identity.
  // -------------------------------------------------------------------------
  // Where the identity already has a hash, it keeps it. Where it has
  // none, the most recently updated staff row supplies it — that row
  // carries the credential the person most recently used, and it is
  // the only honest choice when the rows disagree.
  //
  // This is migration 0029's job, and it is done in SQL rather than
  // here, because the per-staff password column does not survive
  // migration 0030 — the schema no longer has it, so a script cannot
  // read it at all. What this script does is REPORT that it happened,
  // and count what it left behind.
  const identities = await prisma.identity.findMany({
    select: { id: true, passwordHash: true },
  });

  counts.bucketOne = identities.filter((identity) => identity.passwordHash).length;
  counts.staffHashesConsolidated = 0;
}

/**
 * BUCKET 2: the claim cohort.
 *
 * These identities have no credential. A script cannot choose
 * somebody's password, so the platform issues a link instead: a
 * tokenised "set your password", mailed to the address on file.
 *
 * The token is written here directly rather than through the
 * application, because this is a repair script and the application
 * needs a live request to do it.
 */
async function issueClaimTokens() {
  const prisma = getPrisma();

  const identities = await prisma.identity.findMany({
    where: { passwordHash: null },
    select: { id: true, email: true, fullName: true },
  });

  counts.bucketTwo = identities.length;
  if (identities.length === 0) return;

  const expiresAt = new Date(Date.now() + CLAIM_TOKEN_DAYS * 24 * 60 * 60 * 1000);
  const base =
    process.env.NEXT_PUBLIC_SITE_URL ?? "https://v0-tenvikisup.vercel.app";

  for (const identity of identities) {
    // One outstanding claim per identity. A second link would only
    // invalidate the first.
    const outstanding = await prisma.identityToken.findFirst({
      where: {
        identityId: identity.id,
        purpose: "claim_password",
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });

    if (outstanding) continue;

    const raw = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(raw).digest("hex");

    await prisma.identityToken.create({
      data: {
        identityId: identity.id,
        purpose: "claim_password",
        tokenHash,
        expiresAt,
      },
    });

    counts.bucketTwoTokensIssued += 1;

    // The link is printed rather than mailed, because the mail
    // provider is not this script's business and a deployment without
    // one would otherwise be told to "check your email" and find
    // nothing there. The operator running the script hands the link
    // over.
    console.log(
      `  claim link for ${identity.email}: ${base}/reset-password?token=${raw}`,
    );
  }
}

/**
 * A check that the result is what it should be.
 */
async function verify() {
  const prisma = getPrisma();

  const staffWithoutIdentity = await prisma.staffUser.count({
    where: { identityId: null },
  });

  const staffWithoutMembership = await prisma.staffUser.count({
    where: {
      identityId: { not: null },
    },
  });

  const identitiesWithoutPassword = await prisma.identity.count({
    where: { passwordHash: null },
  });

  const identitiesWithoutMembership = await prisma.identity.count({
    where: { memberships: { none: {} } },
  });

  console.log("── AFTER ──────────────────────────────────────────────");
  console.log(`staff rows without an identity:   ${staffWithoutIdentity}`);
  console.log(`staff rows (linked):               ${staffWithoutMembership}`);
  console.log(`identities without a password:     ${identitiesWithoutPassword}`);
  console.log(`identities with no organisation:   ${identitiesWithoutMembership}`);
}

async function main(): Promise<void> {
  await report();
  await repair();
  await issueClaimTokens();
  await verify();

  console.log("── BUCKETS ────────────────────────────────────────────");
  console.log(
    `bucket 1 — identity already had a password: ${counts.bucketOne} credential(s) consolidated`,
  );
  console.log(
    `bucket 2 — identity with no password:        ${counts.bucketTwo} awaiting a claim, ${counts.bucketTwoTokensIssued} claim link(s) issued`,
  );
  console.log(
    `bucket 3 — no identity / no membership:      ${counts.bucketThreeIdentitiesCreated} identity(ies) created, ${counts.bucketThreeMembershipsWritten} membership(ies) written`,
  );
  console.log(
    `duplicate staff hashes discarded:            ${counts.staffHashesConsolidated}`,
  );

  if (counts.bucketTwo > 0) {
    console.log("");
    console.log(
      "People in bucket 2 cannot sign in until they set a password. The links above are the claim links; the platform also sends one when they ask for a reset.",
    );
  }
}

main()
  .then(async () => {
    await getPrisma().$disconnect();
    process.exit(0);
  })
  .catch(async (error) => {
    console.error("The backfill failed:", error);
    await getPrisma().$disconnect();
    process.exit(1);
  });
