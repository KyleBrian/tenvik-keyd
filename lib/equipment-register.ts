/**
 * The equipment register.
 *
 * WHAT THIS IS
 *
 * The register of the hardware an ISP owns: the routers, the OLTs, the
 * switches, the boxes at customers' premises, the antennas and the power.
 *
 * It was a table you could look at. There was no way to record a router,
 * no way to retire one, and no way to say what a thing was — which meant
 * the register could not be a register, only a list.
 *
 * WHERE THE READS AND WRITES LIVE
 *
 * Everything here reads inside withTenant(), which sets the transaction-local
 * tenant context the row-level security policies require. There is no code
 * path in this module that reads business data without it.
 *
 * THE MOVEMENT LOG
 *
 * `Equipment.customerId` says which customer holds a box. Without a history
 * of how it got there, that field could only ever be set once and never
 * corrected: there is no way to say "this CPE came back and went to somebody
 * else", and no way to answer "which box did this customer have in March".
 *
 * So every change of state, holder or location writes an EquipmentMovement
 * row, and the register reads it back. The movement's kind is one of the
 * four the model's vocabulary allows; the precise sentence goes in its
 * reason, because "the status changed" is not a fact anybody can act on and
 * "the status changed from in stock to faulty" is.
 */

import { withTenant, type TenantClient } from "@/lib/db";
import {
  EQUIPMENT_STATUSES,
  equipmentStatusLabel,
  isEquipmentStatus,
  type EquipmentDraft,
} from "./equipment-catalogue";

// ---------------------------------------------------------------------------
// The shapes the console works with
// ---------------------------------------------------------------------------

/**
 * One item on the register, as the console shows it.
 *
 * The category and the status are plain strings rather than the two unions,
 * because the database does not enforce them: an item written by an older
 * version of the platform, or by hand, can carry a value this one does not
 * know. Such an item is still shown — it is somebody's real equipment — but
 * it cannot be counted into a category, and it cannot be picked for a new
 * item.
 */
export interface EquipmentItem {
  id: string;
  name: string;
  category: string;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  ipAddress: string | null;
  location: string | null;
  status: string;
  /** The customer holding it. Null for stock, and for kit that is not a CPE. */
  customerId: string | null;
  customerName: string | null;
  notes: string | null;
  purchasedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** How many movements it has. */
  movements: number;
  /** When it last moved. */
  lastMovementAt: Date | null;
}

/** One movement, as the console shows it. */
export interface EquipmentMovement {
  id: string;
  kind: string;
  reason: string | null;
  fromCustomerId: string | null;
  toCustomerId: string | null;
  fromCustomerName: string | null;
  toCustomerName: string | null;
  movedByName: string | null;
  movedAt: Date;
}

/** A customer, for the picker. */
export interface EquipmentCustomer {
  id: string;
  name: string;
  accountNumber: string | null;
}

// ---------------------------------------------------------------------------
// Reading the register
// ---------------------------------------------------------------------------

/**
 * Every item on this operator's register, with its movement count.
 *
 * The counts are read in the same transaction as the items, so the strip at
 * the top of the screen and the list under it cannot disagree.
 */
export async function loadEquipmentRegister(
  tenantId: string,
): Promise<EquipmentItem[]> {
  return withTenant(tenantId, async (tx) => {
    const items = await tx.equipment.findMany({
      where: { tenantId },
      include: {
        customer: { select: { fullName: true } },
      },
      orderBy: { name: "asc" },
    });

    const ids = items.map((item) => item.id);

    // The movement counts. A group by rather than a count per item: this is
    // one query for the whole register instead of one per row.
    const tallies = ids.length
      ? await tx.equipmentMovement.groupBy({
          by: ["equipmentId"],
          where: { tenantId, equipmentId: { in: ids } },
          _count: { _all: true },
          _max: { movedAt: true },
        })
      : [];

    const byEquipment = new Map(
      tallies.map((tally) => [
        tally.equipmentId,
        {
          count: tally._count._all,
          last: tally._max.movedAt ?? null,
        },
      ]),
    );

    return items.map((item) => {
      const tally = byEquipment.get(item.id);

      return {
        id: item.id,
        name: item.name,
        category: item.category,
        vendor: item.vendor,
        model: item.model,
        serialNumber: item.serialNumber,
        ipAddress: item.ipAddress,
        location: item.location,
        status: item.status,
        customerId: item.customerId,
        customerName: item.customer?.fullName ?? null,
        notes: item.notes,
        purchasedAt: item.purchasedAt,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        movements: tally?.count ?? 0,
        lastMovementAt: tally?.last ?? null,
      };
    });
  });
}

/**
 * The movement history of one item, newest first.
 */
export async function loadEquipmentMovements(
  tenantId: string,
  equipmentId: string,
): Promise<EquipmentMovement[]> {
  return withTenant(tenantId, async (tx) => {
    const movements = await tx.equipmentMovement.findMany({
      where: { tenantId, equipmentId },
      include: {
        fromCustomer: { select: { fullName: true } },
        toCustomer: { select: { fullName: true } },
        movedBy: { select: { fullName: true } },
      },
      orderBy: { movedAt: "desc" },
      take: 100,
    });

    return movements.map((movement) => ({
      id: movement.id,
      kind: movement.kind,
      reason: movement.reason,
      fromCustomerId: movement.fromCustomerId,
      toCustomerId: movement.toCustomerId,
      fromCustomerName: movement.fromCustomer?.fullName ?? null,
      toCustomerName: movement.toCustomer?.fullName ?? null,
      movedByName: movement.movedBy?.fullName ?? null,
      movedAt: movement.movedAt,
    }));
  });
}

/**
 * The customers a box can be issued to.
 *
 * Bounded, because this is a picker and not a report: an ISP with ten
 * thousand customers does not want ten thousand options in a dropdown, and
 * the search on the register is the way to find the rest.
 */
export async function loadEquipmentCustomers(
  tenantId: string,
  limit = 500,
): Promise<EquipmentCustomer[]> {
  return withTenant(tenantId, async (tx) => {
    const customers = await tx.customer.findMany({
      where: { tenantId },
      select: { id: true, fullName: true, accountNumber: true },
      orderBy: { fullName: "asc" },
      take: limit,
    });

    return customers.map((customer) => ({
      id: customer.id,
      name: customer.fullName,
      accountNumber: customer.accountNumber,
    }));
  });
}

// ---------------------------------------------------------------------------
// The filters
// ---------------------------------------------------------------------------

export interface EquipmentFilters {
  /** The category to show. "all" means every one of them. */
  category: string;
  /** The status to show. "all" means every one of them. */
  status: string;
  /** Free text over the name, the serial number and the location. */
  search: string;
}

export const EMPTY_EQUIPMENT_FILTERS: EquipmentFilters = {
  category: "all",
  status: "all",
  search: "",
};

/**
 * Read the filters out of the query string.
 *
 * The console's filters are a GET form, so the filters ARE the URL. An
 * operator can send a colleague "the routers that are faulty" and the
 * colleague opens the same list.
 *
 * Every value is checked against what the platform knows. A hand-edited URL
 * is not an error; it is a filter that matches nothing, and it must not
 * become a way to make the page do something else.
 */
export function parseEquipmentFilters(
  params: Record<string, string | string[] | undefined>,
): EquipmentFilters {
  const first = (value: string | string[] | undefined): string => {
    const raw = Array.isArray(value) ? value[0] : value;
    return (raw ?? "").trim();
  };

  const category = first(params.category);
  const status = first(params.status);

  // Categories are the operator's own words now. A filter that names one
  // that does not exist on the register simply matches nothing, which is
  // the honest answer; there is no need to reject it.
  const categoryFilter =
    category.length === 0 || category === "all"
      ? "all"
      : category.slice(0, 120);

  return {
    category: categoryFilter,
    status: isEquipmentStatus(status) ? status : "all",
    search: first(params.q).slice(0, 120),
  };
}
/**
 * Apply the filters.
 *
 * The search is over the name, the serial number, the vendor, the model and
 * the location — the five things printed on the label the operator is
 * holding, and the two things a technician says out loud when they ring.
 */
export function filterEquipment(
  items: EquipmentItem[],
  filters: EquipmentFilters,
): EquipmentItem[] {
  const needle = filters.search.toLowerCase();

  return items.filter((item) => {
    if (filters.category !== "all" && item.category !== filters.category) {
      return false;
    }
    if (filters.status !== "all" && item.status !== filters.status) {
      return false;
    }
    if (needle.length > 0) {
      const haystack = [
        item.name,
        item.serialNumber,
        item.vendor,
        item.model,
        item.location,
        item.customerName,
      ]
        .filter((part): part is string => Boolean(part))
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

// ---------------------------------------------------------------------------
// The summary
// ---------------------------------------------------------------------------

export interface EquipmentSummary {
  total: number;
  byStatus: Record<string, number>;
  byCategory: Record<string, number>;
  /** How many of them are in a customer's hands. */
  assigned: number;
  /** How many have never moved. */
  neverMoved: number;
  /**
   * How many carry a status the platform does not know.
   *
   * Counted rather than hidden, because a strip that adds up to fewer than
   * the total is a strip that is lying about the estate.
   */
  unknownStatus: number;
  /**
   * Categories are the operator's own words now, so there is no "unknown"
   * category — every value is a real one. This field stays for the older
   * rows that still carry a value this version does not recognise.
   */
  unknownCategory: number;
}

/**
 * The numbers at the top of the screen.
 *
 * The summary is over EVERY item, not over the filtered list. A filter that
 * changes the totals is a filter that can lie: an operator who filtered to
 * one category and saw "3 items" would be right about the filter and wrong
 * about the estate. The list says how many are showing; the strip says how
 * many there are.
 */
export function summariseEquipment(items: EquipmentItem[]): EquipmentSummary {
  const byStatus: Record<string, number> = {};
  const byCategory: Record<string, number> = {};

  for (const status of EQUIPMENT_STATUSES) byStatus[status.value] = 0;
  // Categories are free text now, so the strip is built from whatever the
  // register actually holds rather than from a fixed list.

  let assigned = 0;
  let neverMoved = 0;
  let unknownStatus = 0;

  for (const item of items) {
    if (item.status in byStatus) {
      byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
    } else {
      unknownStatus += 1;
      byStatus[item.status] = 1;
    }

    byCategory[item.category] = (byCategory[item.category] ?? 0) + 1;

    if (item.customerId) assigned += 1;
    if (item.movements === 0) neverMoved += 1;
  }

  return {
    total: items.length,
    byStatus,
    byCategory,
    assigned,
    neverMoved,
    unknownStatus,
    unknownCategory: 0,
  };
}

// ---------------------------------------------------------------------------
// What a change means
// ---------------------------------------------------------------------------

/**
 * The state of an item, as far as the movement log is concerned.
 */
export interface EquipmentState {
  status: string;
  customerId: string | null;
  location: string | null;
}

/** A movement the register wants written. */
export interface EquipmentChange {
  kind: "issue" | "return" | "swap" | "replace";
  reason: string;
  fromCustomerId: string | null;
  toCustomerId: string | null;
}

/**
 * The movements a change of state deserves.
 *
 * Three facts are worth a row each, because they are the three an operator
 * asks about later: who holds it, what state it is in, and where it is.
 *
 * The kind is one of the four the model's vocabulary allows, and the
 * mapping is forced by that vocabulary rather than chosen for elegance:
 *
 *   issue    it went to a customer it was not with before.
 *   return   it came back from a customer.
 *   swap     it went from one customer to another.
 *   replace  it changed state without changing hands — a status change, a
 *            move, a retirement.
 *
 * The exact sentence goes in the reason, because the kind alone does not say
 * what happened: "replace" says that the unit changed, and the reason says
 * that it was marked faulty at the Kilimani POP.
 *
 * A change of holder that also changes the status is ONE row, not two: the
 * status is part of the sentence. Two rows for one edit is a history that
 * says the same thing twice.
 */
export function movementsFor(
  before: EquipmentState,
  after: EquipmentState,
  names: { from: string | null; to: string | null },
): EquipmentChange[] {
  const changes: EquipmentChange[] = [];

  const customerChanged = before.customerId !== after.customerId;
  const statusChanged = before.status !== after.status;
  const locationChanged = (before.location ?? "") !== (after.location ?? "");

  if (customerChanged) {
    const kind = after.customerId
      ? before.customerId
        ? "swap"
        : "issue"
      : "return";

    const toName = names.to ?? "a customer";
    const fromName = names.from ?? "a customer";

    let reason =
      kind === "issue"
        ? `Issued to ${toName}.`
        : kind === "return"
          ? `Returned to stock from ${fromName}.`
          : `Moved from ${fromName} to ${toName}.`;

    if (statusChanged) {
      reason += ` Status set to ${equipmentStatusLabel(after.status)}.`;
    }

    changes.push({
      kind,
      reason,
      fromCustomerId: before.customerId,
      toCustomerId: after.customerId,
    });

    return changes;
  }

  if (statusChanged) {
    changes.push({
      kind: "replace",
      reason: `Status changed from ${equipmentStatusLabel(
        before.status,
      ).toLowerCase()} to ${equipmentStatusLabel(after.status).toLowerCase()}.`,
      fromCustomerId: null,
      toCustomerId: null,
    });
  }

  if (locationChanged) {
    changes.push({
      kind: "replace",
      reason: `Moved from ${
        before.location ?? "no location"
      } to ${after.location ?? "no location"}.`,
      fromCustomerId: null,
      toCustomerId: null,
    });
  }

  return changes;
}

/**
 * The movement written when an item is registered.
 *
 * A new item in stock has no history — the register row is the record of it.
 * A new item that goes straight to a customer has one, because somebody
 * handed it over and the register has to say to whom.
 */
export function registrationMovement(
  customerId: string,
  customerName: string,
): EquipmentChange {
  return {
    kind: "issue",
    reason: `Registered in the register and issued to ${customerName}.`,
    fromCustomerId: null,
    toCustomerId: customerId,
  };
}

// ---------------------------------------------------------------------------
// Writing to the register
// ---------------------------------------------------------------------------

/**
 * Who is writing.
 *
 * The staff member is recorded on every movement, because "who moved this
 * box" is a question the register exists to answer.
 */
export interface EquipmentWriter {
  tenantId: string;
  staffUserId: string;
}

/** A write that did not happen, and why. */
export interface EquipmentWriteFailure {
  ok: false;
  error: string;
  /** 409 for a clash, 404 for a row that is gone, 400 for anything else. */
  status: 400 | 404 | 409;
}

/** A write that happened, and what it did. */
export interface EquipmentWriteSuccess {
  ok: true;
  item: {
    id: string;
    name: string;
    category: string;
    status: string;
    location: string | null;
    customerId: string | null;
  };
  /** The state before the write, for the audit row. Null for a new item. */
  before: EquipmentAuditFields | null;
  /** The state after the write, for the audit row. */
  after: EquipmentAuditFields;
  /** The movements that were written. */
  movements: EquipmentChange[];
}

/** The fields of an item worth auditing. */
export interface EquipmentAuditFields {
  name: string;
  category: string;
  status: string;
  location: string | null;
  customerId: string | null;
}

/**
 * Record a new item on the register.
 *
 * THE NAME IS UNIQUE PER TENANT
 *
 * The database says so, and the database is right: a register finds things
 * by name, and two items with the same name make that impossible. But a
 * unique index reports a clash as a code, and the operator who typed the
 * name of the box already on the shelf deserves a sentence.
 *
 * So the clash is checked here, before the write, and the write is caught
 * again afterwards for the case where two operators typed at the same
 * moment.
 */
export async function createEquipment(params: {
  writer: EquipmentWriter;
  draft: EquipmentDraft;
}): Promise<EquipmentWriteSuccess | EquipmentWriteFailure> {
  const { writer, draft } = params;
  const { tenantId } = writer;

  const clash = await withTenant(tenantId, (tx) =>
    tx.equipment.findFirst({
      where: { tenantId, name: draft.name },
      select: { id: true },
    }),
  );

  if (clash) {
    return {
      ok: false,
      status: 409,
      error: nameClash(draft.name),
    };
  }

  const customerName = await customerNameFor(tenantId, draft.customerId);
  if (draft.customerId && !customerName) {
    return {
      ok: false,
      status: 400,
      error: "That customer is not on this platform.",
    };
  }

  try {
    const item = await withTenant(tenantId, async (tx) => {
      const created = await tx.equipment.create({
        data: {
          tenantId,
          name: draft.name,
          category: draft.category,
          vendor: draft.vendor,
          model: draft.model,
          serialNumber: draft.serialNumber,
          ipAddress: draft.ipAddress,
          location: draft.location,
          status: draft.status,
          customerId: draft.customerId,
          notes: draft.notes,
          purchasedAt: draft.purchasedAt,
        },
        select: {
          id: true,
          name: true,
          category: true,
          status: true,
          location: true,
          customerId: true,
        },
      });

      // An item that goes straight to a customer has a history from the
      // first minute, because somebody handed it over.
      if (draft.customerId && customerName) {
        const movement = registrationMovement(draft.customerId, customerName);
        await tx.equipmentMovement.create({
          data: {
            tenantId,
            equipmentId: created.id,
            kind: movement.kind,
            reason: movement.reason,
            fromCustomerId: movement.fromCustomerId,
            toCustomerId: movement.toCustomerId,
            movedById: writer.staffUserId,
          },
        });
      }

      return created;
    });

    return {
      ok: true,
      item,
      before: null,
      after: {
        name: item.name,
        category: item.category,
        status: item.status,
        location: item.location,
        customerId: item.customerId,
      },
      movements: [],
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: false, status: 409, error: nameClash(draft.name) };
    }
    throw error;
  }
}

/**
 * Edit the details of an item.
 *
 * The name is checked for the clash again, because an edit can collide just
 * as a create can: the operator renames a box to the name of the box next
 * to it.
 */
export async function updateEquipment(params: {
  writer: EquipmentWriter;
  equipmentId: string;
  draft: EquipmentDraft;
}): Promise<EquipmentWriteSuccess | EquipmentWriteFailure> {
  const { writer, equipmentId, draft } = params;
  const { tenantId } = writer;

  const current = await withTenant(tenantId, (tx) =>
    tx.equipment.findFirst({
      where: { id: equipmentId, tenantId },
      select: {
        id: true,
        name: true,
        category: true,
        status: true,
        location: true,
        customerId: true,
      },
    }),
  );

  if (!current) {
    return {
      ok: false,
      status: 404,
      error: "That item is not on this register.",
    };
  }

  const clash = await withTenant(tenantId, (tx) =>
    tx.equipment.findFirst({
      where: { tenantId, name: draft.name, NOT: { id: equipmentId } },
      select: { id: true },
    }),
  );

  if (clash) {
    return { ok: false, status: 409, error: nameClash(draft.name) };
  }

  const customerName = await customerNameFor(tenantId, draft.customerId);
  if (draft.customerId && !customerName) {
    return {
      ok: false,
      status: 400,
      error: "That customer is not on this platform.",
    };
  }

  const previousCustomerName = await customerNameFor(tenantId, current.customerId);

  const changes = movementsFor(
    {
      status: current.status,
      customerId: current.customerId,
      location: current.location,
    },
    {
      status: draft.status,
      customerId: draft.customerId,
      location: draft.location,
    },
    { from: previousCustomerName, to: customerName },
  );

  await withTenant(tenantId, async (tx) => {
    await tx.equipment.update({
      where: { id: equipmentId },
      data: {
        name: draft.name,
        category: draft.category,
        vendor: draft.vendor,
        model: draft.model,
        serialNumber: draft.serialNumber,
        ipAddress: draft.ipAddress,
        location: draft.location,
        status: draft.status,
        customerId: draft.customerId,
        notes: draft.notes,
        purchasedAt: draft.purchasedAt,
      },
    });

    for (const change of changes) {
      await writeMovement(tx, tenantId, equipmentId, change, writer.staffUserId);
    }
  });

  return {
    ok: true,
    item: {
      id: current.id,
      name: draft.name,
      category: draft.category,
      status: draft.status,
      location: draft.location,
      customerId: draft.customerId,
    },
    before: {
      name: current.name,
      category: current.category,
      status: current.status,
      location: current.location,
      customerId: current.customerId,
    },
    after: {
      name: draft.name,
      category: draft.category,
      status: draft.status,
      location: draft.location,
      customerId: draft.customerId,
    },
    movements: changes,
  };
}

/**
 * Move an item to another category.
 *
 * A category says what a thing IS. It is not a movement, so nothing is
 * written to the movement log — the audit log already holds it, and the
 * movement log is about what happened to the unit.
 */
export async function setEquipmentCategory(params: {
  writer: EquipmentWriter;
  equipmentId: string;
  category: string;
}): Promise<EquipmentWriteSuccess | EquipmentWriteFailure> {
  const { writer, equipmentId, category } = params;
  const { tenantId } = writer;

  const current = await withTenant(tenantId, (tx) =>
    tx.equipment.findFirst({
      where: { id: equipmentId, tenantId },
      select: {
        id: true,
        name: true,
        category: true,
        status: true,
        location: true,
        customerId: true,
      },
    }),
  );

  if (!current) {
    return {
      ok: false,
      status: 404,
      error: "That item is not on this register.",
    };
  }

  // Nothing to write when it is already that category. A write that changes
  // nothing still stamps the row's updated_at, and a change that was not
  // made must not leave a trace in the audit log.
  if (current.category === category) {
    return {
      ok: true,
      item: current,
      before: {
        name: current.name,
        category: current.category,
        status: current.status,
        location: current.location,
        customerId: current.customerId,
      },
      after: {
        name: current.name,
        category: current.category,
        status: current.status,
        location: current.location,
        customerId: current.customerId,
      },
      movements: [],
    };
  }

  await withTenant(tenantId, (tx) =>
    tx.equipment.update({
      where: { id: equipmentId },
      data: { category },
    }),
  );

  return {
    ok: true,
    item: { ...current, category },
    before: {
      name: current.name,
      category: current.category,
      status: current.status,
      location: current.location,
      customerId: current.customerId,
    },
    after: {
      name: current.name,
      category,
      status: current.status,
      location: current.location,
      customerId: current.customerId,
    },
    movements: [],
  };
}

/**
 * Change the state of an item.
 *
 * The state says whether the thing is working, and the movement log says
 * when it stopped.
 */
export async function setEquipmentStatus(params: {
  writer: EquipmentWriter;
  equipmentId: string;
  status: string;
}): Promise<EquipmentWriteSuccess | EquipmentWriteFailure> {
  const { writer, equipmentId, status } = params;
  const { tenantId } = writer;

  const current = await withTenant(tenantId, (tx) =>
    tx.equipment.findFirst({
      where: { id: equipmentId, tenantId },
      select: {
        id: true,
        name: true,
        category: true,
        status: true,
        location: true,
        customerId: true,
      },
    }),
  );

  if (!current) {
    return {
      ok: false,
      status: 404,
      error: "That item is not on this register.",
    };
  }

  if (current.status === status) {
    return {
      ok: true,
      item: current,
      before: {
        name: current.name,
        category: current.category,
        status: current.status,
        location: current.location,
        customerId: current.customerId,
      },
      after: {
        name: current.name,
        category: current.category,
        status: current.status,
        location: current.location,
        customerId: current.customerId,
      },
      movements: [],
    };
  }

  const changes = movementsFor(
    {
      status: current.status,
      customerId: current.customerId,
      location: current.location,
    },
    { status, customerId: current.customerId, location: current.location },
    { from: null, to: null },
  );

  await withTenant(tenantId, async (tx) => {
    await tx.equipment.update({
      where: { id: equipmentId },
      data: { status },
    });

    for (const change of changes) {
      await writeMovement(tx, tenantId, equipmentId, change, writer.staffUserId);
    }
  });

  return {
    ok: true,
    item: { ...current, status },
    before: {
      name: current.name,
      category: current.category,
      status: current.status,
      location: current.location,
      customerId: current.customerId,
    },
    after: {
      name: current.name,
      category: current.category,
      status,
      location: current.location,
      customerId: current.customerId,
    },
    movements: changes,
  };
}

/**
 * Take an item out of the estate, keeping the record.
 *
 * A unit that has been thrown away is still a fact about the estate, so it
 * is retired rather than deleted.
 */
export async function retireEquipment(params: {
  writer: EquipmentWriter;
  equipmentId: string;
}): Promise<EquipmentWriteSuccess | EquipmentWriteFailure> {
  const { writer, equipmentId } = params;
  const { tenantId } = writer;

  const current = await withTenant(tenantId, (tx) =>
    tx.equipment.findFirst({
      where: { id: equipmentId, tenantId },
      select: {
        id: true,
        name: true,
        category: true,
        status: true,
        location: true,
        customerId: true,
      },
    }),
  );

  if (!current) {
    return {
      ok: false,
      status: 404,
      error: "That item is not on this register.",
    };
  }

  if (current.status === "retired") {
    return {
      ok: true,
      item: current,
      before: {
        name: current.name,
        category: current.category,
        status: current.status,
        location: current.location,
        customerId: current.customerId,
      },
      after: {
        name: current.name,
        category: current.category,
        status: current.status,
        location: current.location,
        customerId: current.customerId,
      },
      movements: [],
    };
  }

  const changes = movementsFor(
    {
      status: current.status,
      customerId: current.customerId,
      location: current.location,
    },
    {
      status: "retired",
      customerId: current.customerId,
      location: current.location,
    },
    { from: null, to: null },
  );

  await withTenant(tenantId, async (tx) => {
    await tx.equipment.update({
      where: { id: equipmentId },
      data: { status: "retired" },
    });

    for (const change of changes) {
      await writeMovement(tx, tenantId, equipmentId, change, writer.staffUserId);
    }
  });

  return {
    ok: true,
    item: { ...current, status: "retired" },
    before: {
      name: current.name,
      category: current.category,
      status: current.status,
      location: current.location,
      customerId: current.customerId,
    },
    after: {
      name: current.name,
      category: current.category,
      status: "retired",
      location: current.location,
      customerId: current.customerId,
    },
    movements: changes,
  };
}

/**
 * Remove an item from the register altogether.
 *
 * AND THE HISTORY
 *
 * A movement is written when the item is removed — the foreign key cascades
 * — so a delete destroys the history of the unit with it. That is the one
 * thing on this screen that cannot be undone, and it is why the check is
 * here rather than in the interface: the interface can be worked around by
 * somebody in a hurry, and the database cannot.
 *
 * So an item that has ever moved is refused, with the count and the way
 * out — retire it, which keeps the record and the history. An item that
 * has never moved has nothing to destroy, and goes.
 */
export async function deleteEquipment(params: {
  writer: EquipmentWriter;
  equipmentId: string;
}): Promise<
  | { ok: true; deleted: { id: string; name: string; category: string; status: string } }
  | EquipmentWriteFailure
  | { ok: false; status: 409; error: string; movements: number }
> {
  const { writer, equipmentId } = params;
  const { tenantId } = writer;

  const current = await withTenant(tenantId, (tx) =>
    tx.equipment.findFirst({
      where: { id: equipmentId, tenantId },
      select: { id: true, name: true, category: true, status: true },
    }),
  );

  if (!current) {
    return {
      ok: false,
      status: 404,
      error: "That item is not on this register.",
    };
  }

  const movements = await withTenant(tenantId, (tx) =>
    tx.equipmentMovement.count({ where: { tenantId, equipmentId } }),
  );

  if (movements > 0) {
    return {
      ok: false,
      status: 409,
      movements,
      error:
        `${current.name} has ${movements} ${
          movements === 1 ? "movement" : "movements"
        } in its history, so it cannot be deleted — deleting it would ` +
        "destroy the record of what happened to it. Retire it instead.",
    };
  }

  await withTenant(tenantId, (tx) =>
    tx.equipment.delete({ where: { id: equipmentId } }),
  );

  return {
    ok: true,
    deleted: {
      id: current.id,
      name: current.name,
      category: current.category,
      status: current.status,
    },
  };
}

// ---------------------------------------------------------------------------
// The helpers the writers share
// ---------------------------------------------------------------------------

/**
 * The sentence for a name that is already taken.
 *
 * The same words in every place a name can clash, so the operator learns
 * one sentence.
 */
export function nameClash(name: string): string {
  return (
    `There is already an item called "${name}" on this register. ` +
    "Give this one a different name — the register finds things by name."
  );
}

/**
 * The name of a customer, or null when there is no such customer here.
 */
async function customerNameFor(
  tenantId: string,
  customerId: string | null,
): Promise<string | null> {
  if (!customerId) return null;

  return withTenant(tenantId, async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { id: customerId, tenantId },
      select: { fullName: true },
    });
    return customer?.fullName ?? null;
  });
}

/**
 * Write one movement.
 */
async function writeMovement(
  tx: TenantClient,
  tenantId: string,
  equipmentId: string,
  change: EquipmentChange,
  movedById: string,
): Promise<void> {
  await tx.equipmentMovement.create({
    data: {
      tenantId,
      equipmentId,
      kind: change.kind,
      reason: change.reason,
      fromCustomerId: change.fromCustomerId,
      toCustomerId: change.toCustomerId,
      movedById,
    },
  });
}

/**
 * Is this the unique index saying no?
 *
 * Prisma's own code, checked by hand, because the message the operator
 * sees has to be in their language and not in the driver's.
 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "P2002"
  );
}
