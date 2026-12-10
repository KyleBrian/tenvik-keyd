/**
 * The vocabulary of the equipment register.
 *
 * WHY A CLOSED LIST AND NOT FREE TEXT
 *
 * A register is a register because everything in it sits in the same column.
 * "Router", "CPE", "ONT" and "fibre box" are four words for the same shelf in
 * an ISP's storeroom, and a register that accepts all four cannot answer the
 * only question anybody opens a register to ask: how many of these have we
 * got?
 *
 * So the category is a closed set of six, and each one is defined by what the
 * platform can actually do with it. A router is something the platform
 * provisions. An OLT is what subscribers are served from. A switch moves
 * traffic between the routers, the OLT and the servers. A CPE sits at a
 * customer's premises. An antenna is the end of a radio link. A UPS is what
 * keeps a site up when the power is not.
 *
 * And each one carries a sentence, because "olt" on its own is an acronym
 * that only the people who bought the OLT understand, and the operator
 * filling this form in is usually a technician with a box in their hands.
 *
 * THE SAME LIST IS USED EVERYWHERE
 *
 * The picker, the filter, the summary, the validation and the movement log
 * all read from here. There is no second list, so the register cannot offer
 * a category in one place and refuse it in another.
 *
 * A category that is in the DATABASE but not in this list is still shown —
 * it is somebody's real equipment — but it cannot be picked for a new item,
 * because the platform does not know what to do with it.
 *
 * This file is deliberately free of server imports: it is imported by the
 * browser components as well as the server ones, and a catalogue that
 * dragged the Prisma client into the browser would not compile.
 */

/** The longest a name may be. Long enough for a technician's label, short enough to print. */
export const EQUIPMENT_NAME_MAX = 80;

/**
 * The categories, and what each one is.
 *
 * The order is the order an operator thinks in them: the things that carry
 * traffic, then the things that carry power to them.
 */
export const EQUIPMENT_CATEGORIES = [
  {
    value: "router",
    label: "Router",
    description:
      "An edge router: it terminates the subscriber sessions and holds the PPPoE secrets.",
  },
  {
    value: "olt",
    label: "OLT",
    description:
      "An optical line terminal — the fibre head-end at a site, where subscribers are served from.",
  },
  {
    value: "switch",
    label: "Switch",
    description:
      "A managed switch that carries traffic between the routers, the OLT and the servers.",
  },
  {
    value: "cpe",
    label: "CPE",
    description:
      "Customer-premises equipment: the box at the customer's premises that dials in.",
  },
  {
    value: "antenna",
    label: "Antenna",
    description:
      "A radio antenna or dish — one end of a wireless link between two sites.",
  },
  {
    value: "ups",
    label: "UPS",
    description:
      "An uninterruptible power supply, which keeps a site up when the power does not.",
  },
] as const;

/**
 * The states an item can be in.
 *
 * A register with only "there" and "not there" cannot answer the question a
 * technician actually asks, which is "is this one working".
 */
export const EQUIPMENT_STATUSES = [
  {
    value: "in_service",
    label: "In service",
    description:
      "Carrying traffic, or in use at a customer's premises.",
  },
  {
    value: "in_stock",
    label: "In stock",
    description: "On the shelf, ready to be issued.",
  },
  {
    value: "faulty",
    label: "Faulty",
    description: "Out of service, and waiting to be looked at.",
  },
  {
    value: "retired",
    label: "Retired",
    description:
      "Out of the estate for good. Kept on the register for the record.",
  },
] as const;

export type EquipmentCategory = (typeof EQUIPMENT_CATEGORIES)[number]["value"];
export type EquipmentStatus = (typeof EQUIPMENT_STATUSES)[number]["value"];

/**
 * The movement kinds, and how the console names them.
 *
 * The model's own vocabulary is four kinds wide — issue, return, replace,
 * swap — and it is not widened here, because the database column carries a
 * CHECK constraint that allows exactly those four values.
 *
 * So a unit that changes state WITHOUT changing hands is recorded as
 * `replace`, and the precise sentence goes in the movement's reason. The
 * console shows the reason as the headline and the kind as the small badge,
 * which is why the badge reading "Changed" next to "Status changed from
 * in stock to faulty." reads the way it should.
 */
export const EQUIPMENT_MOVEMENT_KINDS = [
  { value: "issue", label: "Issued" },
  { value: "return", label: "Returned" },
  { value: "swap", label: "Swapped" },
  { value: "replace", label: "Changed" },
] as const;

export type EquipmentMovementKind =
  (typeof EQUIPMENT_MOVEMENT_KINDS)[number]["value"];

const CATEGORY_VALUES = EQUIPMENT_CATEGORIES.map((c) => c.value) as string[];
const STATUS_VALUES = EQUIPMENT_STATUSES.map((s) => s.value) as string[];

/** Is this a category the platform knows? */
export function isEquipmentCategory(value: string): value is EquipmentCategory {
  return CATEGORY_VALUES.includes(value);
}

/** Is this a status the platform knows? */
export function isEquipmentStatus(value: string): value is EquipmentStatus {
  return STATUS_VALUES.includes(value);
}

/**
 * The name of a category, for a category the platform may not know.
 *
 * A category that has been written to the database by hand, or by a version
 * of the platform that knew something this one does not, still has to be
 * printable — so an unknown category is shown as itself rather than as a
 * blank.
 */
export function equipmentCategoryLabel(value: string): string {
  const found = EQUIPMENT_CATEGORIES.find((c) => c.value === value);
  if (found) return found.label;
  return value.replace(/_/g, " ");
}

/** The sentence that explains a category. Empty for one the platform does not know. */
export function equipmentCategoryDescription(value: string): string {
  return (
    EQUIPMENT_CATEGORIES.find((c) => c.value === value)?.description ?? ""
  );
}

/** The name of a status. */
export function equipmentStatusLabel(value: string): string {
  const found = EQUIPMENT_STATUSES.find((s) => s.value === value);
  if (found) return found.label;
  return value.replace(/_/g, " ");
}

/** The sentence that explains a status. */
export function equipmentStatusDescription(value: string): string {
  return EQUIPMENT_STATUSES.find((s) => s.value === value)?.description ?? "";
}

/** The console's name for a movement kind. */
export function equipmentMovementLabel(value: string): string {
  return (
    EQUIPMENT_MOVEMENT_KINDS.find((k) => k.value === value)?.label ??
    value.replace(/_/g, " ")
  );
}

// ---------------------------------------------------------------------------
// The draft: what an operator is about to write
// ---------------------------------------------------------------------------

/**
 * An item, as the operator is about to write it.
 *
 * Every optional field is `string | null` and never an empty string: the
 * database stores NULL for "we do not know", and a blank string would be a
 * second way of saying the same thing — and the second way is the one that
 * ends up in a search that matches nothing.
 */
export interface EquipmentDraft {
  name: string;
  // The operator's own word for what the thing is. Not a closed list:
  // an ISP's storeroom has things the platform never thought of, and the
  // register is theirs to name.
  category: string;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  ipAddress: string | null;
  location: string | null;
  status: EquipmentStatus;
  customerId: string | null;
  notes: string | null;
  purchasedAt: Date | null;
}

export type EquipmentDraftResult =
  | { ok: true; draft: EquipmentDraft }
  | { ok: false; error: string };

/**
 * Tidy a name.
 *
 * The spacing is collapsed and the ends are trimmed, so "  MikroTik   hEX "
 * and "MikroTik hEX" are the same name — and the database's unique index
 * would treat them as two, which is the sort of mistake a technician makes
 * on a Friday afternoon and finds out about on Monday.
 */
export function normaliseEquipmentName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** Empty means "not given". A blank string is stored as NULL. */
function optional(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * A date, if it is one.
 *
 * The field is a date and not a timestamp: "when did we buy it" is a date,
 * and a time of day on a purchase is noise.
 */
function optionalDate(raw: string | null | undefined): Date | null {
  const trimmed = optional(raw);
  if (!trimmed) return null;

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

/**
 * Does this look like an IP address?
 *
 * IPv4 strictly, and IPv6 loosely — enough to catch a technician typing a
 * serial number into the address box, and not so much that a legitimate
 * address is refused.
 */
export function looksLikeIpAddress(value: string): boolean {
  const ipv4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
  if (ipv4.test(value)) return true;

  if (!/^[0-9a-fA-F:]+$/.test(value)) return false;
  const groups = value.split(":");
  if (groups.length < 3) return false;
  return groups.every((group) => group === "" || /^[0-9a-fA-F]{1,4}$/.test(group));
}

/**
 * Check what the operator is about to write.
 *
 * The failure is a sentence, not a code. "Invalid input" is not a message;
 * "That name is too long" is. The operator is the one who has to fix it,
 * and they are standing in a storeroom with the box open.
 *
 * THE ORDER MATTERS
 *
 * The name is checked first, because it is the only field the database will
 * refuse over and the one the operator will have to change.
 */
export function validateEquipmentDraft(
  raw: Record<string, string | null | undefined>,
): EquipmentDraftResult {
  const name = normaliseEquipmentName(raw.name ?? "");

  if (name.length === 0) {
    return {
      ok: false,
      error:
        "Give this item a name. It is how the register finds it, and it " +
        "has to be unique on this account.",
    };
  }

  if (name.length > EQUIPMENT_NAME_MAX) {
    return {
      ok: false,
      error: `That name is too long. Use ${EQUIPMENT_NAME_MAX} characters or fewer.`,
    };
  }

  // A control character in a name breaks every table that prints it, and
  // the platform cannot tell the difference between a newline and an
  // attempt to smuggle one into a report.
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return {
      ok: false,
      error: "That name contains a control character. Use plain text.",
    };
  }

  const category = (raw.category ?? "").trim();
  if (category.length === 0) {
    return {
      ok: false,
      error:
        "Say what this is — a router, an OLT, an antenna, anything that " +
        "makes sense to you. The register is yours to name.",
    };
  }
  if (category.length > 40) {
    return {
      ok: false,
      error: "That category is too long. Use 40 characters or fewer.",
    };
  }

  const status = (raw.status ?? "").trim();
  if (!isEquipmentStatus(status)) {
    return {
      ok: false,
      error:
        "Choose the state of this item: " +
        EQUIPMENT_STATUSES.map((s) => s.label).join(", ") +
        ".",
    };
  }

  const ipAddress = optional(raw.ipAddress);
  if (ipAddress && !looksLikeIpAddress(ipAddress)) {
    return {
      ok: false,
      error: `"${ipAddress}" is not an IP address.`,
    };
  }

  return {
    ok: true,
    draft: {
      name,
      category,
      vendor: optional(raw.vendor),
      model: optional(raw.model),
      serialNumber: optional(raw.serialNumber),
      ipAddress,
      location: optional(raw.location),
      status,
      customerId: optional(raw.customerId),
      notes: optional(raw.notes),
      purchasedAt: optionalDate(raw.purchasedAt),
    },
  };
}
