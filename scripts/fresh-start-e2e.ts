/**
 * The start-over test.
 *
 * A new operator lands on the setup page with an empty organisation. This
 * script walks that operator's first hour against a running instance:
 *
 *   seed   create a disposable organisation, its administrator and a
 *          session cookie, a site, and a package
 *   run    sign in with that cookie and go through the setup page, the
 *          router setup guide, router adoption, connector enrolment and
 *          the first subscriber, exactly as the browser would
 *   reset  remove the disposable organisations and identities
 *
 * It writes through the same HTTP endpoints the pages call, so a pass means
 * the pages' own contracts hold, not that a helper agreed with itself.
 *
 * WHAT IT NEEDS
 *
 *   DATABASE_URL or POSTGRES_PRISMA_URL   the instance's database
 *   APP_ENCRYPTION_KEY                    the instance's key
 *   FRESH_START_BASE_URL                  where the app is running
 *
 * and, for the router steps, a MikroTik the app can reach:
 *
 *   FRESH_START_ROUTER_HOST               default 192.168.50.1
 *   ROUTEROS_USER / ROUTEROS_PASSWORD     credentials for that router
 *   FRESH_START_RADIUS_IP                 default 127.0.0.1
 *
 * Example:
 *   pnpm exec tsx scripts/fresh-start-e2e.ts seed --label demo1
 *   pnpm exec tsx scripts/fresh-start-e2e.ts run --label demo1
 *   pnpm exec tsx scripts/fresh-start-e2e.ts reset --label demo1
 *
 * The script refuses to touch a production database unless the operator
 * passes --allow-production, and it only ever deletes organisations whose
 * slug starts with `fresh-start-`.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { withIdentity, withTenant } from "../lib/db";
import { createOrganisation } from "../lib/organisations";
import { loadEnv } from "./load-env.mjs";

loadEnv({ root: process.cwd() });

const prisma = new PrismaClient();
const PREFIX = "fresh-start-";
const STATE_DIR = join(process.cwd(), ".fresh-start");

type Args = {
  command: "seed" | "run" | "reset" | "help";
  label: string;
  base: string | null;
  allowProduction: boolean;
};

function parseArgs(argv: string[]): Args {
  const [command = "help", ...rest] = argv;
  const flag = (name: string) => {
    const index = rest.indexOf(`--${name}`);
    return index >= 0 ? rest[index + 1] ?? null : null;
  };
  const has = (name: string) => rest.includes(`--${name}`);
  return {
    command: (["seed", "run", "reset"].includes(command)
      ? command
      : "help") as Args["command"],
    label: flag("label") ?? "run1",
    base: flag("base"),
    allowProduction: has("allow-production"),
  };
}

function slugFor(label: string): string {
  return `${PREFIX}${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "run"}`;
}

function emailFor(label: string): string {
  return `fresh-start+${slugFor(label).slice(PREFIX.length)}@tenvik.test`;
}

function fail(message: string): never {
  console.error(`FAIL  ${message}`);
  process.exit(1);
}

function guard() {
  if (process.env.NODE_ENV === "production" && !parseArgs(process.argv.slice(2)).allowProduction) {
    fail(
      "refusing to seed or reset while NODE_ENV=production. Pass --allow-production only on a database you own and mean to change.",
    );
  }
}

async function seed(args: Args) {
  guard();
  const slug = slugFor(args.label);
  const email = emailFor(args.label);
  const fullName = "Fresh Start Operator";

  const identity = await prisma.identity.upsert({
    where: { email },
    update: { fullName },
    create: { email, fullName },
    select: { id: true },
  });

  // Seed is idempotent: an existing run of the same label starts again from
  // an empty organisation rather than stacking a second one.
  const existing = await withTenantlessTenant(slug);
  if (existing) await resetTenant(existing.id);

  const created = await createOrganisation({
    identityId: identity.id,
    name: `Fresh Start ${args.label}`,
    planCode: "starter",
    planVersion: 1,
    email,
    fullName,
  });
  if (!created.ok) fail(`organisation creation failed: ${created.error}`);

  const tenantId = created.tenantId;

  const staff = await withTenant(tenantId, (tx) =>
    tx.staffUser.findFirst({
      where: { tenantId, identityId: identity.id, status: "active" },
      select: { id: true },
    }),
  );
  if (!staff) fail("the new organisation has no administrator staff row");

  const site = await withTenant(tenantId, (tx) =>
    tx.site.create({
      data: {
        tenantId,
        name: "Fresh Start Site",
        code: `FS-${args.label.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 8) || "RUN"}`,
      },
      select: { id: true },
    }),
  );

  await withTenant(tenantId, (tx) =>
    tx.plan.create({
      data: {
        tenantId,
        name: "Fresh Start 10Mbps",
        slug: `${slug}-10m`,
        description: "Fresh Start 10Mbps",
        priceMinor: 250000n,
        downloadKbps: 10000,
        uploadKbps: 10000,
        dataCapBytes: 0n,
        fairUseEnabled: false,
        fairUseAccess: "both",
        fairUseAction: "monitor_only",
        radiusGroup: `${slug}-10m`,
        radiusVendor: "mikrotik",
        sessionTimeoutSeconds: 3600,
        onlineTimeLimitSeconds: 0,
        maxDevices: 1,
        hotspotDataLimitBytes: 0n,
        validityDays: 30,
        isHotspot: false,
      },
    }),
  );

  // The same shape createSession() writes: a raw token in the cookie and
  // its SHA-256 hash in the row.
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await withIdentity(identity.id, (tx) =>
    tx.session.create({
      data: {
        tokenHash,
        identityId: identity.id,
        staffUserId: staff.id,
        tenantId,
        platform: "web",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    }),
  );

  const base =
    args.base ??
    process.env.FRESH_START_BASE_URL ??
    process.env.NEXT_PUBLIC_SITE_URL ??
    "http://localhost:3000";

  mkdirSync(STATE_DIR, { recursive: true });
  const state = {
    label: args.label,
    slug,
    tenantId,
    siteId: site.id,
    identityId: identity.id,
    email,
    base,
    cookie: `isp_session=${token}`,
    createdAt: new Date().toISOString(),
  };
  writeFileSync(join(STATE_DIR, `${args.label}.json`), JSON.stringify(state, null, 2));

  console.log(`PASS  seeded ${slug}`);
  console.log(`      tenant   ${tenantId}`);
  console.log(`      site     ${site.id}`);
  console.log(`      login    ${email} (session cookie written to .fresh-start/${args.label}.json)`);
}

/** A tenant lookup with no tenant context; safe because tenants are the root. */
async function withTenantlessTenant(slug: string) {
  return prisma.tenant.findUnique({ where: { slug }, select: { id: true } });
}

async function resetTenant(tenantId: string) {
  // The tenant row cascades to its sites, routers, plans, customers,
  // subscriptions and connectors.
  await prisma.tenant.delete({ where: { id: tenantId } });
}

async function reset(args: Args) {
  guard();
  const slug = slugFor(args.label);
  const tenants = await prisma.tenant.findMany({
    where: { slug: { startsWith: PREFIX } },
    select: { id: true, slug: true },
  });
  const targets = args.label
    ? tenants.filter((tenant) => tenant.slug === slug)
    : tenants;

  if (targets.length === 0) {
    console.log("PASS  nothing to reset");
    return;
  }

  for (const tenant of targets) {
    await resetTenant(tenant.id);
    console.log(`PASS  removed ${tenant.slug}`);
  }

  const email = emailFor(args.label);
  const identities = await prisma.identity.findMany({
    where: { email: { startsWith: "fresh-start+" } },
    select: { id: true, email: true },
  });
  for (const identity of identities) {
    if (args.label && identity.email !== email) continue;
    await prisma.session.deleteMany({ where: { identityId: identity.id } });
    await prisma.identity.delete({ where: { id: identity.id } }).catch(() => {
      console.log(`      kept identity ${identity.email}: it still has records elsewhere`);
    });
  }
}

type Check = { name: string; ok: boolean; detail: string };

async function run(args: Args) {
  const path = join(STATE_DIR, `${args.label}.json`);
  let state: {
    base: string;
    siteId: string;
    cookie: string;
    label: string;
  };
  try {
    state = JSON.parse(readFileSync(path, "utf8")) as typeof state;
  } catch {
    fail(`no seed at ${path}; run "seed --label ${args.label}" first`);
  }

  const base = (args.base ?? state.base).replace(/\/$/, "");
  const checks: Check[] = [];

  async function call(
    pathname: string,
    init: RequestInit = {},
  ): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
    const response = await fetch(`${base}${pathname}`, {
      ...init,
      headers: {
        cookie: state.cookie,
        ...(init.headers ?? {}),
      },
      redirect: "manual",
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // HTML pages are expected on the page checks.
    }
    return { status: response.status, text, json: parsed };
  }

  function check(name: string, ok: boolean, detail: string) {
    checks.push({ name, ok, detail });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  }

  // 1. The setup page is reachable with a fresh session.
  const setup = await call("/dashboard/setup");
  check(
    "setup page",
    setup.status === 200 && setup.text.includes("Connect"),
    `HTTP ${setup.status}`,
  );

  // 2. The network page the setup page links to renders.
  const network = await call("/dashboard/network");
  check(
    "network page",
    network.status === 200 && network.text.includes("Find the equipment"),
    `HTTP ${network.status}`,
  );

  // 3. Adopt a router.
  const routerHost = process.env.FRESH_START_ROUTER_HOST ?? "192.168.50.1";
  const adoptForm = new FormData();
  adoptForm.set("name", "Fresh Start Router");
  adoptForm.set("siteId", state.siteId);
  adoptForm.set("nasName", routerHost);
  adoptForm.set("routerUsername", process.env.ROUTEROS_USER ?? "admin");
  adoptForm.set("routerPassword", process.env.ROUTEROS_PASSWORD ?? "");
  adoptForm.set("radiusServerIp", process.env.FRESH_START_RADIUS_IP ?? "127.0.0.1");
  adoptForm.set("coaPort", "3799");
  const adopt = await call("/api/network/devices", { method: "POST", body: adoptForm });
  const deviceId =
    adopt.status === 201 &&
    typeof (adopt.json.device as { id?: unknown } | undefined)?.id === "string"
      ? ((adopt.json.device as { id: string }).id)
      : null;
  check("router adoption", Boolean(deviceId), `HTTP ${adopt.status}`);

  if (!deviceId) {
    finish(checks);
    return;
  }

  // 4. Enrol a site connector; the code is what the desktop assistant takes.
  const enrolment = await call("/api/network/site-runtime/device-authorizations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      siteId: state.siteId,
      name: "Fresh Start connector",
      routerIds: [deviceId],
    }),
  });
  check(
    "connector enrolment code",
    enrolment.status === 201 && typeof enrolment.json.userCode === "string",
    `HTTP ${enrolment.status}`,
  );

  // 5. Create the package the first subscriber goes on.
  const planForm = new FormData();
  planForm.set("name", "Fresh Start 10Mbps");
  planForm.set("price", "2500");
  planForm.set("downloadKbps", "10000");
  planForm.set("uploadKbps", "10000");
  const plan = await call("/api/plans", { method: "POST", body: planForm });
  const planId = plan.status === 201 && typeof plan.json.id === "string" ? plan.json.id : null;
  check("first package", Boolean(planId), `HTTP ${plan.status}`);

  if (!planId) {
    finish(checks);
    return;
  }

  // 6. The first subscriber, on that package, at that site, on that router.
  const subscriberForm = new FormData();
  subscriberForm.set("fullName", "Fresh Start Subscriber");
  subscriberForm.set("planId", planId);
  subscriberForm.set("siteId", state.siteId);
  subscriberForm.set("nasDeviceId", deviceId);
  subscriberForm.set("accessType", "pppoe");
  subscriberForm.set("connectionType", "fiber");
  subscriberForm.set("authAuthority", "automatic");
  const subscriber = await call("/api/subscribers", {
    method: "POST",
    body: subscriberForm,
  });
  const subscriptionId =
    subscriber.status === 201 && typeof subscriber.json.id === "string"
      ? subscriber.json.id
      : null;
  check(
    "first subscriber",
    Boolean(subscriptionId),
    `HTTP ${subscriber.status}${subscriber.json.radiusUsername ? ` · ${String(subscriber.json.radiusUsername)}` : ""}`,
  );

  if (subscriptionId) {
    const detail = await call(`/dashboard/subscribers/${subscriptionId}`);
    check("subscriber page", detail.status === 200, `HTTP ${detail.status}`);

    const connection = await call(`/api/subscribers/${subscriptionId}/connection`);
    check(
      "live connection endpoint",
      connection.status === 200,
      `HTTP ${connection.status}`,
    );
  }

  finish(checks);
}

function finish(checks: Check[]) {
  const failed = checks.filter((check) => !check.ok);
  console.log("");
  if (failed.length > 0) {
    console.log(`${failed.length} of ${checks.length} checks failed.`);
    process.exitCode = 1;
    return;
  }
  console.log(`PASS  ${checks.length} of ${checks.length} checks passed.`);
}

function usage() {
  console.log(`fresh-start-e2e — a new operator's first hour

  seed   --label <name> [--base <url>] [--allow-production]
  run    --label <name> [--base <url>]
  reset  --label <name> [--allow-production]

Needs DATABASE_URL (or POSTGRES_PRISMA_URL), APP_ENCRYPTION_KEY and a
running app. Router steps also read FRESH_START_ROUTER_HOST, ROUTEROS_USER,
ROUTEROS_PASSWORD and FRESH_START_RADIUS_IP.`);
}

const args = parseArgs(process.argv.slice(2));

async function main() {
  if (args.command === "help") {
    usage();
    return;
  }
  if (args.command === "seed") return seed(args);
  if (args.command === "reset") return reset(args);
  return run(args);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
