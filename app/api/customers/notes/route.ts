/**
 * Add a note against a customer.
 *
 * WHY THE NOTE IS AN AUDIT ROW
 *
 * There is no notes table in the schema, and a note about a customer has to
 * be append-only, attributed and timestamped — the same three properties
 * the audit log already guarantees. So a note is written as an audit row with
 * the action "customer.note_added" and the note in the payload.
 *
 * The write is therefore atomic with its own audit trail: there is no way to
 * add a note that was not recorded, and no way to record one that was not
 * added. The customer timeline reads these rows back as notes.
 *
 * WHY THE NOTE CANNOT BE EDITED OR DELETED
 *
 * That falls out of the same decision. A note about a customer is a fact
 * about a conversation; the moment somebody can edit it, it stops being one.
 * The audit log's policies forbid UPDATE and DELETE outright, so the note
 * inherits that guarantee for free rather than by a rule somebody has to
 * remember to enforce.
 */

import { z } from "zod";
import { apiPermission } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { json } from "@/lib/http";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { NOTE_ACTION } from "@/lib/crm-timeline";

export const dynamic = "force-dynamic";

const NoteBody = z.object({
  customerId: z.string().uuid(),
  note: z.string().trim().min(1, "A note cannot be empty.").max(4000),
});

export async function POST(request: Request) {
  const limited = await limit(request, BUDGETS.general);
  if (limited) return limited;

  const auth = await apiPermission("manageSubscribers");
  if (!auth.ok) return json({ error: auth.error }, { status: auth.status });

  const parsed = NoteBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return json(
      { error: `${issue.path.join(".")}: ${issue.message}` },
      { status: 400 },
    );
  }

  const { customerId, note } = parsed.data;
  const tenantId = auth.session.tenantId;

  // The customer has to be this operator's customer. The check is explicit
  // rather than left to the row-level security, because the answer the
  // operator gets matters: "no such customer" is a different message from
  // "that note was not saved", and only one of them is true.
  const customer = await withTenant(tenantId, (tx) =>
    tx.customer.findFirst({
      where: { id: customerId, tenantId },
      select: { id: true, fullName: true, accountNumber: true },
    }),
  );

  if (!customer) {
    return json({ error: "No such customer." }, { status: 404 });
  }

  await audit(
    auditContext(auth.session, request),
    NOTE_ACTION,
    "customer",
    customer.id,
    { after: { note } },
  );

  return json(
    {
      ok: true,
      customerId: customer.id,
      customer: customer.fullName,
      detail: `The note was recorded against ${customer.fullName}.`,
    },
    { status: 201 },
  );
}
