/**
 * The hotspot portal: what a customer sees on their phone.
 *
 * THE PROBLEM THIS SOLVES
 *
 * A hotspot customer walks up to the access point, their phone opens the
 * login page, and the page is MikroTik's. It asks for a username and a
 * password. It says nothing about what the codes cost, it cannot take a
 * payment, and the only way back in after the session drops is to find the
 * code again.
 *
 * So the platform serves its own login page, on the operator's own domain,
 * in the operator's own colours. And it makes the three things a hotspot
 * customer actually does work:
 *
 *   1. Redeem a code. They bought a voucher at the counter, they type it
 *      in, and they are online.
 *
 *   2. Buy a packet. They pick a package and pay with M-Pesa, and when the
 *      payment lands they are online without having to ask anybody.
 *
 *   3. Get back in. Their session dropped, they pay again, and the phone
 *      number is all they have. They type the number, the platform finds
 *      the payment, and it puts them back on their package.
 *
 * THE LOGIN ITSELF
 *
 * The portal is not the router, and it cannot pretend to be. It hands the
 * customer back to the router's own login endpoint with the credentials
 * filled in, and the router does the rest — the customer gets a session on
 * the access point, with the right speed limit, and the platform's records
 * match what the router is doing.
 *
 * WHEN THE HAND-BACK DOES NOT WORK
 *
 * On a network where the router cannot be reached from the browser (a
 * router behind a NAT, a captive portal on a different subnet), the
 * hand-back fails. The portal does not leave the customer at a dead end: it
 * shows the username and the password, and it says where to type them.
 */

import { randomBytes } from "node:crypto";
import { withTenant } from "@/lib/db";
import { normalisePhone, samePhone } from "@/lib/phone";
import { encryptCredential, readCredential } from "@/lib/credentials";
import { generateRadiusPassword } from "@/lib/radius/password";
import {
  normaliseVoucherCode,
  voucherAccountName,
} from "@/lib/billing/vouchers";
import { resolveRouter } from "@/lib/network/router-target";
import { RouterOsClient } from "@/lib/network/routeros";
import { limitForPlan } from "@/lib/network/accounts";
import { appUrl, appUrlOrNull } from "@/lib/app-url";
import { advancePeriod } from "@/lib/billing/proration";
import { hotspotAccessPeriod } from "@/lib/hotspot/validity";
import { systemContext, writeAudit } from "@/lib/audit";

/** What the portal looks like. Held in the operator's own settings. */
export interface HotspotBranding {
  /** The name on top of the page. The operator's brand. */
  portalTitle: string;
  /** One line under the name. */
  tagline: string;
  /** An image URL for the logo. Optional. */
  logoUrl: string | null;
  /** The accent colour, as a hex value. */
  accent: string;
  /** The number a stuck customer calls. */
  supportPhone: string | null;
  /** The address a stuck customer writes to. */
  supportEmail: string | null;
  /** Whether the packages are shown. */
  showPackages: boolean;
}

/** The default branding, before the operator has changed anything. */
export const DEFAULT_BRANDING: HotspotBranding = {
  portalTitle: "WiFi",
  tagline: "Connect to the internet",
  logoUrl: null,
  accent: "#2E9E82",
  supportPhone: null,
  supportEmail: null,
  showPackages: true,
};

/** A package the portal sells. */
export interface HotspotPackage {
  id: string;
  name: string;
  description: string | null;
  priceMinor: bigint;
  downloadKbps: number;
  uploadKbps: number;
  dataCapBytes: bigint;
  validityDays: number;
}

/**
 * Read the operator's branding out of their settings.
 *
 * The settings are a JSON document, so every field is read defensively: a
 * hand-edited settings row must not be able to take the portal down.
 */
export async function hotspotBranding(tenantId: string): Promise<HotspotBranding> {
  const row = await withTenant(tenantId, (tx) =>
    tx.tenantSettings.findUnique({
      where: { tenantId_section: { tenantId, section: "hotspot" } },
      select: { data: true },
    }),
  );

  const data = (row?.data ?? {}) as Record<string, unknown>;
  const text = (key: string, fallback: string): string => {
    const value = data[key];
    return typeof value === "string" && value.trim() ? value.trim() : fallback;
  };

  return {
    portalTitle: text("portalTitle", DEFAULT_BRANDING.portalTitle),
    tagline: text("tagline", DEFAULT_BRANDING.tagline),
    logoUrl: text("logoUrl", "") || null,
    accent: text("accent", DEFAULT_BRANDING.accent),
    supportPhone: text("supportPhone", "") || null,
    supportEmail: text("supportEmail", "") || null,
    showPackages:
      typeof data.showPackages === "boolean"
        ? data.showPackages
        : DEFAULT_BRANDING.showPackages,
  };
}

/** The packages the portal offers. */
export async function hotspotPackages(
  tenantId: string,
): Promise<HotspotPackage[]> {
  return withTenant(tenantId, (tx) =>
    tx.plan.findMany({
      where: { tenantId, isActive: true, isHotspot: true },
      select: {
        id: true,
        name: true,
        description: true,
        priceMinor: true,
        downloadKbps: true,
        uploadKbps: true,
        dataCapBytes: true,
        validityDays: true,
      },
      orderBy: { priceMinor: "asc" },
    }),
  );
}

/** Where the portal lives, for this deployment. */
export function portalOrigin(): string {
  // Not a `?? "http://localhost:3000"`. The portal URL is the address a
  // customer's router redirects to, so a wrong value here sends real
  // customers to a machine that is not serving them. In production a
  // missing APP_URL is an error; see lib/app-url.ts.
  return appUrl();
}

/** The URL of the operator's portal. */
export function portalUrl(tenantSlug: string): string {
  return `${portalOrigin()}/hotspot/${tenantSlug}`;
}

/**
 * The portal's address, or null when this deployment has no public address.
 *
 * The payment path throws when APP_URL is missing — see lib/app-url.ts —
 * because a payment sent to the wrong address is money that moves and never
 * settles. A console page is not that: it is a page that SHOWS an address
 * and copies it to a router. When there is no address to show, the honest
 * answer is "there is none yet", and the page says so instead of failing.
 */
export function portalUrlOrNull(tenantSlug: string): string | null {
  const origin = appUrlOrNull();
  if (!origin) return null;
  return `${origin}/hotspot/${tenantSlug}`;
}

/**
 * The value the operator puts on the router.
 *
 * MikroKit redirects the customer's browser to `http-server` and appends
 * "/login" to it, so the platform's own login route has to sit at that
 * path. The value is therefore the portal URL, and the router turns it into
 * `<portal url>/login?dst=...`.
 */
export function portalHttpServer(tenantSlug: string): string {
  return portalUrl(tenantSlug);
}

/** The hostname of the portal, for the walled garden. */
export function portalHost(): string {
  try {
    return new URL(portalOrigin()).host;
  } catch {
    return "localhost";
  }
}

/**
 * A radius username for a hotspot customer.
 *
 * Derived from the phone number, so the same handset always gets the same
 * account and coming back is a lookup rather than a new signup.
 */
export function hotspotUsername(phone: string): string {
  const digits = normalisePhone(phone).replace(/\D/g, "");
  return `hs${digits.slice(-9)}`;
}

/** The customer row for a phone number on this operator's account. */
export async function findCustomerByPhone(
  tenantId: string,
  phone: string,
): Promise<{ id: string; accountNumber: string; fullName: string; phone: string | null } | null> {
  const customers = await withTenant(tenantId, (tx) =>
    tx.customer.findMany({
      where: { tenantId },
      select: { id: true, accountNumber: true, fullName: true, phone: true },
    }),
  );
  const wanted = normalisePhone(phone);
  if (!wanted) return null;
  return (
    customers.find((c) => c.phone && samePhone(c.phone, wanted)) ?? null
  );
}

/** What a customer gets back when the platform puts them online. */
export interface HotspotAccess {
  /** The username they log in with. */
  username: string;
  /** The password. Shown once. */
  password: string;
  /** The package they are on. */
  planName: string;
  /** When the access runs out. */
  expiresAt: Date;
  /** The subscription behind it. */
  subscriptionId: string;
  /** The customer. */
  customerId: string;
  /** The router account was written. */
  router: { ok: boolean; error?: string };
}

/**
 * Write the hotspot account onto the operator's routers.
 *
 * The router is the thing that actually lets somebody online, so the
 * account has to be on it. A router that cannot be reached is reported and
 * not fatal: the sale has already been made, and the platform's records are
 * right whether or not the router answered.
 */
export async function writeHotspotAccount(
  tenantId: string,
  accessType: "hotspot" | "pppoe",
  username: string,
  password: string,
  limits: { limitUp: string; limitDown: string },
  routerId?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const routers = routerId
    ? await resolveRouter(tenantId, routerId).then((r) =>
        r.ok
          ? [
              {
                id: r.router.id,
                host: r.router.host,
                username: r.router.username,
                password: r.router.password,
              },
            ]
          : [],
      )
    : await withTenant(tenantId, (tx) =>
        tx.nasDevice.findMany({
          where: { tenantId, isActive: true },
          select: {
            id: true,
            nasName: true,
            ipAddress: true,
            routerUsername: true,
            routerPassword: true,
          },
        }),
      ).then((rows) =>
        rows.map((row) => ({
          id: row.id,
          host: row.ipAddress ?? row.nasName,
          username: row.routerUsername ?? process.env.ROUTEROS_USER ?? "admin",
          password: row.routerPassword
            ? readCredential(tenantId, "router_password", row.routerPassword)
            : (process.env.ROUTEROS_PASSWORD ?? ""),
        })),
      );

  if (routers.length === 0) {
    return { ok: false, error: "no router is registered for this operator" };
  }

  let lastError: string | null = null;

  for (const router of routers) {
    const usernameForRouter = router.username;
    const passwordForRouter = router.password;
    if (!passwordForRouter) {
      lastError = "the RouterOS password for this router is not set";
      continue;
    }

    const client = new RouterOsClient({
      host: router.host,
      username: usernameForRouter,
      password: passwordForRouter,
      timeoutMs: 8000,
    });

    try {
      await client.login();
      const path =
        accessType === "hotspot" ? "/ip/hotspot/user" : "/ppp/secret";
      const existing = await client.command([path + "/print"]);
      const row = existing.find((candidate) => candidate["name"] === username);

      if (!row) {
        if (accessType === "hotspot") {
          await client.addHotspotUser({
            name: username,
            password,
            limitUp: limits.limitUp,
            limitDown: limits.limitDown,
          });
        } else {
          await client.addPppSecret({ name: username, password });
        }
      } else {
        if (!row[".id"]) {
          throw new Error("the existing router account has no record id");
        }
        const words = [
          path + "/set",
          "=.id=" + row[".id"],
          "=password=" + password,
          "=disabled=no",
        ];
        if (accessType === "hotspot") {
          words.push("=limit-up=" + limits.limitUp);
          words.push("=limit-down=" + limits.limitDown);
        }
        await client.command(words);
      }
      return { ok: true };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      client.close();
    }
  }

  return { ok: false, error: lastError ?? "the router refused the account" };
}

/**
 * Give a customer access, from a package they paid for.
 *
 * The customer and the subscription are created in the platform's books,
 * the account is written onto the router, and the credentials are handed
 * back. The credentials are stored encrypted, so this is the only time
 * they are readable.
 */
/** What granting access can produce. An explicit union, with a discriminant. */
type GrantOutcome =
  | { ok: false; error: string }
  | {
      ok: true;
      plan: {
        id: string;
        name: string;
        priceMinor: bigint;
        downloadKbps: number;
        uploadKbps: number;
        dataCapBytes: bigint;
      };
      customer: { id: string; accountNumber: string; fullName: string };
      subscription: { id: string };
      expiry: Date;
    };

export async function grantHotspotAccess(options: {
  tenantId: string;
  phone: string;
  fullName?: string;
  planId: string;
  routerId?: string | null;
  /** The account name, for a voucher. Derived from the code when absent. */
  username?: string;
  validityHours?: number;
}): Promise<GrantOutcome | HotspotAccess> {
  const { tenantId, phone, planId } = options;
  const digits = normalisePhone(phone).replace(/\D/g, "");
  if (digits.length < 9) {
    return { ok: false, error: "that phone number is not complete" };
  }

  const username = options.username ?? hotspotUsername(phone);
  const password = generateRadiusPassword();
  const now = new Date();

  const result = await withTenant(
    tenantId,
    async (tx): Promise<GrantOutcome> => {
    const plan = await tx.plan.findFirst({
      where: { id: planId, tenantId, isActive: true },
      select: {
        id: true,
        name: true,
        priceMinor: true,
        downloadKbps: true,
        uploadKbps: true,
        dataCapBytes: true,
        validityDays: true,
      },
    });
    if (!plan) return { ok: false, error: "that package is not available" };

    let customer = await tx.customer.findFirst({
      where: { tenantId, accountNumber: `hs-${digits}` },
      select: { id: true, accountNumber: true, fullName: true },
    });

    if (!customer) {
      customer = await tx.customer.create({
        data: {
          tenantId,
          accountNumber: `hs-${digits}`,
          fullName: options.fullName?.trim() || `Hotspot ${digits.slice(-4)}`,
          phone: `254${digits.slice(-9)}`,
          status: "active",
        },
        select: { id: true, accountNumber: true, fullName: true },
      });
    }

    // A hotspot packet is a day, not a month. The period is anchored on the
    // purchase so the expiry is exactly what was sold.
    const expiry = options.validityHours !== undefined
      ? new Date(now.getTime() + options.validityHours * 60 * 60 * 1000)
      : hotspotAccessPeriod(now, plan.validityDays).end;

    const subscription = await tx.subscription.create({
      data: {
        tenantId,
        customerId: customer.id,
        planId: plan.id,
        status: "active",
        cycleAnchor: now,
        currentPeriodStart: now,
        currentPeriodEnd: expiry,
        radiusUsername: username,
        radiusPassword: encryptCredential(tenantId, "radius_password", password),
        accessType: "hotspot",
        connectionType: "hotspot",
        autoRenew: false,
        isTrial: false,
      },
      select: { id: true },
    });

    // The provisioning job writes the subscriber into FreeRADIUS, so a
    // router that authenticates through RADIUS knows about them too.
    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: { subscriptionId: subscription.id },
        idempotencyKey: `provision:${subscription.id}`,
        tenantId,
      },
    });

    return { ok: true, plan, customer, subscription, expiry };
    },
  );

  if (!result.ok) return result;

  const limits = limitForPlan(result.plan.downloadKbps, result.plan.uploadKbps);
  const router = await writeHotspotAccount(
    tenantId,
    "hotspot",
    username,
    password,
    limits,
    options.routerId ?? null,
  );

  return {
    username,
    password,
    planName: result.plan.name,
    expiresAt: result.expiry,
    subscriptionId: result.subscription.id,
    customerId: result.customer.id,
    router,
  };
}

/**
 * Put a customer back on their package.
 *
 * THE QUESTION THIS ANSWERS
 *
 * Somebody paid, their access was cut, and they have a phone number and
 * nothing else. They type the number into the portal and the platform has
 * to work out three things:
 *
 *   1. Is this handset one of ours?
 *   2. Did they pay?
 *   3. Can their service be turned back on right now?
 *
 * The payment check is the one that matters. Access is restored against a
 * payment that landed, not against a promise to pay — otherwise the restore
 * button is a way to get free internet.
 */
export async function restoreHotspotAccess(options: {
  tenantId: string;
  phone: string;
  routerId?: string | null;
}): Promise<
  | (HotspotAccess & { restored: true; paymentReference: string | null })
  | { error: string }
> {
  const { tenantId, phone } = options;
  const customer = await findCustomerByPhone(tenantId, phone);
  if (!customer) {
    return { error: "we do not have an account for that number" };
  }

  const context = await withTenant(tenantId, async (tx) => {
    // The payment. A settled payment, for this customer, most recent first.
    const payment = await tx.paymentIntent.findFirst({
      where: {
        tenantId,
        customerId: customer.id,
        status: "success",
        subscription: { is: { accessType: "hotspot" } },
      },
      orderBy: { settledAt: "desc" },
      select: {
        id: true,
        amountMinor: true,
        settledAt: true,
        mpesaReceiptNumber: true,
        subscriptionId: true,
      },
    });

    const subscription = payment?.subscriptionId
      ? await tx.subscription.findFirst({
          where: {
            id: payment.subscriptionId,
            tenantId,
            customerId: customer.id,
            accessType: "hotspot",
          },
          select: {
            id: true,
            status: true,
            radiusUsername: true,
            radiusPassword: true,
            currentPeriodEnd: true,
            plan: { select: { name: true, downloadKbps: true, uploadKbps: true } },
          },
        })
      : null;

    return { payment, subscription };
  });

  if (!context.subscription) {
    return { error: "there is no service on that number yet" };
  }
  if (!context.payment) {
    return { error: "no payment has been received for that number yet" };
  }
  if (context.subscription.currentPeriodEnd.getTime() <= Date.now()) {
    return { error: "that package has expired — buy a new packet to connect" };
  }

  // The service is turned back on, and a fresh password is issued, because
  // the old one may be in the hands of somebody else by now.
  const password = generateRadiusPassword();

  await withTenant(tenantId, async (tx) => {
    await tx.subscription.update({
      where: { id: context.subscription!.id },
      data: {
        status: "active",
        endedAt: null,
        radiusPassword: encryptCredential(tenantId, "radius_password", password),
      },
    });

    await tx.jobQueue.create({
      data: {
        id: crypto.randomUUID(),
        kind: "provision_subscription",
        payload: { subscriptionId: context.subscription!.id },
        idempotencyKey: `provision:${context.subscription!.id}:restore:${Date.now()}`,
        tenantId,
      },
    });
  });

  const limits = limitForPlan(
    context.subscription.plan.downloadKbps,
    context.subscription.plan.uploadKbps,
  );
  const router = await writeHotspotAccount(
    tenantId,
    "hotspot",
    context.subscription.radiusUsername,
    password,
    limits,
    options.routerId ?? null,
  );

  return {
    restored: true,
    username: context.subscription.radiusUsername,
    password,
    planName: context.subscription.plan.name,
    expiresAt: context.subscription.currentPeriodEnd,
    subscriptionId: context.subscription.id,
    customerId: customer.id,
    router,
    paymentReference: context.payment.mpesaReceiptNumber ?? null,
  };
}

/**
 * The account name a voucher code gets on the router.
 *
 * Re-exported so the portal and the counter agree on it without either of
 * them importing the other.
 */
export { voucherAccountName };

/**
 * A short random token, for a session cookie that does not need to be
 * readable by the server.
 */
export function portalToken(): string {
  return randomBytes(16).toString("hex");
}

/**
 * The operator behind a portal URL.
 *
 * The slug is the operator's own, so the portal at /hotspot/westlands is
 * Westlands' and nobody else's. The lookup is on the tenant table, which
 * carries no tenant policy because a tenant is not tenant-scoped.
 */
export async function resolveHotspotTenant(
  slug: string,
): Promise<{ id: string; name: string; slug: string } | null> {
  const cleaned = slug.trim().toLowerCase();
  if (!cleaned) return null;

  // The tenants table carries no tenant policy — a tenant is not itself
  // tenant-scoped — so this read is not under the isolation rules and does
  // not need a tenant context.
  const { getPrisma } = await import("@/lib/db");
  const tenant = await getPrisma().tenant.findFirst({
    where: { slug: cleaned },
    select: { id: true, name: true, slug: true },
  });
  return tenant ?? null;
}

/**
 * The operator whose router is at this address.
 *
 * MikroTik redirects the customer to the portal and leaves the address of
 * the router in the URL, so an operator who points their hotspot at the
 * bare domain is still identified: the platform looks the router up and
 * knows whose network the customer is standing in.
 */
export async function resolveHotspotTenantByRouterHost(
  host: string,
): Promise<{ id: string; name: string; slug: string } | null> {
  const cleaned = host.trim().toLowerCase();
  if (!cleaned) return null;

  const { getPrisma } = await import("@/lib/db");
  const device = await getPrisma().nasDevice.findFirst({
    where: { OR: [{ ipAddress: cleaned }, { nasName: cleaned }] },
    select: { tenant: { select: { id: true, name: true, slug: true } } },
  });
  return device?.tenant ?? null;
}

/**
 * The details behind a grant, for the page that shows the customer their
 * credentials.
 *
 * The password is read back out of the platform's store, which is the only
 * place it can be read from. It is never returned by an API.
 */
export async function hotspotGrantDetails(grant: {
  tenantId: string;
  customerId: string;
  subscriptionId: string;
  username: string;
  expiresAt: number;
}): Promise<{
  username: string;
  password: string;
  planName: string;
  expiresAt: Date;
} | null> {
  const row = await withTenant(grant.tenantId, (tx) =>
    tx.subscription.findFirst({
      where: {
        id: grant.subscriptionId,
        tenantId: grant.tenantId,
        customerId: grant.customerId,
      },
      select: {
        radiusUsername: true,
        radiusPassword: true,
        currentPeriodEnd: true,
        plan: { select: { name: true } },
      },
    }),
  );

  if (!row) return null;

  const password = row.radiusPassword
    ? readCredential(grant.tenantId, "radius_password", row.radiusPassword)
    : null;
  if (!password) return null;

  return {
    username: row.radiusUsername,
    password,
    planName: row.plan.name,
    expiresAt: row.currentPeriodEnd,
  };
}

/**
 * The router's login endpoint, from the URL MikroTik sent.
 *
 * MikroTik's "link-login" is the access point's own login address with a
 * trailing question mark, e.g. "http://192.168.88.1/login?". The question
 * mark is dropped: it belongs to the parameters MikroTik is about to add.
 *
 * The portal hands the customer back to this address with their credentials
 * filled in, which is how they end up with a real session on the wifi.
 */
export function routerLoginUrl(params: URLSearchParams): string | null {
  const raw = params.get("link-login");
  if (!raw) return null;
  const trimmed = raw.replace(/\?+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return trimmed;
}

/** Where the customer was trying to go. */
export function destination(params: URLSearchParams): string | null {
  const dst = params.get("dst");
  if (!dst) return null;
  try {
    // MikroTik sends the destination base64 encoded.
    const decoded = atob(dst);
    return /^https?:\/\//i.test(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Redeem a voucher code.
 *
 * A customer bought a code at the counter and is standing there with it.
 * They type the code, and the platform does the rest: the account is
 * created, the router is written to, and the credentials come back so the
 * phone can log in.
 *
 * The voucher is marked used in the same transaction that creates the
 * subscription, so a code cannot be redeemed twice even if the router
 * write that follows fails — the sale happened, and the platform's record
 * of it is right.
 *
 * THE PHONE NUMBER IS OPTIONAL HERE
 *
 * The portal asks for one thing: a code or a number. A customer with a
 * code and no phone number is a customer at the counter who wants to be
 * online, and refusing them over a phone number they were never asked for
 * is a refusal that helps nobody. The account is created without one, and
 * the operator can fill it in later.
 */
export async function redeemVoucherAccess(options: {
  tenantId: string;
  code: string;
  phone?: string | null;
  fullName?: string | null;
  routerId?: string | null;
}): Promise<
  | {
      ok: true;
      username: string;
      password: string;
      planName: string;
      expiresAt: Date;
      customerId: string;
      subscriptionId: string;
      router: unknown;
    }
  | { ok: false; error: string; reason: string }
> {
  const { tenantId, code } = options;
  const normalised = normaliseVoucherCode(code);

  const phone = options.phone ? normalisePhone(options.phone) : "";

  const found = await withTenant(tenantId, (tx) =>
    tx.voucher.findMany({
      where: { tenantId },
      include: { plan: true },
    }),
  ).then((rows) =>
    rows.find((v) => normaliseVoucherCode(v.code) === normalised) ?? null,
  );

  if (!found) {
    return {
      ok: false,
      error: "there is no voucher with that code",
      reason: "unknown_code",
    };
  }
  if (found.status !== "unused") {
    return {
      ok: false,
      error: `that voucher has already been ${found.status}`,
      reason: "used_code",
    };
  }
  if (found.expiresAt.getTime() < Date.now()) {
    return {
      ok: false,
      error: "that voucher has expired",
      reason: "expired_code",
    };
  }

  const username = voucherAccountName(found.code);
  const password = generateRadiusPassword();
  const now = new Date();
  const { start, end } = found.accessType === "hotspot"
    ? hotspotAccessPeriod(now, found.plan.validityDays)
    : advancePeriod(now, "month");

  const result = await withTenant(
    tenantId,
    async (tx): Promise<
      | { ok: false; error: string; reason: string }
      | {
          ok: true;
          customer: { id: string };
          subscription: { id: string; currentPeriodEnd: Date };
          plan: {
            id: string;
            name: string;
            priceMinor: bigint;
            downloadKbps: number;
            uploadKbps: number;
            dataCapBytes: bigint;
            validityDays: number;
          };
        }
    > => {
      const existing = await tx.customer.findFirst({
        where: { tenantId, accountNumber: `voucher-${normalised}` },
        select: { id: true },
      });
      if (existing) {
        return {
          ok: false,
          error: "that voucher has already been redeemed",
          reason: "used_code",
        };
      }

      const customer = await tx.customer.create({
        data: {
          tenantId,
          accountNumber: `voucher-${normalised}`,
          fullName:
            options.fullName?.trim() || `Voucher ${normalised.slice(-4)}`,
          phone: phone.length >= 9 ? `254${phone.slice(-9)}` : null,
          status: "active",
        },
        select: { id: true },
      });

      const subscription = await tx.subscription.create({
        data: {
          tenantId,
          customerId: customer.id,
          planId: found.planId,
          status: "active",
          cycleAnchor: now,
          currentPeriodStart: start,
          currentPeriodEnd: end,
          radiusUsername: username,
          radiusPassword: encryptCredential(
            tenantId,
            "radius_password",
            password,
          ),
          accessType: found.accessType,
          connectionType: found.accessType === "hotspot" ? "hotspot" : null,
          autoRenew: false,
        },
        select: { id: true, currentPeriodEnd: true },
      });

      await tx.voucher.update({
        where: { id: found.id },
        data: {
          status: "active",
          usedAt: now,
          usedById: customer.id,
          radiusUsername: username,
        },
      });

      await tx.jobQueue.create({
        data: {
          id: crypto.randomUUID(),
          kind: "provision_subscription",
          payload: { subscriptionId: subscription.id },
          idempotencyKey: `provision:${subscription.id}`,
          tenantId,
        },
      });

      // The sale, in the log.
      //
      // There is no staff member here — a customer on a phone redeemed a
      // code — so the row is written as the system's own action, with the
      // customer in the payload. It is the same transaction as the sale,
      // so the two cannot disagree.
      await writeAudit(
        tx,
        systemContext(tenantId),
        "voucher.redeemed",
        "voucher",
        found.id,
        {
          after: {
            planId: found.planId,
            planName: found.plan.name,
            customerId: customer.id,
            subscriptionId: subscription.id,
            phone: phone.length >= 9 ? `254${phone.slice(-9)}` : null,
            priceMinor: found.priceMinor.toString(),
          },
        },
      );

      return { ok: true, customer, subscription, plan: found.plan };
    },
  );

  if (!result.ok) {
    return { ok: false, error: result.error, reason: result.reason };
  }

  // The router account, outside the transaction on purpose: a router that
  // cannot be reached must not roll back a sale that has already been made.
  const limits = limitForPlan(
    result.plan.downloadKbps,
    result.plan.uploadKbps,
  );
  const router = await writeHotspotAccount(
    tenantId,
    found.accessType as "hotspot" | "pppoe",
    username,
    password,
    limits,
    options.routerId ?? null,
  );

  return {
    ok: true,
    username,
    password,
    planName: result.plan.name,
    expiresAt: result.subscription.currentPeriodEnd,
    customerId: result.customer.id,
    subscriptionId: result.subscription.id,
    router,
  };
}
