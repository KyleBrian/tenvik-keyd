/**
 * The collectors.
 *
 * A collector is a small agent that runs at a site the platform cannot
 * reach. It polls for work, does the discovery locally, and posts the
 * result back.
 *
 * WHY A COLLECTOR IS NEEDED AT ALL
 *
 * The platform reaches a router by opening an OUTBOUND connection to it.
 * That works when the router can be routed to. It does not work when:
 *
 *   the site is behind a NAT with no port forward,
 *   the platform and the site are on different networks with no tunnel,
 *   the link is down — which is exactly when somebody wants to know what
 *   is on the other end.
 *
 * A collector at the site removes the platform from the path. The
 * collector makes one outbound HTTPS connection to the platform, and
 * everything else happens on the operator's own network.
 *
 * WHAT A COLLECTOR CAN DO
 *
 * Report the devices it has seen, for one site, to one operator.
 *
 * That is all. It cannot read subscribers, it cannot change a router, it
 * cannot reach another operator's data, and it cannot see a device outside
 * its own site. The token authenticates the collector and nothing else.
 *
 * WHY THE TOKEN IS HASHED
 *
 * So a database leak does not hand over a working credential. The hash is
 * what is stored; the token itself is shown exactly once, at enrolment,
 * and is never returned by an endpoint again.
 *
 * THE SAME SHAPE AS EVERY OTHER TOKEN IN THIS PLATFORM
 *
 * A random value, a SHA-256 hash in the database, a prefix kept so two
 * collectors can be told apart in the interface without the interface
 * being able to reconstruct either.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { withTenant } from "@/lib/db";

/** The prefix every collector token carries. */
export const COLLECTOR_TOKEN_PREFIX = "isc";

/**
 * The hash of a collector token.
 *
 * SHA-256 of the whole token, hex, exactly as the platform session and
 * the API keys do it.
 */
export function hashCollectorToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * A new collector token.
 *
 * The first part is the prefix shown in the interface, and the second is
 * thirty-two bytes of randomness. It is shown once and never again.
 */
export function generateCollectorToken(): {
  token: string;
  hash: string;
  prefix: string;
} {
  const secret = randomBytes(32).toString("hex");
  const token = `${COLLECTOR_TOKEN_PREFIX}_${secret}`;

  return {
    token,
    hash: hashCollectorToken(token),
    prefix: token.slice(0, 12),
  };
}

/**
 * Compare a presented token against a stored hash.
 *
 * Constant-time, so a caller cannot discover the hash by measuring how
 * long a wrong answer takes.
 */
export function collectorTokenMatches(
  presented: string,
  storedHash: string,
): boolean {
  const candidate = Buffer.from(hashCollectorToken(presented), "utf8");
  const expected = Buffer.from(storedHash, "utf8");

  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

/** A collector, as the platform knows it. */
export interface CollectorRecord {
  id: string;
  tenantId: string;
  siteId: string;
  name: string;
  status: string;
  version: string | null;
  lastSeenAt: Date | null;
  lastError: string | null;
  /** The first few characters of the token, for telling two apart. */
  tokenPrefix?: string;
}

/**
 * The collector a token belongs to.
 *
 * A revoked collector is not returned, even with the right token.
 *
 * The lookup is made WITHOUT a tenant context, because the tenant is what
 * is being looked up: the platform has to find the collector before it
 * knows which operator the request belongs to. That is the same circularity
 * the staff session has, and it is why `site_collectors` carries a
 * row-level security policy that is enabled but not forced — the same
 * arrangement `staff_users` and `sessions` have.
 *
 * The token hash is unique across the table, so exactly one collector can
 * match a given token.
 */
export async function authenticateCollector(
  token: string,
): Promise<CollectorRecord | null> {
  if (!token || token.trim().length === 0) return null;

  const hash = hashCollectorToken(token.trim());
  const { getPrisma } = await import("@/lib/db");

  const collector = await getPrisma().siteCollector.findFirst({
    where: { tokenHash: hash, status: { not: "revoked" } },
    select: {
      id: true,
      tenantId: true,
      siteId: true,
      name: true,
      status: true,
      version: true,
      lastSeenAt: true,
      lastError: true,
    },
  });

  return collector;
}

/**
 * Enrol a collector against a site.
 *
 * The token is returned once, by this function, and is never stored
 * anywhere the platform can read it back from.
 */
export async function enrollCollector(options: {
  tenantId: string;
  siteId: string;
  name: string;
}): Promise<{ collector: CollectorRecord; token: string }> {
  const { token, hash, prefix } = generateCollectorToken();

  const collector = await withTenant(options.tenantId, (tx) =>
    tx.siteCollector.create({
      data: {
        tenantId: options.tenantId,
        siteId: options.siteId,
        name: options.name,
        tokenHash: hash,
        tokenPrefix: prefix,
        status: "pending",
      },
      select: {
        id: true,
        tenantId: true,
        siteId: true,
        name: true,
        status: true,
        version: true,
        lastSeenAt: true,
        lastError: true,
      },
    }),
  );

  return { collector, token };
}

/**
 * Record that a collector has checked in.
 *
 * The collector's own version is recorded, because "the collector at
 * Westlands is on 1.2.0" is a question an operator has when something
 * stops working.
 */
export async function recordCollectorSeen(
  collector: CollectorRecord,
  version?: string | null,
): Promise<void> {
  await withTenant(collector.tenantId, (tx) =>
    tx.siteCollector.update({
      where: { id: collector.id },
      data: {
        lastSeenAt: new Date(),
        status: "online",
        lastError: null,
        ...(version ? { version } : {}),
      },
    }),
  );
}

/**
 * The discovery job a collector should do next.
 *
 * A collector sweeps a range. The range comes from the job, and the job
 * is created by the platform when the operator asks for a discovery at
 * that site.
 */
export async function nextCollectorJob(
  collector: CollectorRecord,
): Promise<{
  id: string;
  range: string | null;
  siteId: string;
} | null> {
  const job = await withTenant(collector.tenantId, (tx) =>
    tx.discoveryJob.findFirst({
      where: {
        tenantId: collector.tenantId,
        siteId: collector.siteId,
        scope: "collector",
        status: "pending",
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, target: true, siteId: true },
    }),
  );

  if (!job) return null;
  if (!job.target) {
    await withTenant(collector.tenantId, (tx) =>
      tx.discoveryJob.updateMany({
        where: {
          id: job.id,
          tenantId: collector.tenantId,
          siteId: collector.siteId,
          scope: "collector",
          status: "pending",
        },
        data: {
          status: "failed",
          error: "collector discovery job has no explicit private range",
          finishedAt: new Date(),
        },
      }),
    );
    return null;
  }

  // The read and claim are separate queries, so two collectors polling at
  // once can see the same pending row. The conditional update is the claim:
  // exactly one collector can move it from pending to running.
  const claimed = await withTenant(collector.tenantId, (tx) =>
    tx.discoveryJob.updateMany({
      where: {
        id: job.id,
        tenantId: collector.tenantId,
        siteId: collector.siteId,
        scope: "collector",
        status: "pending",
      },
      data: { status: "running", startedAt: new Date() },
    }),
  );

  if (claimed.count !== 1) return null;

  await withTenant(collector.tenantId, (tx) =>
    tx.siteCollector.update({
      where: { id: collector.id },
      data: { lastJobId: job.id },
    }),
  );

  // The site comes from the collector's own record rather than from the
  // job row, because the collector's site is the one that is certainly
  // right: the job was looked up by it.
  return { id: job.id, range: job.target, siteId: collector.siteId };
}

/**
 * The devices a collector reported.
 *
 * The report is merged the same way a platform-run discovery is merged,
 * so a device seen by the collector and by the platform is one device.
 */
export interface CollectorReport {
  ipAddress: string | null;
  macAddress: string | null;
  hostname: string | null;
  model: string | null;
  osVersion: string | null;
  manufacturer: string | null;
  deviceType: string | null;
  openPorts: number[];
  capabilities: string[];
  metadata?: Record<string, unknown>;
}
