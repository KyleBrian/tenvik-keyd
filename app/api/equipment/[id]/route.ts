import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import {
  isEquipmentStatus,
  validateEquipmentDraft,
} from "@/lib/equipment-catalogue";
import {
  deleteEquipment,
  retireEquipment,
  setEquipmentCategory,
  setEquipmentStatus,
  updateEquipment,
  type EquipmentWriter,
} from "@/lib/equipment-register";

export const dynamic = "force-dynamic";

/**
 * The actions on one item of the equipment register.
 *
 * Every one of them is a POST that names the item and the thing to do, and
 * every one of them reports what actually happened — including the parts
 * that did not work.
 *
 *   edit      the details: the name, the vendor, the serial number, where it
 *             is and who holds it.
 *   category  move it to another category.
 *   status    change its state.
 *   retire    take it out of the estate, keeping the record.
 *   delete    remove it altogether.
 *
 * WHY RETIRING AND DELETING ARE DIFFERENT THINGS
 *
 * A register is a record of what the ISP owns and what it used to own. A
 * unit that has been thrown away is still a fact about the estate — it was
 * bought, it was installed, it was replaced — and retiring it keeps that
 * fact while taking it out of the working list.
 *
 * So retiring sets the state, and deleting removes the row. Deleting is the
 * one that destroys history, which is why it is the one that is checked
 * against the movement log and refused when there is anything in it.
 *
 * EVERY CHANGE THAT MATTERS LEAVES A MOVEMENT
 *
 * A change of state, of holder or of location writes an EquipmentMovement
 * row in the same transaction as the write it describes. A change of
 * category does not: it says what a thing IS, not what happened to it, and
 * the audit log already holds it.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await params;
  const form = await request.formData();
  const action = String(form.get("action") ?? "").trim();

  const writer: EquipmentWriter = {
    tenantId: auth.session.tenantId,
    staffUserId: auth.session.staffUserId,
  };

  switch (action) {
    case "edit": {
      const checked = validateEquipmentDraft({
        name: String(form.get("name") ?? ""),
        category: String(form.get("category") ?? ""),
        vendor: String(form.get("vendor") ?? ""),
        model: String(form.get("model") ?? ""),
        serialNumber: String(form.get("serialNumber") ?? ""),
        ipAddress: String(form.get("ipAddress") ?? ""),
        location: String(form.get("location") ?? ""),
        status: String(form.get("status") ?? ""),
        customerId: String(form.get("customerId") ?? ""),
        notes: String(form.get("notes") ?? ""),
        purchasedAt: String(form.get("purchasedAt") ?? ""),
      });

      if (!checked.ok) {
        return json({ error: checked.error }, { status: 400 });
      }

      const result = await updateEquipment({
        writer,
        equipmentId: id,
        draft: checked.draft,
      });

      if (!result.ok) {
        return json({ error: result.error }, { status: result.status });
      }

      await audit(
        auditContext(auth.session, request),
        auditActionFor(result.before, result.after),
        "equipment",
        id,
        { before: result.before, after: result.after },
      );

      return json({
        ok: true,
        action,
        detail: describeChanges(result.movements, "The details were saved."),
      });
    }

    case "category": {
      const category = String(form.get("category") ?? "").trim();

      if (category.length === 0) {
        return json(
          { error: "Say what this is before you move it." },
          { status: 400 },
        );
      }
      if (category.length > 40) {
        return json(
          { error: "That category is too long. Use 40 characters or fewer." },
          { status: 400 },
        );
      }

      const result = await setEquipmentCategory({
        writer,
        equipmentId: id,
        category,
      });

      if (!result.ok) {
        return json({ error: result.error }, { status: result.status });
      }

      if (result.before?.category === category) {
        return json({
          ok: true,
          action,
          detail: `It is already a ${category}.`,
        });
      }

      await audit(
        auditContext(auth.session, request),
        "equipment.updated",
        "equipment",
        id,
        { before: result.before, after: result.after },
      );

      return json({
        ok: true,
        action,
        detail: `Moved from ${result.before?.category} to ${category}.`,
      });
    }

    case "status": {
      const status = String(form.get("status") ?? "").trim();

      if (!isEquipmentStatus(status)) {
        return json(
          { error: "Choose the state of this item before you change it." },
          { status: 400 },
        );
      }

      const result = await setEquipmentStatus({
        writer,
        equipmentId: id,
        status,
      });

      if (!result.ok) {
        return json({ error: result.error }, { status: result.status });
      }

      if (result.before?.status === status) {
        return json({
          ok: true,
          action,
          detail: `It is already ${status.replace(/_/g, " ")}.`,
        });
      }

      await audit(
        auditContext(auth.session, request),
        "equipment.updated",
        "equipment",
        id,
        { before: result.before, after: result.after },
      );

      return json({
        ok: true,
        action,
        detail: describeChanges(result.movements, "The state was saved."),
      });
    }

    case "retire": {
      const result = await retireEquipment({ writer, equipmentId: id });

      if (!result.ok) {
        return json({ error: result.error }, { status: result.status });
      }

      if (result.before?.status === "retired") {
        return json({
          ok: true,
          action,
          detail: "It is already retired.",
        });
      }

      await audit(
        auditContext(auth.session, request),
        "equipment.retired",
        "equipment",
        id,
        { before: result.before, after: result.after },
      );

      return json({
        ok: true,
        action,
        detail: "Retired. The record and its history stay on the register.",
      });
    }

    case "delete": {
      const result = await deleteEquipment({ writer, equipmentId: id });

      if (!result.ok) {
        return json(
          {
            error: result.error,
            ...("movements" in result ? { movements: result.movements } : {}),
            canRetire: "movements" in result,
          },
          { status: result.status },
        );
      }

      await audit(
        auditContext(auth.session, request),
        "equipment.deleted",
        "equipment",
        id,
        {
          before: {
            name: result.deleted.name,
            category: result.deleted.category,
            status: result.deleted.status,
          },
        },
      );

      return json({
        ok: true,
        action,
        detail: `${result.deleted.name} was removed from the register.`,
      });
    }

    default:
      return json(
        { error: "That is not something this does." },
        { status: 400 },
      );
  }
}

/**
 * What happened, in one sentence the operator can read.
 *
 * The movements carry the sentences, because a movement IS the record of
 * what happened. An edit that only changed a serial number has no movement
 * — nothing moved — so it says so in words instead.
 */
function describeChanges(
  changes: Array<{ reason: string }>,
  fallback: string,
): string {
  if (changes.length === 0) return fallback;
  return changes.map((change) => change.reason).join(" ");
}

/**
 * The name of the audit action for an edit.
 *
 * The vocabulary in the audit log already has words for handing a box to a
 * customer and for getting one back, and an edit that does either of those
 * is that event — not a generic "updated". So the action names what
 * happened, and only falls back to "updated" for everything else.
 */
function auditActionFor(
  before: { customerId: string | null } | null,
  after: { customerId: string | null } | null,
): string {
  if (!before || !after) return "equipment.updated";
  if (before.customerId === after.customerId) return "equipment.updated";
  return after.customerId ? "equipment.assigned" : "equipment.returned";
}
