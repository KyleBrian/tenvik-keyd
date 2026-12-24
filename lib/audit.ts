/**
 * The audit log.
 *
 * WHY THIS EXISTS
 *
 * For a system that moves money and changes what a customer is entitled to,
 * the current state is not the interesting thing. The current state is
 * always on the screen. The interesting question is what HAPPENED, and who
 * did it.
 *
 * Right now nothing can answer:
 *   - who voided that invoice?
 *   - who changed the price on that plan?
 *   - who issued that refund?
 *   - who promoted that technician to manager?
 *
 * Every one of those is a question an operator has to be able to answer,
 * and every one of them is a question about a MUTATION — so the audit log
 * is written where the mutation happens, not in a separate place that has
 * to be kept in step.
 *
 * HOW TO USE IT
 *
 *   const audit = auditContext(session, request);
 *   await withAudit(audit, "invoice.voided", "invoice", invoiceId, {
 *     before: invoice,
 *     after: { ...invoice, status: "void" },
 *   });
 *
 * And for a mutation that must be atomic with its audit row — a money
 * movement, where "the money moved but the audit row was not written" is
 * not an acceptable outcome — use the transactional form:
 *
 *   await withTenant(tenantId, async (tx) => {
 *     await tx.invoice.update(...);
 *     await writeAudit(tx, audit, "invoice.voided", "invoice", id, {...});
 *   });
 *
 * THE APPEND-ONLY RULE
 *
 * There is no general update or delete path. The database permits one
 * narrow exception: an identity may clear its own actor identifiers and
 * request metadata during account deletion. A trigger makes the event,
 * target, timestamp, role and before/after evidence immutable.
 */

import type { Prisma } from "@prisma/client";
import { getPrisma, withTenant, type TenantClient } from "./db";
import type { StaffSession } from "./auth";

/**
 * Who is acting, and from where.
 *
 * Built once per request and passed around, so every audit row in a
 * request carries the same actor, the same IP and the same request id.
 */
export interface AuditContext {
  /**
   * The organisation the action happened in. Null for a platform-level
   * action — changing your own password, creating an organisation,
   * accepting an invitation — which happens outside any organisation.
   */
  tenantId: string | null;
  /**
   * The PERSON who acted. Always present for a human action, and null
   * for the platform acting by itself.
   */
  actorIdentityId: string | null;
  actorStaffId: string | null;
  actorRole: string | null;
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

/**
 * The context for a staff member acting in a request.
 */
export function auditContext(
  session: StaffSession,
  request?: Request,
  requestId?: string,
): AuditContext {
  return {
    tenantId: session.tenantId,
    actorIdentityId: session.identityId,
    actorStaffId: session.staffUserId,
    actorRole: session.role,
    ip: request ? requestIp(request) : null,
    userAgent: request?.headers.get("user-agent") ?? null,
    requestId: requestId ?? null,
  };
}

/**
 * The context for somebody acting on an organisation they belong to.
 *
 * The platform-level actions use platformContext(), which has no
 * tenant. The organisation actions have one — the organisation the
 * person is acting in — and the actor's role in it, because "who
 * changed that member's role, and with what authority" is the first
 * question anybody asks afterwards.
 */
export function organisationContext(params: {
  identityId: string;
  role: string | null;
  tenantId: string;
  request?: Request;
  requestId?: string;
}): AuditContext {
  return {
    tenantId: params.tenantId,
    actorIdentityId: params.identityId,
    actorStaffId: null,
    actorRole: params.role,
    ip: params.request ? requestIp(params.request) : null,
    userAgent: params.request?.headers.get("user-agent") ?? null,
    requestId: params.requestId ?? null,
  };
}

/**
 * The context for a PLATFORM-LEVEL action.
 *
 * Changing your own password, creating an organisation, accepting an
 * invitation — these happen outside any organisation, so there is no
 * tenant to record. The audit row is written with a null tenant, which
 * only an allow-listed platform administrator may read.
 */
export function platformContext(
  identityId: string,
  request?: Request,
  requestId?: string,
): AuditContext {
  return {
    tenantId: null,
    actorIdentityId: identityId,
    actorStaffId: null,
    actorRole: "identity_owner",
    ip: request ? requestIp(request) : null,
    userAgent: request?.headers.get("user-agent") ?? null,
    requestId: requestId ?? null,
  };
}

/**
 * The context for something the platform did by itself.
 *
 * A background job changing a subscription is recorded with no actor and
 * the action "system". This matters: "the operator suspended this" and
 * "the dunning policy suspended this" are different facts, and an audit
 * log that cannot tell them apart is not telling the truth.
 */
export function systemContext(
  tenantId: string,
  requestId?: string,
): AuditContext {
  return {
    tenantId,
    actorIdentityId: null,
    actorStaffId: null,
    actorRole: null,
    ip: null,
    userAgent: null,
    requestId: requestId ?? null,
  };
}

/**
 * The caller's IP address.
 *
 * The FIRST value in X-Forwarded-For, because that is the original client.
 * The platform is always behind a proxy.
 */
function requestIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return (
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("cf-connecting-ip")?.trim() ||
    null
  );
}

/**
 * The audited action names.
 *
 * A union rather than a free string, so the action column cannot drift
 * into fifty near-miss spellings. The convention is
 * `entity.verb_past_tense` — "invoice.voided", not "invoice.void" and not
 * "void_invoice".
 */
export type AuditAction =
  // Auth
  | "auth.login"
  | "auth.login_failed"
  | "auth.logout"
  | "auth.password_reset_requested"
  | "auth.password_changed"
  // Operator and access
  | "staff.invited"
  | "staff.role_changed"
  | "staff.status_changed"
  | "staff.suspended"
  // The organisation layer: the platform's own account model.
  | "organisation.created"
  | "organisation.archived"
  | "organisation.restored"
  | "member.added"
  | "member.role_changed"
  | "member.removed"
  | "invitation.created"
  | "invitation.accepted"
  | "invitation.revoked"
  // The person's own account.
  | "account.password_changed"
  | "account.email_changed"
  | "account.session_revoked"
  | "account.left_organisation"
  | "account.deleted"
  // Billing
  | "invoice.generated"
  | "invoice.voided"
  | "invoice.paid"
  | "invoice.overdue"
  | "refund.requested"
  | "refund.approved"
  | "refund.settled"
  | "credit_note.issued"
  | "payment.initiated"
  | "payment.settled"
  | "payment.failed"
  | "ledger.posted"
  | "fiscal_period.closed"
  // Subscribers
  | "subscriber.created"
  | "subscriber.updated"
  | "subscriber.suspended"
  | "subscriber.churned"
  | "subscription.created"
  | "subscription.plan_changed"
  | "subscription.suspended"
  | "subscription.resumed"
  | "subscription.cancelled"
  | "subscription.extended"
  | "subscription.trial_converted"
  // Access accounts: the username and password a subscriber dials in with.
  // They are kept apart from the subscriber's own record because they are
  // a different thing: a subscriber can be a customer without having an
  // account, and an account can be switched off without the subscription
  // changing.
  | "subscription.password_set"
  | "subscription.password_reset"
  | "subscription.password_revealed"
  | "subscription.access_disabled"
  | "subscription.access_enabled"
  | "subscription.access_deleted"
  | "subscription.reprovisioned"
  // Plans and pricing
  | "plan.created"
  | "plan.updated"
  | "plan.price_changed"
  | "plan.archived"
  | "price_list.version_created"
  | "tax_rate.updated"
  // Network
  | "router.registered"
  | "router.updated"
  | "router.unregistered"
  | "router.wired"
  | "router.wire_failed"
  | "router.provisioned"
  | "router.health_failed"
  | "router.discovered"
  | "router.connector_registered"
  | "router.connector_revoked"
  | "router.adopted"
  | "site.deleted"
  | "ip_pool.created"
  | "ip_pool.updated"
  | "ip_address.allocated"
  | "ip_address.released"
  | "radius.nas_registered"
  | "radius.group_created"
  | "hotspot.configured"
  | "hotspot.configure_failed"
  // Support
  | "ticket.created"
  | "ticket.assigned"
  | "ticket.status_changed"
  | "ticket.resolved"
  | "equipment.assigned"
  | "equipment.returned"
  | "equipment.replaced"
  | "technician_job.created"
  | "technician_job.completed"
  // The work-order state machine. Every move is a move, and a move that
  // is not in this list is a move nobody can account for afterwards.
  | "technician_job.assigned"
  | "technician_job.dispatched"
  | "technician_job.started"
  | "technician_job.cancelled"
  // A note about a customer. It IS an audit row, so it is attributed and
  // timestamped the moment it is written.
  | "customer.note_added"
  // Vouchers
  | "voucher.batch_generated"
  | "voucher.redeemed"
  | "voucher.refunded"
  | "voucher.disabled"
  // Settings and system
  | "settings.updated"
  | "notification.dispatched"
  | "webhook.created"
  | "webhook.revoked"
  | "webhook.redelivered"
  | "api_key.created"
  | "api_key.revoked"
  // The job queue. A job that is re-run by hand is a job somebody ran by
  // hand, and that has to be answerable.
  | "job.requeued"
  | "job.ran_now"
  | "backup.created"
  | "tenant.exported"
  | "system"
  // Portal
  | "portal.otp_requested"
  | "portal.login"
  | "portal.topup_requested"
  | "portal.plan_change_requested";

/**
 * What was audited, before and after.
 *
 * `before` and `after` are JSON documents. The shape of what is being
 * audited differs per entity, so a typed diff would need a type per
 * entity, and every new entity would need a new type. JSON is the honest
 * representation.
 */
export interface AuditPayload {
  before?: unknown;
  after?: unknown;
}

/**
 * Write an audit row inside an existing transaction.
 *
 * The transactional form, and the one to prefer for anything that moves
 * money. The audit row and the mutation commit together or not at all —
 * which is the property that makes the log worth having.
 */
export async function writeAudit(
  tx: TenantClient,
  context: AuditContext,
  action: AuditAction | string,
  entity: string,
  entityId?: string | null,
  payload?: AuditPayload,
): Promise<void> {
  // Null-tenant events are platform-level. Insert without RETURNING:
  // only an allow-listed platform admin may SELECT these records.
  if (!context.tenantId) {
    if (!context.actorIdentityId) throw new Error("platform_audit_actor_required");
    await tx.$executeRaw`SET LOCAL ROLE app_user`;
    await tx.$queryRaw`SELECT set_config('app.identity_id', ${context.actorIdentityId}, true)`;
    const before = payload?.before === undefined ? null : JSON.stringify(toJson(payload.before)) ?? "null";
    const after = payload?.after === undefined ? null : JSON.stringify(toJson(payload.after)) ?? "null";
    await tx.$executeRaw`
      INSERT INTO audit_logs (
        tenant_id, actor_staff_id, actor_identity_id, actor_role,
        action, entity, entity_id, before, after, ip, user_agent, request_id
      ) VALUES (
        NULL, ${context.actorStaffId}::uuid, ${context.actorIdentityId}::uuid,
        ${context.actorRole}, ${action}, ${entity}, ${entityId ?? null},
        ${before}::jsonb, ${after}::jsonb, ${context.ip},
        ${context.userAgent}, ${context.requestId}
      )
    `;
    return;
  }

  await tx.auditLog.create({
    data: {
      tenantId: context.tenantId,
      actorIdentityId: context.actorIdentityId,
      actorStaffId: context.actorStaffId,
      actorRole: context.actorRole,
      action,
      entity,
      entityId: entityId ?? null,
      before: toJson(payload?.before),
      after: toJson(payload?.after),
      ip: context.ip,
      userAgent: context.userAgent,
      requestId: context.requestId,
    },
  });
}
/**
 * Write an audit row in its own transaction.
 *
 * Use this when the mutation has already committed and cannot be joined to
 * the audit row. It is weaker — a crash between the two leaves the
 * mutation without its audit row — so it is not the default.
 */
export async function audit(
  context: AuditContext,
  action: AuditAction | string,
  entity: string,
  entityId?: string | null,
  payload?: AuditPayload,
): Promise<void> {
  // A platform-level action has no organisation, so there is no tenant
  // context to set. The row is written with a null tenant, which only an
  // allow-listed platform administrator may read.
  if (!context.tenantId) {
    await platformAudit(context, action, entity, entityId, payload);
    return;
  }

  await withTenant(context.tenantId, (tx) =>
    writeAudit(tx, context, action, entity, entityId, payload),
  );
}

/**
 * Write an audit row for a platform-level action.
 *
 * No tenant context is set, and the row carries no tenant. It is the
 * transactional form, so the row and whatever else the request wrote
 * still commit together when the caller has a transaction of its own.
 */
export async function platformAudit(
  context: AuditContext,
  action: AuditAction | string,
  entity: string,
  entityId?: string | null,
  payload?: AuditPayload,
): Promise<void> {
  await getPrisma().$transaction(async (tx) =>
    writeAudit(tx, context, action, entity, entityId, payload),
  );
}

/**
 * A plain object to JSON.
 *
 * Dates become ISO strings and BigInt becomes a decimal string, because
 * the audit column is JSON and a BigInt cannot be serialised into one.
 * `undefined` becomes null, because a missing key and a null key mean
 * different things to somebody reading the log.
 */
function toJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;

  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === "bigint") return item.toString();
      if (item instanceof Date) return item.toISOString();
      return item;
    }),
  ) as Prisma.InputJsonValue;
}

/**
 * The fields worth auditing from a subscriber or a plan.
 *
 * Not the whole row. An audit log that stores the whole row of everything
 * becomes a second copy of the database, and the interesting part — what
 * changed — is buried. So the caller picks the fields, and this helper
 * offers the common sets.
 */
export function subscriberFields(customer: {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  status: string;
  location: string | null;
}): Record<string, unknown> {
  return {
    id: customer.id,
    fullName: customer.fullName,
    email: customer.email,
    phone: customer.phone,
    status: customer.status,
    location: customer.location,
  };
}

export function planFields(plan: {
  id: string;
  name: string;
  slug: string;
  priceMinor: bigint | number;
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes: bigint | number;
  isActive: boolean;
}): Record<string, unknown> {
  return {
    id: plan.id,
    name: plan.name,
    slug: plan.slug,
    priceMinor: plan.priceMinor.toString(),
    downloadKbps: plan.downloadKbps,
    uploadKbps: plan.uploadKbps,
    dataCapBytes: plan.dataCapBytes.toString(),
    isActive: plan.isActive,
  };
}

export function invoiceFields(invoice: {
  id: string;
  number: string;
  status: string;
  subtotalMinor: bigint | number;
  vatMinor: bigint | number;
  totalMinor: bigint | number;
}): Record<string, unknown> {
  return {
    id: invoice.id,
    number: invoice.number,
    status: invoice.status,
    subtotalMinor: invoice.subtotalMinor.toString(),
    vatMinor: invoice.vatMinor.toString(),
    totalMinor: invoice.totalMinor.toString(),
  };
}

/**
 * Read the audit trail for an entity.
 *
 * The answer to "who voided that invoice" — which is the question the whole
 * module exists to answer.
 */
export async function trailFor(
  tenantId: string,
  entity: string,
  entityId: string,
  limit = 50,
): Promise<
  Array<{
    id: string;
    action: string;
    actorName: string | null;
    actorRole: string | null;
    before: unknown;
    after: unknown;
    ip: string | null;
    createdAt: Date;
  }>
> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.auditLog.findMany({
      where: { entity, entityId },
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 200),
      select: {
        id: true,
        action: true,
        actorIdentity: { select: { fullName: true } },
        actorRole: true,
        before: true,
        after: true,
        ip: true,
        createdAt: true,
      },
    });
    return rows.map(({ actorIdentity, ...row }) => ({
      ...row,
      actorName: actorIdentity?.fullName ?? null,
    }));
  });
}

/**
 * The most recent activity, whatever it was.
 */
export async function recentActivity(
  tenantId: string,
  limit = 100,
): Promise<
  Array<{
    id: string;
    action: string;
    entity: string;
    entityId: string | null;
    actorName: string | null;
    createdAt: Date;
  }>
> {
  return withTenant(tenantId, async (tx) => {
    const rows = await tx.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: Math.min(limit, 500),
      select: {
        id: true,
        action: true,
        entity: true,
        entityId: true,
        actorIdentity: { select: { fullName: true } },
        createdAt: true,
      },
    });
    return rows.map(({ actorIdentity, ...row }) => ({
      ...row,
      actorName: actorIdentity?.fullName ?? null,
    }));
  });
}
/**
 * Record a sign-in attempt.
 *
 * Successes as well as failures. The failures are what detects a
 * brute-force attempt; the successes are what answers "who signed in and
 * when" after a suspected compromise.
 *
 * This is written OUTSIDE the tenant transaction, because a failed sign-in
 * has no tenant — the caller may not even exist.
 */
export async function recordLoginAttempt(params: {
  tenantId?: string | null;
  email?: string | null;
  ip: string;
  userAgent?: string | null;
  ok: boolean;
  reason?: string | null;
}): Promise<void> {
  const data = {
    tenantId: params.tenantId ?? null,
    email: params.email ?? null,
    ip: params.ip,
    userAgent: params.userAgent ?? null,
    ok: params.ok,
    reason: params.reason ?? null,
  };

  try {
    if (params.tenantId) {
      // The write is made inside the tenant's own context.
      //
      // Postgres checks a RETURNING clause against the SELECT policy, not
      // the INSERT policy — and the SELECT policy on this table is
      // tenant-scoped. So an insert that carries a tenant, made with no
      // tenant context, is rejected by the database even though the insert
      // policy allows it. Setting the context is what makes the row
      // visible to the returning clause that reads it back.
      await withTenant(params.tenantId, (tx) => tx.loginAttempt.create({ data }));
    } else {
      // No tenant, no context. Insert without RETURNING because the read
      // policy reserves null-tenant attempts for platform administrators.
      await getPrisma().$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE app_user`;
        await tx.$executeRaw`
          INSERT INTO login_attempts (tenant_id, email, ip, user_agent, ok, reason)
          VALUES (NULL, ${data.email}, ${data.ip}, ${data.userAgent}, ${data.ok}, ${data.reason})
        `;
      });
    }
  } catch {
    // Recording an attempt must never be the reason a sign-in fails.
    // If the insert fails the sign-in still stands, and the failure is
    // visible in the server log.
    console.error(
      "[audit] could not record a login attempt",
    );
  }
}
