/**
 * Deterministic ownership and target helpers for local-auth fair-use queues.
 *
 * A subscriber can have more than one live IP session on the same router.
 * Each IP therefore needs its own queue. These helpers keep queue names and
 * ownership comments stable across worker runs, while allowing old single-IP
 * queues to be found and safely retired.
 */

import { isIP } from "node:net";
import { queueNameFor } from "@/lib/network/queues";

export interface LocalFupSessionIdentity {
  nasDeviceId: string | null;
  ipAddress: string | null;
}

export interface LocalFupTargets {
  /** Router ID -> unique host CIDR targets observed for this subscriber. */
  byRouter: Map<string, string[]>;
  /** Sessions that could not be safely mapped to a router and host address. */
  invalidCount: number;
}

/**
 * Collect every distinct live host address, preserving the router association.
 *
 * If invalidCount is non-zero, callers must not remove existing restrictions:
 * the platform cannot prove that it has identified every live session.
 */
export function collectLocalFupTargets(
  sessions: readonly LocalFupSessionIdentity[],
): LocalFupTargets {
  const targets = new Map<string, Set<string>>();
  let invalidCount = 0;

  for (const session of sessions) {
    if (!session.nasDeviceId || !session.ipAddress) {
      invalidCount++;
      continue;
    }

    const address = session.ipAddress.trim().split("/")[0] ?? "";
    const version = isIP(address);
    if (version === 0) {
      invalidCount++;
      continue;
    }

    const target = `${address}/${version === 4 ? 32 : 128}`;
    const routerTargets = targets.get(session.nasDeviceId) ?? new Set<string>();
    routerTargets.add(target);
    targets.set(session.nasDeviceId, routerTargets);
  }

  return {
    byRouter: new Map(
      [...targets.entries()].map(([routerId, values]) => [
        routerId,
        [...values].sort(),
      ]),
    ),
    invalidCount,
  };
}

/** A stable queue name for one subscriber IP on one tenant's router. */
export function localFupQueueName(
  username: string,
  target: string,
  tenantId: string,
): string {
  return queueNameFor(`fup-${username}-${target}`, tenantId);
}

/** The legacy queue name used before one-queue-per-IP enforcement. */
export function legacyLocalFupQueueName(
  username: string,
  tenantId: string,
): string {
  return queueNameFor(`fup-${username}`, tenantId);
}

/** Ownership comment for one managed subscriber/IP queue. */
export function localFupQueueComment(
  tenantId: string,
  username: string,
  target: string,
): string {
  return `${localFupQueueCommentPrefix(tenantId, username)}${target}`;
}

/** Prefix shared by all managed queues for one subscriber. */
export function localFupQueueCommentPrefix(
  tenantId: string,
  username: string,
): string {
  return `tenvik:fup:${tenantId}:v2:${encodeURIComponent(username)}:`;
}

/** The legacy comment used by the previous single-queue implementation. */
export function legacyLocalFupQueueComment(
  tenantId: string,
  username: string,
): string {
  return `tenvik:fup:${tenantId}:${username}`;
}

/** Is this comment owned by this subscriber, including legacy queues? */
export function isLocalFupQueueForSubscription(
  comment: string | null | undefined,
  tenantId: string,
  username: string,
): boolean {
  if (!comment) return false;
  return (
    comment.startsWith(localFupQueueCommentPrefix(tenantId, username)) ||
    comment === legacyLocalFupQueueComment(tenantId, username)
  );
}

/** Recover the owner from a Tenvik fair-use comment for orphan cleanup. */
export function localFupQueueOwner(
  comment: string,
  tenantId: string,
): string | null {
  const prefix = `tenvik:fup:${tenantId}:`;
  if (!comment.startsWith(prefix)) return null;

  const remainder = comment.slice(prefix.length);
  if (!remainder) return null;

  // New comments carry an explicit version marker and encode the owner, so
  // IPv6 targets and usernames containing delimiters cannot be confused.
  if (remainder.startsWith("v2:")) {
    const encodedOwner = remainder.slice(3).split(":")[0];
    if (!encodedOwner) return null;
    try {
      return decodeURIComponent(encodedOwner);
    } catch {
      return null;
    }
  }

  // Legacy comments had no target suffix. Keep the complete remainder so
  // older usernames containing a colon are not truncated during cleanup.
  return remainder;
}
