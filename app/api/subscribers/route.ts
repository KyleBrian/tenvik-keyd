import { NextResponse } from "next/server";
import { json } from "@/lib/http";
import { z } from "zod";
import { apiStaff } from "@/lib/auth";
import { audit, auditContext } from "@/lib/audit";
import { withTenant } from "@/lib/db";
import { advancePeriod } from "@/lib/billing/proration";
import { encryptCredential } from "@/lib/credentials";
import {
  generateRadiusPassword,
  isAcceptableRadiusPassword,
} from "@/lib/radius/password";
import { trialEndDate, TRIAL_DAYS } from "@/lib/billing/trial";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient } from "@/lib/network/routeros";
import { emitEventInTx } from "@/lib/webhooks";
import { profileNameFor, writeProfile } from "@/lib/network/mikrotik-profiles";
import { normaliseAccessUsername } from "@/lib/access-accounts";

const Body = z.object({
  fullName: z.string().min(1),
  // The parts of the name. Optional: a name typed into one box is still a
  // name, and the parts are what a letter or a search needs.
  firstName: z.string().trim().max(120).optional(),
  lastName: z.string().trim().max(120).optional(),
  // Optional now: one is generated when the operator leaves it blank.
  accountNumber: z.string().optional(),
  // Optional, and validated when it is there. A customer with no phone is
  // a customer who pays by paybill and is reached by email.
  phone: z
    .string()
    .regex(/^254\d{9}$/, "Phone must be E.164, e.g. 254712345009")
    .optional()
    .or(z.literal("")),
  email: z.string().email().optional().or(z.literal("")),
  planId: z.string().uuid(),
  location: z.string().optional(),
  // Where they are, for the map and the technician's visit. Optional.
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  // Staff: on the network, not on the invoice.
  isStaff: z.boolean().optional(),
  startTrial: z.boolean().optional(),
  trialAutoConvert: z.boolean().optional(),
  // The PPPoE username. Optional — one is derived from the account number
  // when it is left blank, but an operator who already told the customer
  // what their username is must be able to type it.
  radiusUsername: z.string().trim().max(64).optional(),
  // The PPPoE password. Optional — one is generated when it is left blank.
  radiusPassword: z.string().optional(),
  // Which site serves this subscriber. The site is the town, the estate or
  // the estate's estate, and it is what makes "the service in Westlands is
  // down" a sentence the platform can say.
  siteId: z.string().uuid().optional(),
  // How they are connected: fiber | wireless | fixed_wireless | hotspot.
  connectionType: z
    .enum(["fiber", "wireless", "fixed_wireless", "hotspot"])
    .optional(),
  // Which kind of account they get: a PPPoE secret or a hotspot user.
  accessType: z.enum(["pppoe", "hotspot"]).optional(),
  // Put the account on this router before the form comes back.
  nasDeviceId: z.string().uuid().optional(),
});

/** List the subscribers on this operator's account. */
export async function GET(req: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const url = new URL(req.url);
  const requested = Number(url.searchParams.get("limit") ?? 100);
  const limit = Number.isFinite(requested)
    ? Math.min(Math.max(requested, 1), 200)
    : 100;

  const subs = await withTenant(session.tenantId, (tx) =>
    tx.subscription.findMany({
      take: limit,
      orderBy: { updatedAt: "desc" },
      include: { customer: true, plan: true },
    }),
  );

  return json(subs);
}

export async function POST(req: Request) {
  const session = await apiStaff();
  if (!session) {
    return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }

  const form = await req.formData();
  const parsed = Body.safeParse({
    fullName: form.get("fullName"),
    firstName: (form.get("firstName") as string) || undefined,
    lastName: (form.get("lastName") as string) || undefined,
    accountNumber: (form.get("accountNumber") as string) || undefined,
    phone: (form.get("phone") as string) || undefined,
    email: form.get("email") || undefined,
    planId: form.get("planId"),
    location: form.get("location") || undefined,
    latitude: (form.get("latitude") as string) || undefined,
    longitude: (form.get("longitude") as string) || undefined,
    isStaff: form.get("isStaff") === "1",
    startTrial: form.get("startTrial") === "1",
    trialAutoConvert: form.get("trialAutoConvert") === "1",
    radiusUsername: (form.get("radiusUsername") as string) || undefined,
    radiusPassword: (form.get("radiusPassword") as string) || undefined,
    siteId: (form.get("siteId") as string) || undefined,
    connectionType: (form.get("connectionType") as string) || undefined,
    accessType: (form.get("accessType") as string) || undefined,
    nasDeviceId: (form.get("nasDeviceId") as string) || undefined,
  });

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: `${issue.path.join(".")}: ${issue.message}` },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const now = new Date();
  const startedAt = Date.now();

  /**
   * The account number.
   *
   * Left to the operator it is one more field to get wrong, and a
   * duplicated account number is a customer whose bill goes to somebody
   * else. So one is made when the field is blank: the operator's next
   * number in their own series.
   */
  let accountNumber = input.accountNumber?.trim() ?? "";
  if (!accountNumber) {
    const last = await withTenant(session.tenantId, (tx) =>
      tx.customer.findFirst({
        where: { tenantId: session.tenantId, accountNumber: { startsWith: "ACC-" } },
        orderBy: { accountNumber: "desc" },
        select: { accountNumber: true },
      }),
    );
    const lastNumber = Number.parseInt(
      (last?.accountNumber ?? "ACC-0000").replace("ACC-", ""),
      10,
    );
    const next = Number.isFinite(lastNumber) ? lastNumber + 1 : 1;
    accountNumber = `ACC-${String(next).padStart(4, "0")}`;
  }

  // The PPPoE password.
  //
  // The operator may type one, or leave it blank and take the generated
  // one. Either way it is stored encrypted, and it is returned ONCE, here,
  // in the response to the creation — because the operator has to hand it
  // to the subscriber, and there is no other way to get it back.
  //
  // A password that was typed and is too weak is refused rather than
  // quietly replaced. Replacing it would give the operator a different
  // password from the one they typed, and they would hand the subscriber
  // the wrong one.
  let password: string;
  if (input.radiusPassword) {
    if (!isAcceptableRadiusPassword(input.radiusPassword)) {
      return NextResponse.json(
        {
          error:
            "That PPPoE password is too short, or is a single character " +
            "repeated. Use at least 8 characters.",
        },
        { status: 400 },
      );
    }
    password = input.radiusPassword;
  } else {
    password = generateRadiusPassword();
  }

  const result = await withTenant(session.tenantId, async (tx) => {
    const plan = await tx.plan.findFirst({
      where: { id: input.planId, tenantId: session.tenantId },
    });
    if (!plan) return { error: "Plan not found" };

    const existing = await tx.customer.findFirst({
      where: {
        tenantId: session.tenantId,
        accountNumber,
      },
    });
    if (existing) return { error: "Account number already in use" };

    const isTrial = Boolean(input.startTrial);

    /*
     * The PPPoE username.
     *
     * Derived from the account number when the operator leaves it blank,
     * because an account number is already unique and already on the bill.
     * When the operator types one, that is what the customer dials with —
     * some operators hand out a username from their own series, and the
     * platform does not argue.
     */
    const derivedUsername = accountNumber
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 32);
    const radiusUsername = input.radiusUsername
      ? normaliseAccessUsername(input.radiusUsername)
      : derivedUsername;

    if (radiusUsername.length < 3) {
      return {
        error:
          "That PPPoE username is too short. Use at least three letters or digits.",
      };
    }

    const usernameClash = await tx.subscription.findFirst({
      where: { tenantId: session.tenantId, radiusUsername },
      select: { id: true },
    });
    if (usernameClash) {
      return { error: "That PPPoE username is already in use." };
    }

    const customer = await tx.customer.create({
      data: {
        tenantId: session.tenantId,
        accountNumber,
        fullName: input.fullName,
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        phone: input.phone || null,
        email: input.email || null,
        location: input.location || null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        isStaff: Boolean(input.isStaff),
        status: "active",
      },
    });

    const { start, end } = advancePeriod(now, "month");

    const subscription = await tx.subscription.create({
      data: {
        tenantId: session.tenantId,
        customerId: customer.id,
        planId: plan.id,
        nasDeviceId: input.nasDeviceId ?? null,
        status: "active",
        cycleAnchor: now,
        currentPeriodStart: start,
        currentPeriodEnd: end,
        radiusUsername,
        accessType: input.accessType ?? "pppoe",
        connectionType: input.connectionType ?? null,
        siteId: input.siteId ?? null,
        radiusPassword: encryptCredential(
          session.tenantId,
          "radius_password",
          password,
        ),
        isTrial,
        trialEndsAt: isTrial ? trialEndDate(now, TRIAL_DAYS) : null,
        trialAutoConvert: isTrial ? Boolean(input.trialAutoConvert) : false,
        autoRenew: true,
      },
    });

    // Enqueue provisioning so the RADIUS attributes land on the router.
    // Enqueued in the same transaction as the subscription write, so a
    // rollback takes the job with it.
    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: { subscriptionId: subscription.id },
        idempotencyKey: `provision:${subscription.id}`,
        tenantId: session.tenantId,
      },
    });

    /*
     * Tell the operator's endpoints, in the same transaction.
     *
     * If this were emitted after the commit there would be a window where the
     * subscriber exists and their signup webhook never fires — and the
     * opposite window, where a webhook fires for a subscriber whose
     * transaction then rolls back. Writing the delivery row here means the two
     * cannot disagree.
     *
     * It cannot throw (see emitEventInTx): a webhook problem must never
     * prevent a subscriber being created.
     */
    await emitEventInTx(tx, session.tenantId, "subscriber.created", {
      customerId: customer.id,
      subscriptionId: subscription.id,
      accountNumber,
      fullName: customer.fullName,
      planName: plan.name,
      isTrial,
      status: subscription.status,
    });

    return { subscription, customer, plan };
  });

  if ("error" in result && result.error) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  /**
   * Put the account on the router now.
   *
   * The operator asked for it, so it happens before the form comes back —
   * a subscriber who cannot dial in yet is a subscriber who is not on
   * service. A router that cannot be reached is reported and does not
   * undo the sale: the subscription is written either way, and the
   * provisioning job will catch up.
   */
  let router: { ok: boolean; error?: string } | null = null;

  if (input.nasDeviceId) {
    const resolved = await resolveRouter(session.tenantId, input.nasDeviceId);
    if (!resolved.ok) {
      router = { ok: false, error: resolved.error };
    } else {
      const client = new RouterOsClient({
        host: resolved.router.host,
        username: resolved.router.username,
        password: resolved.router.password,
        timeoutMs: 10000,
      });
      try {
        await client.login();
        const kind = input.accessType === "hotspot" ? "hotspot" : "pppoe";
        const profileResult = await writeProfile(client, {
          name: profileNameFor(result.plan!),
          downloadKbps: result.plan!.downloadKbps,
          uploadKbps: result.plan!.uploadKbps,
          sessionTimeoutMinutes: Math.round(result.plan!.sessionTimeoutSeconds / 60),
          sharedUsers: result.plan!.maxDevices,
          hotspot: kind === "hotspot",
          pppoe: kind === "pppoe",
        });
        if (!profileResult.ok) {
          throw new Error(profileResult.reason ?? "The package profile could not be applied.");
        }
        const existing = await client.command(
          kind === "hotspot"
            ? ["/ip/hotspot/user/print"]
            : ["/ppp/secret/print"],
        );
        if (!existing.some((row) => row["name"] === result.subscription!.radiusUsername)) {
          if (kind === "hotspot") {
            await client.addHotspotUser({
              name: result.subscription!.radiusUsername,
              password,
              profile: profileNameFor(result.plan!),
              limitUptimeSeconds: result.plan!.onlineTimeLimitSeconds,
              limitBytesTotal: result.plan!.hotspotDataLimitBytes,
            });
          } else {
            await client.addPppSecret({
              name: result.subscription!.radiusUsername,
              password,
              profile: profileNameFor(result.plan!),
            });
          }
        }
        router = { ok: true };
      } catch (err) {
        router = {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        client.close();
      }
    }
  }

  // The record of what was done.
  //
  // Adding a subscriber is the single most consequential thing an operator
  // does in this platform: it creates a customer, a subscription and a
  // bill. If it is not in the log, then "who added this, and when" has no
  // answer, and the platform analytics cannot say how much of the system
  // is actually being used.
  await audit(
    auditContext(session, req),
    "subscriber.created",
    "subscription",
    result.subscription!.id,
    {
      after: {
        accountNumber,
        planId: result.plan!.id,
        siteId: result.subscription!.siteId ?? null,
        connectionType: result.subscription!.connectionType ?? null,
        accessType: result.subscription!.accessType,
        routerWritten: router?.ok ?? false,
        durationMs: Date.now() - startedAt,
      },
    },
  );

  return NextResponse.json(
    {
      id: result.subscription!.id,
      accountNumber,
      radiusUsername: result.subscription!.radiusUsername,
      // The password is returned once, here, and never again. There is no
      // endpoint that will hand it back: it is encrypted at rest, and the
      // operator has to write it down or send it to the subscriber now.
      radiusPassword: password,
      router,
      // How long it took. An operator adding fifty subscribers in an
      // afternoon should be able to see that the platform is not the slow
      // part of their day.
      durationMs: Date.now() - startedAt,
    },
    { status: 201 },
  );
}
