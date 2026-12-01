import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { validateEquipmentDraft } from "@/lib/equipment-catalogue";
import { createEquipment } from "@/lib/equipment-register";

export const dynamic = "force-dynamic";

/**
 * Record an item on the equipment register.
 *
 * The register was a table you could look at. There was no way to record a
 * router, so the thing the operator was actually asked about — "do we have
 * another one of these?" — could only be answered by walking to the
 * storeroom and counting boxes.
 *
 * EVERY FAILURE IS A SENTENCE
 *
 * The name is unique per tenant, and a duplicate is the mistake an operator
 * is most likely to make: the box is in front of them and they have typed
 * the name that is already on the shelf. So the refusal says which name is
 * taken and what to do about it, rather than being a 500 from a unique
 * index.
 */
export async function POST(request: Request) {
  const auth = await apiPermission("manageNetwork");
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const form = await request.formData();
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

  const result = await createEquipment({
    writer: {
      tenantId: auth.session.tenantId,
      staffUserId: auth.session.staffUserId,
    },
    draft: checked.draft,
  });

  if (!result.ok) {
    return json({ error: result.error }, { status: result.status });
  }

  await audit(
    auditContext(auth.session, request),
    "equipment.created",
    "equipment",
    result.item.id,
    { after: result.after },
  );

  return json(
    { ok: true, id: result.item.id, name: result.item.name },
    { status: 201 },
  );
}
