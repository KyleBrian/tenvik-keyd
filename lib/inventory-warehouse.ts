/**
 * The warehouse.
 *
 * WHY THIS IS NOT THE EQUIPMENT REGISTER
 *
 * The register — what each piece of equipment IS — is a different question
 * from what the warehouse holds. The register answers "what do we own and
 * what is it"; the warehouse answers "where is it, who has it, and how did
 * it get there". They are two readings of the same rows, and building the
 * second one on top of the first means there is one list of equipment and
 * one list of movements, rather than two lists that can disagree about the
 * same serial number.
 *
 * So this module does not create or edit equipment. It reads it, and reads
 * the movements, and says what is on the shelf, what is out with a
 * customer, and what has moved.
 *
 * WHY A MOVEMENT IS ITS OWN RECORD
 *
 * "This router is with Grace Wanjiru" is a fact about now, and it can be
 * wrong — somebody took it back, somebody swapped it, somebody returned a
 * different one. The movements table is the history that makes the current
 * state checkable: issue, return, replace, swap, with who did it and
 * when. Without it, the current assignment is an assertion with nothing
 * behind it.
 */

import { withTenant } from "./db";
import type { StaffSession } from "./auth";

export interface WarehouseItem {
  id: string;
  name: string;
  category: string;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  location: string | null;
  status: string;
  /** The customer holding it, if it is deployed. */
  customerId: string | null;
  customerName: string | null;
  customerAccount: string | null;
  purchasedAt: Date | null;
  createdAt: Date;
}

export interface WarehouseMovement {
  id: string;
  equipmentId: string;
  equipmentName: string;
  kind: string;
  reason: string | null;
  movedAt: Date;
  fromCustomerName: string | null;
  toCustomerName: string | null;
  movedByName: string | null;
}

export interface WarehouseSummary {
  /** On the shelf, ready to issue. */
  inStock: number;
  /** In service on a customer's line. */
  deployed: number;
  inService: number;
  faulty: number;
  retired: number;
  /** How many movements have been recorded. */
  movements: number;
  /** The last movement of any kind. */
  lastMovementAt: Date | null;
}

/**
 * The shelf.
 *
 * The rows come back with the customer on them, because "out with a
 * customer" is the state an operator needs to see and joining afterwards
 * would mean a second query per row.
 */
export async function listWarehouseItems(
  session: StaffSession,
  filter?: { status?: string; category?: string; search?: string },
): Promise<WarehouseItem[]> {
  const tenantId = session.tenantId;
  const needle = (filter?.search ?? "").trim();

  const rows = await withTenant(tenantId, (tx) =>
    tx.equipment.findMany({
      where: {
        tenantId,
        ...(filter?.status && filter.status !== "all"
          ? { status: filter.status }
          : {}),
        ...(filter?.category && filter.category !== "all"
          ? { category: filter.category }
          : {}),
        ...(needle
          ? {
              OR: [
                { name: { contains: needle, mode: "insensitive" } },
                { serialNumber: { contains: needle, mode: "insensitive" } },
                { model: { contains: needle, mode: "insensitive" } },
                { location: { contains: needle, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: [{ status: "asc" }, { category: "asc" }, { name: "asc" }],
      take: 300,
      select: {
        id: true,
        name: true,
        category: true,
        vendor: true,
        model: true,
        serialNumber: true,
        location: true,
        status: true,
        customerId: true,
        purchasedAt: true,
        createdAt: true,
        customer: { select: { fullName: true, accountNumber: true } },
      },
    }),
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    category: row.category,
    vendor: row.vendor,
    model: row.model,
    serialNumber: row.serialNumber,
    location: row.location,
    status: row.status,
    customerId: row.customerId,
    customerName: row.customer?.fullName ?? null,
    customerAccount: row.customer?.accountNumber ?? null,
    purchasedAt: row.purchasedAt,
    createdAt: row.createdAt,
  }));
}

/**
 * The movement history, newest first.
 */
export async function listWarehouseMovements(
  session: StaffSession,
  limit = 100,
): Promise<WarehouseMovement[]> {
  const tenantId = session.tenantId;

  const rows = await withTenant(tenantId, (tx) =>
    tx.equipmentMovement.findMany({
      where: { tenantId },
      orderBy: { movedAt: "desc" },
      take: limit,
      select: {
        id: true,
        equipmentId: true,
        kind: true,
        reason: true,
        movedAt: true,
        equipment: { select: { name: true } },
        fromCustomer: { select: { fullName: true } },
        toCustomer: { select: { fullName: true } },
        movedBy: { select: { fullName: true } },
      },
    }),
  );

  return rows.map((row) => ({
    id: row.id,
    equipmentId: row.equipmentId,
    equipmentName: row.equipment.name,
    kind: row.kind,
    reason: row.reason,
    movedAt: row.movedAt,
    fromCustomerName: row.fromCustomer?.fullName ?? null,
    toCustomerName: row.toCustomer?.fullName ?? null,
    movedByName: row.movedBy?.fullName ?? null,
  }));
}

/**
 * The counts for the strip.
 *
 * "Deployed" is not a status on the equipment row — a router in service is
 * in service whether it is on a customer's line or in the rack — so it is
 * counted from the holder. That is the honest way round: the fact that
 * something is out with a customer is the fact that it has a customer.
 */
export async function warehouseSummary(
  session: StaffSession,
): Promise<WarehouseSummary> {
  const tenantId = session.tenantId;

  return withTenant(tenantId, async (tx) => {
    const [grouped, deployed, movements, lastMovement] = await Promise.all([
      tx.equipment.groupBy({
        by: ["status"],
        where: { tenantId },
        _count: { _all: true },
      }),
      tx.equipment.count({ where: { tenantId, customerId: { not: null } } }),
      tx.equipmentMovement.count({ where: { tenantId } }),
      tx.equipmentMovement.findFirst({
        where: { tenantId },
        orderBy: { movedAt: "desc" },
        select: { movedAt: true },
      }),
    ]);

    const summary: WarehouseSummary = {
      inStock: 0,
      deployed,
      inService: 0,
      faulty: 0,
      retired: 0,
      movements,
      lastMovementAt: lastMovement?.movedAt ?? null,
    };

    for (const row of grouped) {
      if (row.status === "in_stock") summary.inStock = row._count._all;
      else if (row.status === "in_service") summary.inService = row._count._all;
      else if (row.status === "faulty") summary.faulty = row._count._all;
      else if (row.status === "retired") summary.retired = row._count._all;
    }

    return summary;
  });
}

/**
 * The categories on the shelf, for the filter.
 *
 * Taken from the rows rather than from a list in the code, because a
 * category that exists in the data and not in the code is the thing an
 * operator needs to see.
 */
export async function warehouseCategories(
  session: StaffSession,
): Promise<string[]> {
  const tenantId = session.tenantId;

  const rows = await withTenant(tenantId, (tx) =>
    tx.equipment.groupBy({ by: ["category"], where: { tenantId } }),
  );

  return rows.map((row) => row.category).sort((a, b) => a.localeCompare(b));
}
