import { json } from "@/lib/http";
import { apiPermission } from "@/lib/auth";
import { loadEquipmentMovements } from "@/lib/equipment-register";

export const dynamic = "force-dynamic";

/**
 * The movement history of one item.
 *
 * The register writes a movement whenever an item changes state, changes
 * hands or changes place, and this is where that history is read back. It
 * is a GET, because reading a history is not a thing anybody does twice.
 *
 * The permission is the reading one — the same permission that guards the
 * page itself. The network roles are the roles that run the equipment, and
 * a technician who can see the register can see why a box came back.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await apiPermission("viewNetwork");
  if (!auth.ok) {
    return json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await params;
  const movements = await loadEquipmentMovements(auth.session.tenantId, id);

  return json({ movements });
}
