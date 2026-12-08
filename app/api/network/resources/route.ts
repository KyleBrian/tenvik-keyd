import {
  isTicketPriority,
  isTicketStatus,
  ticketResolutionTimestamp,
} from "@/lib/support/ticket-validation";
/**
 * IP pools, equipment and tickets.
 *
 * WHY THIS ENDPOINT IS THREE THINGS
 *
 * Because they are three screens in the console that could not change
 * anything. `IpPool`, `Equipment` and `Ticket` were complete models with
 * a read-only screen each — a pool you could look at but not edit, an
 * equipment register you could look at but not update, and a ticket queue
 * with a full status machine that nothing could create.
 *
 * Three screens that cannot change anything are worse than no screens,
 * because they tell the operator the job is done when it is not.
 *
 * THE OVERLAP CHECK
 *
 * A pool that overlaps another one can hand the same address to two
 * customers. The router does not care — it serves whichever pool answers
 * first — so the check has to happen here, where the mistake is still
 * visible and still cheap.
 *
 * The check is a WARNING, not a refusal, for one reason: a network in the
 * middle of a migration may legitimately have overlapping pools for a
 * week. So the operator is told, loudly, and the pool is still created —
 * because a platform that refuses to record reality is a platform that
 * makes the operator's records wrong.
 */

import { json } from "@/lib/http";
import { apiPermission, apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { limit, BUDGETS } from "@/lib/rate-limit";
import {
  allocationsFor,
  allocateAddress,
  checkOverlap,
  poolsWithState,
  releaseAddress,
} from "@/lib/ipam";
import { audit, auditContext } from "@/lib/audit";
import { cidrToRange, poolCapacity } from "@/lib/network/dhcp";

export const dynamic = "force-dynamic";

/**
 * Read the pools, the allocations, the equipment or the tickets.
 *
 * `?resource=pools|allocations|equipment|tickets`.
 */
export async function GET(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const url = new URL(request.url);
  const resource = url.searchParams.get("resource") ?? "pools";

  if (resource === "pools") {
    const pools = await poolsWithState(session.tenantId);
    return json({ pools });
  }

  if (resource === "allocations") {
    const poolId = url.searchParams.get("poolId");
    if (!poolId) {
      return json(
        { error: "invalid_request", message: "A poolId is required" },
        { status: 400 },
      );
    }
    return json({
      allocations: await allocationsFor(
        session.tenantId,
        poolId,
        url.searchParams.get("includeReleased") === "1",
      ),
    });
  }

  if (resource === "equipment") {
    const equipment = await withTenant(session.tenantId, (tx) =>
      tx.equipment.findMany({
        where: { tenantId: session.tenantId },
        include: {
          customer: { select: { fullName: true, accountNumber: true } },
        },
        orderBy: { name: "asc" },
      }),
    );

    return json({
      equipment: equipment.map((item) => ({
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
      })),
    });
  }

  if (resource === "tickets") {
    const permitted = await apiPermission("manageTickets");
    if (!permitted.ok) {
      return json({ error: permitted.error }, { status: permitted.status });
    }

    const tickets = await withTenant(session.tenantId, (tx) =>
      tx.ticket.findMany({
        where: { tenantId: session.tenantId },
        include: {
          customer: { select: { fullName: true, accountNumber: true } },
        },
        orderBy: [{ status: "asc" }, { createdAt: "desc" }],
        take: 200,
      }),
    );

    return json({
      tickets: tickets.map((ticket) => ({
        id: ticket.id,
        reference: ticket.reference,
        subject: ticket.subject,
        description: ticket.description,
        status: ticket.status,
        priority: ticket.priority,
        category: ticket.category,
        customerId: ticket.customerId,
        customerName: ticket.customer?.fullName ?? null,
        createdAt: ticket.createdAt,
        resolvedAt: ticket.resolvedAt,
      })),
    });
  }

  return json(
    {
      error: "unknown_resource",
      message: `"${resource}" is not a resource this endpoint knows`,
      resources: ["pools", "allocations", "equipment", "tickets"],
    },
    { status: 400 },
  );
}

/**
 * Create or change something.
 *
 * `?resource=pools` creates a pool, `?resource=allocations` allocates an
 * address, `?resource=equipment` assigns or returns a CPE, and
 * `?resource=tickets` creates or changes a ticket.
 */
export async function POST(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const url = new URL(request.url);
  const resource = url.searchParams.get("resource") ?? "";

  // The body is read as a form OR as JSON.
  //
  // The console's forms are plain HTML form posts, so they work without
  // JavaScript — which matters on a phone with one bar of signal in a
  // server room. But an API caller would naturally send JSON, and
  // refusing it would make the endpoint harder to use from a script.
  //
  // So both are accepted, and the body is normalised into a plain object
  // either way.
  const body = await readBody(request);

  if (!body) {
    return json(
      { error: "invalid_body", message: "The body must be JSON or a form" },
      { status: 400 },
    );
  }

  // ---------------------------------------------------------------------------
  // An IP pool
  // ---------------------------------------------------------------------------
  if (resource === "pools") {
    const permitted = await apiPermission("manageNetwork");
    if (!permitted.ok) {
      return json({ error: permitted.error }, { status: permitted.status });
    }

    const name = String(body.name ?? "").trim();
    const cidr = String(body.cidr ?? "").trim();

    if (!name || !cidr) {
      return fail(
        request,
        { error: "invalid_request" },
        "A pool needs a name and a CIDR",
      );
    }

    let range: string;
    try {
      range = cidrToRange(cidr);
    } catch (error) {
      return fail(
        request,
        { error: "invalid_cidr" },
        error instanceof Error ? error.message : "That CIDR is not valid",
      );
    }

    // The overlap check. A warning, not a refusal — see the note at the
    // top of this file.
    const overlap = await checkOverlap(session.tenantId, cidr);

    const pool = await withTenant(session.tenantId, async (tx) => {
      const existing = await tx.ipPool.findFirst({
        where: { tenantId: session.tenantId, name },
        select: { id: true },
      });

      if (existing) {
        return tx.ipPool.update({
          where: { id: existing.id },
          data: {
            cidr,
            gateway: body.gateway ? String(body.gateway) : null,
            dns: body.dns ? String(body.dns) : null,
            purpose: body.purpose ? String(body.purpose) : "pppoe",
            isActive: body.isActive !== false,
          },
          select: { id: true, name: true, cidr: true },
        });
      }

      return tx.ipPool.create({
        data: {
          tenantId: session.tenantId,
          name,
          cidr,
          gateway: body.gateway ? String(body.gateway) : null,
          dns: body.dns ? String(body.dns) : null,
          purpose: body.purpose ? String(body.purpose) : "pppoe",
          isActive: body.isActive !== false,
          nextOffset: 0,
        },
        select: { id: true, name: true, cidr: true },
      });
    });

    await audit(
      auditContext(session, request),
      "ip_pool.created",
      "ip_pool",
      pool.id,
      { after: { name: pool.name, cidr: pool.cidr } },
    );

    // A form post goes back to the console; an API caller gets the
    // details. The warning travels with either, so it is shown rather
    // than merely logged.
    const warnings = overlap.ok
      ? []
      : [
          {
            kind: "overlapping_pool",
            message:
              "This pool overlaps another one. An address could be " +
              "handed out twice.",
            conflicts: overlap.conflicts,
          },
        ];

    if (isFormPost(request)) {
      return backTo(request, {
        added: "1",
        ...(warnings.length > 0 ? { error: warnings[0]!.message } : {}),
      });
    }

    return json({
      pool,
      capacity: poolCapacity(cidr),
      range,
      warnings,
    });
  }

  // ---------------------------------------------------------------------------
  // An address allocation
  // ---------------------------------------------------------------------------
  if (resource === "allocations") {
    const permitted = await apiPermission("manageNetwork");
    if (!permitted.ok) {
      return json({ error: permitted.error }, { status: permitted.status });
    }

    const poolId = String(body.poolId ?? "");
    if (!poolId) {
      return fail(
        request,
        { error: "invalid_request" },
        "A poolId is required",
      );
    }

    const result = await allocateAddress({
      tenantId: session.tenantId,
      poolId,
      customerId: body.customerId ? String(body.customerId) : null,
      subscriptionId: body.subscriptionId ? String(body.subscriptionId) : null,
      description: body.description ? String(body.description) : null,
      purpose: body.purpose ? String(body.purpose) : "static",
      offset:
        typeof body.offset === "number" ? body.offset : undefined,
    });

    if (!result.ok) {
      return fail(
        request,
        { error: "allocation_failed" },
        result.reason ?? "No address could be allocated",
        409,
      );
    }

    await audit(
      auditContext(session, request),
      "ip_address.allocated",
      "ip_pool",
      poolId,
      { after: { address: result.address } },
    );

    if (isFormPost(request)) {
      return backTo(request, { allocated: result.address ?? "" });
    }

    return json({ address: result.address, available: result.available });
  }

  // ---------------------------------------------------------------------------
  // Equipment
  //
  // Creating a record, and the CPE return/replace workflow the Equipment
  // model promised. `Equipment.customerId` says "which customer holds
  // this CPE", and without a movement workflow the field could only ever
  // be set once and never corrected.
  // ---------------------------------------------------------------------------
  if (resource === "equipment") {
    const permitted = await apiPermission("manageNetwork");
    if (!permitted.ok) {
      return json({ error: permitted.error }, { status: permitted.status });
    }

    const action = String(body.action ?? "create");

    if (action === "create") {
      const name = String(body.name ?? "").trim();
      const category = String(body.category ?? "").trim();

      if (!name || !category) {
        return json(
          {
            error: "invalid_request",
            message: "Equipment needs a name and a category",
          },
          { status: 400 },
        );
      }

      const equipment = await withTenant(session.tenantId, (tx) =>
        tx.equipment.create({
          data: {
            tenantId: session.tenantId,
            name,
            category,
            vendor: body.vendor ? String(body.vendor) : null,
            model: body.model ? String(body.model) : null,
            serialNumber: body.serialNumber ? String(body.serialNumber) : null,
            ipAddress: body.ipAddress ? String(body.ipAddress) : null,
            location: body.location ? String(body.location) : null,
            notes: body.notes ? String(body.notes) : null,
            status: body.status ? String(body.status) : "in_stock",
          },
          select: { id: true, name: true, serialNumber: true },
        }),
      );

      await audit(
        auditContext(session, request),
        "equipment.assigned",
        "equipment",
        equipment.id,
        { after: { name: equipment.name } },
      );

      return json({ equipment });
    }

    // The movement: issue, return, replace or swap.
    const equipmentId = String(body.equipmentId ?? "");
    const kind = String(body.kind ?? "");

    if (!equipmentId || !["issue", "return", "replace", "swap"].includes(kind)) {
      return json(
        {
          error: "invalid_request",
          message:
            "An equipmentId and a kind of issue, return, replace or swap " +
            "are required",
        },
        { status: 400 },
      );
    }

    const toCustomerId = body.toCustomerId ? String(body.toCustomerId) : null;

    const movement = await withTenant(session.tenantId, async (tx) => {
      const equipment = await tx.equipment.findFirst({
        where: { id: equipmentId, tenantId: session.tenantId },
        select: { id: true, name: true, customerId: true },
      });

      if (!equipment) {
        return { error: "That equipment does not exist" };
      }

      const fromCustomerId = equipment.customerId;

      await tx.equipmentMovement.create({
        data: {
          tenantId: session.tenantId,
          equipmentId,
          fromCustomerId,
          toCustomerId,
          kind,
          reason: body.reason ? String(body.reason) : null,
          movedById: session.staffUserId,
        },
      });

      // The equipment's holder is updated to match the movement. A return
      // clears it; an issue or a replacement sets it.
      await tx.equipment.update({
        where: { id: equipmentId },
        data: {
          customerId: kind === "return" ? null : toCustomerId,
          status: kind === "return" ? "in_stock" : "in_service",
        },
      });

      return { movement: { kind, fromCustomerId, toCustomerId } };
    });

    if ("error" in movement) {
      return json(
        { error: "movement_failed", message: movement.error },
        { status: 409 },
      );
    }

    await audit(
      auditContext(session, request),
      kind === "return"
        ? "equipment.returned"
        : "equipment.replaced",
      "equipment",
      equipmentId,
      { after: movement.movement },
    );

    return json(movement);
  }

  // ---------------------------------------------------------------------------
  // A ticket
  // ---------------------------------------------------------------------------
  if (resource === "tickets") {
    const permitted = await apiPermission("manageTickets");
    if (!permitted.ok) return json({ error: permitted.error }, { status: permitted.status });

    const action = String(body.action ?? "create");
    if (action !== "create" && action !== "update") {
      return json({ error: "invalid_action", message: "Use create or update." }, { status: 400 });
    }

    if (action === "create") {
      const subject = typeof body.subject === "string" ? body.subject.trim() : "";
      const description = typeof body.description === "string" ? body.description.trim() : "";
      const category = typeof body.category === "string" ? body.category.trim() : "general";
      const priority = body.priority === undefined ? "normal" : String(body.priority);
      const customerId = body.customerId ? String(body.customerId) : null;

      if (subject.length < 3 || subject.length > 160) {
        return json({ error: "invalid_request", message: "A ticket subject must be 3–160 characters." }, { status: 400 });
      }
      if (description.length > 4000 || category.length > 40) {
        return json({ error: "invalid_request", message: "Description or category is too long." }, { status: 400 });
      }
      if (!isTicketPriority(priority)) {
        return json({ error: "invalid_priority", message: "Choose a valid ticket priority." }, { status: 400 });
      }

      const ticket = await withTenant(session.tenantId, async (tx) => {
        if (customerId) {
          const customer = await tx.customer.findFirst({
            where: { id: customerId, tenantId: session.tenantId },
            select: { id: true },
          });
          if (!customer) return { error: "That customer does not belong to this organisation." } as const;
        }

        const latest = await tx.ticket.findFirst({
          where: { tenantId: session.tenantId },
          orderBy: { reference: "desc" },
          select: { reference: true },
        });
        const current = latest ? Number(latest.reference.replace(/^ACC-/, "")) : 0;
        let next = Number.isFinite(current) ? current + 1 : 1;
        let reference = `ACC-${String(next).padStart(4, "0")}`;
        while (await tx.ticket.findFirst({
          where: { tenantId: session.tenantId, reference },
          select: { id: true },
        })) {
          next += 1;
          reference = `ACC-${String(next).padStart(4, "0")}`;
        }

        return tx.ticket.create({
          data: {
            tenantId: session.tenantId,
            reference,
            subject,
            description: description || null,
            customerId,
            priority,
            category: category || "general",
            status: "open",
          },
          select: { id: true, reference: true, subject: true, status: true, priority: true },
        });
      });

      if ("error" in ticket) {
        return json({ error: "invalid_customer", message: ticket.error }, { status: 400 });
      }
      await audit(auditContext(session, request), "ticket.created", "ticket", ticket.id, {
        after: { reference: ticket.reference, priority: ticket.priority },
      });
      return json({ ticket });
    }

    const ticketId = String(body.ticketId ?? "");
    if (!ticketId) return json({ error: "invalid_request", message: "A ticketId is required." }, { status: 400 });

    const status = body.status === undefined ? undefined : String(body.status);
    const priority = body.priority === undefined ? undefined : String(body.priority);
    const assignedToId =
      body.assignedToId === undefined ? undefined : body.assignedToId ? String(body.assignedToId) : null;

    if (status !== undefined && !isTicketStatus(status)) {
      return json({ error: "invalid_status", message: "Choose a valid ticket status." }, { status: 400 });
    }
    if (priority !== undefined && !isTicketPriority(priority)) {
      return json({ error: "invalid_priority", message: "Choose a valid ticket priority." }, { status: 400 });
    }

    const updated = await withTenant(session.tenantId, async (tx) => {
      const before = await tx.ticket.findFirst({
        where: { id: ticketId, tenantId: session.tenantId },
        select: { id: true, status: true, priority: true, assignedToId: true },
      });
      if (!before) return { error: "That ticket does not exist." } as const;

      if (assignedToId) {
        const assignee = await tx.staffUser.findFirst({
          where: { id: assignedToId, tenantId: session.tenantId, status: "active" },
          select: { id: true },
        });
        if (!assignee) return { error: "The assignee is not an active member of this organisation." } as const;
      }

      const data: Record<string, unknown> = {};
      if (status !== undefined) {
        data.status = status;
        data.resolvedAt = ticketResolutionTimestamp(status, new Date());
      }
      if (priority !== undefined) data.priority = priority;
      if (assignedToId !== undefined) data.assignedToId = assignedToId;

      const ticket = await tx.ticket.update({
        where: { id: ticketId },
        data: data as never,
        select: { id: true, reference: true, status: true, priority: true, assignedToId: true },
      });
      return { ticket, before } as const;
    });

    if ("error" in updated) return json({ error: "update_failed", message: updated.error }, { status: 409 });

    if (updated.before.status !== updated.ticket.status) {
      await audit(auditContext(session, request), "ticket.status_changed", "ticket", ticketId, {
        before: { status: updated.before.status }, after: { status: updated.ticket.status },
      });
    }
    if (updated.before.priority !== updated.ticket.priority) {
      await audit(auditContext(session, request), "ticket.priority_changed", "ticket", ticketId, {
        before: { priority: updated.before.priority }, after: { priority: updated.ticket.priority },
      });
    }
    if (updated.before.assignedToId !== updated.ticket.assignedToId) {
      await audit(auditContext(session, request), "ticket.assigned", "ticket", ticketId, {
        before: { assignedToId: updated.before.assignedToId }, after: { assignedToId: updated.ticket.assignedToId },
      });
    }
    return json({ ticket: updated.ticket });
  }

  return json(
    {
      error: "unknown_resource",
      message: `"${resource}" is not a resource this endpoint knows`,
      resources: ["pools", "allocations", "equipment", "tickets"],
    },
    { status: 400 },
  );
}

/**
 * Release an address, or delete something.
 */
export async function DELETE(request: Request) {
  const session = await apiStaff();
  if (!session) {
    return json({ error: "unauthorised" }, { status: 401 });
  }

  const permitted = await apiPermission("manageNetwork");
  if (!permitted.ok) {
    return json({ error: permitted.error }, { status: permitted.status });
  }

  const limited = await limit(request, BUDGETS.general, {
    tenantId: session.tenantId,
  });
  if (limited) return limited;

  const url = new URL(request.url);
  const resource = url.searchParams.get("resource");
  const id = url.searchParams.get("id");

  if (resource === "allocations" && id) {
    const result = await releaseAddress(session.tenantId, id);

    if (!result.ok) {
      return json(
        { error: "release_failed", message: result.reason },
        { status: 409 },
      );
    }

    await audit(
      auditContext(session, request),
      "ip_address.released",
      "ip_allocation",
      id,
    );

    return json({ ok: true });
  }

  return json(
    {
      error: "invalid_request",
      message: "Only an allocation can be released through this endpoint",
    },
    { status: 400 },
  );
}

/**
 * The request body, as a plain object.
 *
 * A form post and a JSON post are both accepted, and both come back as
 * the same shape. The numbers a form sends are strings — a form has no
 * types — so the numeric fields are converted here rather than at every
 * call site.
 */
async function readBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    try {
      return (await request.json()) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  try {
    const form = await request.formData();
    const out: Record<string, unknown> = {};

    for (const [key, value] of form.entries()) {
      if (typeof value !== "string") continue;
      // A field that looks like a number is treated as one, because a
      // form can only send strings and the numeric fields would
      // otherwise arrive as "12" and fail an integer check.
      out[key] = /^\d+$/.test(value) ? Number(value) : value;
    }

    return out;
  } catch {
    return null;
  }
}

/**
 * Is this a form post rather than an API call?
 *
 * The console's forms post `application/x-www-form-urlencoded`; an API
 * caller posts JSON. The two get different responses: a redirect for the
 * form, and the details for the API.
 */
function isFormPost(request: Request): boolean {
  const contentType = request.headers.get("content-type") ?? "";
  return (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  );
}

/**
 * A refusal, shaped for whoever asked.
 *
 * The console's forms are native form posts, so a JSON error body is
 * rendered by the browser as a page of raw JSON — an operator who typed a
 * bad CIDR gets `{"error":"invalid_cidr",...}` and the console around
 * them disappears. An API caller, on the other hand, needs the status and
 * the body.
 *
 * So a form post is sent back to the screen that submitted it with the
 * reason in the query string, and an API call still gets JSON.
 */
function fail(
  request: Request,
  body: Record<string, unknown>,
  message: string,
  status = 400,
): Response {
  if (isFormPost(request)) {
    return backTo(request, { error: message });
  }

  return json({ ...body, message }, { status });
}

/**
 * Where a form post goes back to.
 *
 * A form post answers with a redirect, because a redirect is what puts
 * the browser's refresh button back in a sane state — refreshing a POST
 * re-posts it, and refreshing a GET does not.
 */
function backTo(request: Request, params: Record<string, string>): Response {
  const referer = request.headers.get("referer");
  const url = referer ? new URL(referer) : new URL("/dashboard/ipam", request.url);

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  return Response.redirect(url, 303);
}
