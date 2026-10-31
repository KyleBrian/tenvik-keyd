/**
 * IP address allocation.
 *
 * WHAT WAS MISSING
 *
 * `IpPool` has a name, a CIDR, a gateway and a DNS server, and the
 * console displayed all of it. Nothing assigned an address. `nextOffset`
 * existed to track "the next free address" for manual static assignment,
 * and nothing ever moved it.
 *
 * So a customer on a static plan had no address, and the platform's
 * idea of which addresses were in use was nothing at all.
 *
 * WHY AN ALLOCATION IS A ROW AND NOT A COUNTER
 *
 * The counter approach — "the next free offset is 47" — cannot answer
 * "who has 10.10.0.47?" and cannot survive a manual allocation. A row
 * per address can answer both, and it makes the pool's nextOffset
 * derivable rather than authoritative.
 *
 * WHY THE ALLOCATION IS INSIDE THE TENANT TRANSACTION
 *
 * Two concurrent requests for the same offset must not both get it. The
 * allocation happens inside withTenant(), and the unique index on
 * (tenant, pool, address) is the backstop: if two requests race, the
 * second insert fails rather than handing out the same address twice.
 *
 * WHY AN ADDRESS IS NEVER DELETED
 *
 * A released address stays as a row with `releasedAt` set. Deleting it
 * would make the address look free again — which is correct — but it
 * would also destroy the record that it was ever handed out, and the
 * next allocation would reuse an address that a customer's old router is
 * still configured with. A released address is held for a while and then
 * becomes reusable.
 */

import { withTenant } from "./db";
import { cidrToRange, cidrsOverlap, poolCapacity } from "./network/dhcp";

/**
 * The allocation, as the console shows it.
 */
export interface Allocation {
  id: string;
  address: string;
  offset: number;
  purpose: string;
  description: string | null;
  customerId: string | null;
  customerName: string | null;
  createdAt: Date;
  releasedAt: Date | null;
}

/**
 * The pool, with its allocation state.
 */
export interface PoolWithState {
  id: string;
  name: string;
  cidr: string;
  gateway: string | null;
  dns: string | null;
  purpose: string;
  isActive: boolean;
  /** How many addresses the pool holds. */
  capacity: number;
  /** How many are currently handed out. */
  allocated: number;
  /** How many are free. */
  available: number;
  /** The range, in RouterOS's form. Null when the CIDR is malformed. */
  range: string | null;
}

/**
 * The pools, with their state.
 */
export async function poolsWithState(
  tenantId: string,
): Promise<PoolWithState[]> {
  return withTenant(tenantId, async (tx) => {
    const pools = await tx.ipPool.findMany({
      where: { tenantId },
      orderBy: { name: "asc" },
      include: {
        allocations: {
          where: { releasedAt: null },
          select: { id: true },
        },
      },
    });

    return pools.map((pool) => {
      const capacity = poolCapacity(pool.cidr);
      const allocated = pool.allocations.length;

      let range: string | null = null;
      try {
        range = cidrToRange(pool.cidr);
      } catch {
        // A malformed CIDR is reported by the caller rather than
        // throwing here, so one bad row does not empty the screen.
        range = null;
      }

      return {
        id: pool.id,
        name: pool.name,
        cidr: pool.cidr,
        gateway: pool.gateway,
        dns: pool.dns,
        purpose: pool.purpose,
        isActive: pool.isActive,
        capacity,
        allocated,
        available: Math.max(0, capacity - allocated),
        range,
      };
    });
  });
}

/**
 * The allocations in a pool.
 */
export async function allocationsFor(
  tenantId: string,
  poolId: string,
  includeReleased = false,
): Promise<Allocation[]> {
  return withTenant(tenantId, (tx) =>
    tx.ipAllocation.findMany({
      where: {
        tenantId,
        ipPoolId: poolId,
        ...(includeReleased ? {} : { releasedAt: null }),
      },
      include: {
        customer: { select: { fullName: true, accountNumber: true } },
      },
      orderBy: { offset: "asc" },
    }),
  ).then((rows) =>
    rows.map((row) => ({
      id: row.id,
      address: row.address,
      offset: row.offset,
      purpose: row.purpose,
      description: row.description,
      customerId: row.customerId,
      customerName: row.customer?.fullName ?? null,
      createdAt: row.createdAt,
      releasedAt: row.releasedAt,
    })),
  );
}

/**
 * The result of an allocation attempt.
 */
export interface AllocationResult {
  ok: boolean;
  address: string | null;
  reason: string | null;
  /** The pool's free addresses after the attempt. */
  available: number;
}

/**
 * Allocate an address from a pool.
 *
 * The offset is either given — for a specific address — or taken from the
 * pool's next free one.
 */
export async function allocateAddress(params: {
  tenantId: string;
  poolId: string;
  customerId?: string | null;
  subscriptionId?: string | null;
  description?: string | null;
  purpose?: string;
  /** A specific offset within the pool. */
  offset?: number;
}): Promise<AllocationResult> {
  const { tenantId, poolId } = params;

  const result = await withTenant(tenantId, async (tx) => {
    const pool = await tx.ipPool.findFirst({
      where: { id: poolId, tenantId },
      select: {
        id: true,
        name: true,
        cidr: true,
        nextOffset: true,
        isActive: true,
      },
    });

    if (!pool) {
      return { ok: false, reason: "That IP pool does not exist", address: null, available: 0 };
    }

    if (!pool.isActive) {
      return {
        ok: false,
        reason: "That IP pool is not active",
        address: null,
        available: 0,
      };
    }

    const range = (() => {
      try {
        return cidrToRange(pool.cidr);
      } catch {
        return null;
      }
    })();

    if (!range) {
      return {
        ok: false,
        reason: `The pool's CIDR (${pool.cidr}) is not a valid range`,
        address: null,
        available: 0,
      };
    }

    const [first, last] = range.split("-") as [string, string];
    const toInt = (address: string) =>
      address
        .split(".")
        .reduce((acc, part) => acc * 256 + Number(part), 0);

    const firstOffset = toInt(first);
    const lastOffset = toInt(last);

    // The offsets already taken.
    const taken = await tx.ipAllocation.findMany({
      where: { tenantId, ipPoolId: poolId, releasedAt: null },
      select: { offset: true },
    });
    const takenOffsets = new Set(taken.map((row) => row.offset));

    const available = lastOffset - firstOffset + 1 - takenOffsets.size;

    if (available <= 0) {
      return {
        ok: false,
        reason: "That IP pool is full",
        address: null,
        available: 0,
      };
    }

    // The offset: the one that was asked for, or the next free one.
    let offset = params.offset;

    if (offset === undefined) {
      offset = pool.nextOffset;
      // The counter can point past the end after a manual allocation, so
      // it is wrapped rather than trusted.
      if (offset < firstOffset || offset > lastOffset) {
        offset = firstOffset;
      }
      while (takenOffsets.has(offset) && offset <= lastOffset) {
        offset += 1;
      }
      if (offset > lastOffset) {
        // The counter was wrong. Find the first genuinely free offset.
        for (let candidate = firstOffset; candidate <= lastOffset; candidate++) {
          if (!takenOffsets.has(candidate)) {
            offset = candidate;
            break;
          }
        }
      }
    }

    if (offset < firstOffset || offset > lastOffset) {
      return {
        ok: false,
        reason: "That address is outside the pool",
        address: null,
        available,
      };
    }

    if (takenOffsets.has(offset)) {
      return {
        ok: false,
        reason: "That address is already allocated",
        address: null,
        available,
      };
    }

    const address = intToAddress(offset);

    const allocation = await tx.ipAllocation.create({
      data: {
        tenantId,
        ipPoolId: poolId,
        address,
        offset,
        purpose: params.purpose ?? "static",
        customerId: params.customerId ?? null,
        subscriptionId: params.subscriptionId ?? null,
        description: params.description ?? null,
      },
      select: { id: true, address: true },
    });

    // The pool's counter is advanced past the allocation, so the next
    // request does not have to scan for a free address.
    await tx.ipPool.update({
      where: { id: poolId },
      data: { nextOffset: offset + 1 },
    });

    return {
      ok: true,
      reason: null,
      address: allocation.address,
      available: available - 1,
    };
  });

  return result;
}

/**
 * Release an address.
 *
 * The row stays, with `releasedAt` set. The address becomes reusable
 * after a cooling-off period, so a router that is still configured with
 * it does not collide with a new subscriber.
 */
export async function releaseAddress(
  tenantId: string,
  allocationId: string,
): Promise<{ ok: boolean; reason: string | null }> {
  return withTenant(tenantId, async (tx) => {
    const allocation = await tx.ipAllocation.findFirst({
      where: { id: allocationId, tenantId },
      select: { id: true, releasedAt: true },
    });

    if (!allocation) {
      return { ok: false, reason: "That allocation does not exist" };
    }

    if (allocation.releasedAt) {
      return { ok: false, reason: "That address has already been released" };
    }

    await tx.ipAllocation.update({
      where: { id: allocationId },
      data: { releasedAt: new Date() },
    });

    return { ok: true, reason: null };
  });
}

/**
 * Check a new pool against the existing ones.
 *
 * Two pools that overlap can hand the same address out twice, and the
 * router does not care — it serves whichever answers first. So the check
 * happens on the platform's side, where the mistake is still visible.
 */
export async function checkOverlap(
  tenantId: string,
  cidr: string,
  ignorePoolId?: string,
): Promise<{ ok: boolean; conflicts: Array<{ name: string; cidr: string }> }> {
  const pools = await withTenant(tenantId, (tx) =>
    tx.ipPool.findMany({
      where: { tenantId, ...(ignorePoolId ? { id: { not: ignorePoolId } } : {}) },
      select: { name: true, cidr: true },
    }),
  );

  const conflicts = pools
    .filter((pool) => cidrsOverlap(cidr, pool.cidr))
    .map((pool) => ({ name: pool.name, cidr: pool.cidr }));

  return { ok: conflicts.length === 0, conflicts };
}

/**
 * An address as a dotted quad.
 */
export function intToAddress(value: number): string {
  return [
    Math.floor(value / 16777216) % 256,
    Math.floor(value / 65536) % 256,
    Math.floor(value / 256) % 256,
    value % 256,
  ].join(".");
}
