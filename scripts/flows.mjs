/**
 * The three things a prospect does in the first hour, exercised against a
 * running server:
 *
 *   1. create a PPPoE subscriber and find out how long it took
 *   2. sell a hotspot voucher and have a customer redeem it on the portal
 *   3. set the portal branding and put a package on the shelf
 *
 * Plus the guard rails: the discovery sweep refuses to leave the private
 * ranges, and the portal refuses a code that was never sold.
 *
 *   node scripts/flows.mjs            # against http://127.0.0.1:3000
 */

const B = process.env.FLOW_BASE_URL ?? "http://127.0.0.1:3000";
const EMAIL = process.env.FLOW_EMAIL ?? "admin@demo.co.ke";
const PASSWORD = process.env.FLOW_PASSWORD ?? "demo1234";
const TENANT = process.env.FLOW_TENANT ?? "demo-isp";

const fail = [];
const check = (ok, label, extra = "") => {
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
  if (!ok) fail.push(label);
};

let cookie = "";

async function api(path, { method = "GET", body, form, headers = {} } = {}) {
  let payload;
  let extra = {};
  if (form) {
    payload = new URLSearchParams(form);
    extra = { "content-type": "application/x-www-form-urlencoded" };
  } else if (body) {
    payload = JSON.stringify(body);
    extra = { "content-type": "application/json" };
  }
  const res = await fetch(B + path, {
    method,
    headers: { ...extra, ...(cookie ? { cookie } : {}), ...headers },
    body: payload,
    redirect: "manual",
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  for (const c of setCookie) {
    const pair = c.split(";")[0];
    if (pair.startsWith("tenvik") || pair.includes("session") || pair.includes("=")) {
      cookie = cookie ? `${cookie}; ${pair}` : pair;
    }
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: res.status, json, headers: res.headers };
}

// ---------------------------------------------------------------- login
console.log("\n1. Sign in");
{
  const r = await api("/api/auth/login", {
    method: "POST",
    form: { email: EMAIL, password: PASSWORD },
  });
  check([200, 302, 307].includes(r.status), "operator signs in", `status ${r.status}`);
  const me = await api("/api/auth/me");
  check(me.status === 200, "session is live", `status ${me.status}`);
}

// ------------------------------------------------------- create a subscriber
console.log("\n2. Create a PPPoE subscriber");
let subscriber = null;
{
  const sites = await api("/api/sites");
  const siteId = sites.json?.sites?.[0]?.id ?? sites.json?.[0]?.id ?? null;
  const routers = await api("/api/network/devices");
  const nasDeviceId = routers.json?.devices?.[0]?.id ?? null;

  const plans = await api("/api/plans");
  const planList = plans.json?.plans ?? plans.json ?? [];
  const plan = planList.find((p) => !p.isHotspot) ?? planList[0];

  const t0 = Date.now();
  const r = await api("/api/subscribers", {
    method: "POST",
    form: {
      fullName: "Flow Test Customer",
      phone: "254700112233",
      email: "flowtest@demo.co.ke",
      planId: plan.id,
      siteId: siteId ?? "",
      connectionType: "fiber",
      accessType: "pppoe",
      nasDeviceId: nasDeviceId ?? "",
    },
  });
  const wall = Date.now() - t0;
  check([200, 201].includes(r.status), "subscriber created", `status ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  check(typeof r.json?.durationMs === "number", "the response says how long it took", `${r.json?.durationMs}ms (wall ${wall}ms)`);
  check(r.json?.durationMs < 5000, "creation is fast enough to feel instant", `${r.json?.durationMs}ms`);
  subscriber = r.json;
  check(!!r.json?.radiusUsername && !!r.json?.radiusPassword, "credentials come back for the operator to hand over");
  check(!!r.json?.accountNumber?.startsWith("ACC-"), "the account number is made for the operator", r.json?.accountNumber);

  // Read the new subscription back and check the two things the operator
  // chose that used to be impossible to set.
  const list = await api("/api/subscribers?limit=200");
  const rows = list.json?.subscriptions ?? list.json ?? [];
  const mine = rows.find((s) => s.radiusUsername === r.json?.radiusUsername);
  check(!!mine, "the new subscription is on the operator's list");
  check(mine?.siteId === siteId, "the subscriber carries the site", `${mine?.siteId} vs ${siteId}`);
  check(mine?.connectionType === "fiber", "the subscriber carries the connection type", mine?.connectionType);
  check(mine?.accessType === "pppoe", "the subscriber carries the access type", mine?.accessType);
}

// ------------------------------------------------------ sell a voucher
console.log("\n3. Sell a hotspot voucher");
let voucherCode = null;
{
  const plans = await api("/api/plans");
  const list = plans.json?.plans ?? plans.json ?? [];
  const plan = list.find((p) => p.isHotspot) ?? list[0];
  check(!!plan?.id, "there is a package on the shelf", plan?.name);

  const r = await api("/api/vouchers", {
    method: "POST",
    body: { planId: plan.id, quantity: 1, validityDays: 1, accessType: "hotspot" },
  });
  check(r.status === 200, "voucher made", `status ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const codes = r.json?.codes ?? r.json?.vouchers?.map((v) => v.code) ?? [];
  voucherCode = codes[0] ?? null;
  check(!!voucherCode, "the code comes back once, for selling", String(voucherCode));
}

// ------------------------------------------------------ redeem on the portal
console.log("\n4. A customer redeems it on the portal");
{
  const bad = await api(`/api/hotspot/${TENANT}/redeem`, {
    method: "POST",
    body: { code: "NOPE-NOT-A-CODE", phone: "0700112233" },
  });
  check(bad.status === 400, "a code that was never sold is refused", `status ${bad.status}`);

  const r = await api(`/api/hotspot/${TENANT}/redeem`, {
    method: "POST",
    body: { code: voucherCode, phone: "0700112233", fullName: "Flow Test Customer" },
  });
  check(r.status === 200, "the code works", `status ${r.status} ${JSON.stringify(r.json).slice(0, 220)}`);
  check(!!r.json?.username && !!r.json?.password, "the customer gets login details straight away");
  check(r.json?.expiresAt || r.json?.validUntil, "the customer is told when it runs out");

  const again = await api(`/api/hotspot/${TENANT}/redeem`, {
    method: "POST",
    body: { code: voucherCode, phone: "0700112233" },
  });
  check(again.status >= 400, "the same code cannot be sold twice", `status ${again.status}`);
}

// ------------------------------------------------------- portal settings
console.log("\n5. Portal branding and the shelf");
{
  const r = await api("/api/settings", {
    method: "POST",
    body: {
      section: "hotspot",
      values: {
        portalTitle: "Demo Wifi",
        tagline: "Fast, cheap, and it just works",
        accent: "#2E9E82",
        showPackages: true,
      },
    },
  });
  check(r.status === 200, "branding saved", `status ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  const portal = await fetch(`${B}/hotspot/${TENANT}`);
  const html = await portal.text();
  check(html.includes("Demo Wifi"), "the portal shows the operator's name");
  check(html.includes("Fast, cheap"), "the portal shows the operator's tagline");
  // The page title may name the operator — it is their door. What must not
  // appear is the platform's own name in the body the customer reads.
  const body = html.replace(/<title>[\s\S]*?<\/title>/gi, "").replace(/<meta[^>]*>/gi, "");
  check(!body.includes("Demo Broadband Ltd"), "the page body does not leak the operator's legal name");
  check(!/Tenvik/.test(body.replace(/<\/script>/g, "")), "the customer does not see the platform's name");
}

// ------------------------------------------------------ discovery guard rails
console.log("\n6. The router sweep stays inside the building");
{
  const pub = await api("/api/network/discover", {
    method: "POST",
    body: { cidr: "8.8.8.0/24" },
  });
  check(pub.status === 400, "a public range is refused", `status ${pub.status} ${JSON.stringify(pub.json).slice(0, 140)}`);

  const pub2 = await api("/api/network/discover", {
    method: "POST",
    body: { cidr: "10.0.0.0/8" },
  });
  check(pub2.status === 400, "an oversized range is refused", `status ${pub2.status}`);

  const priv = await api("/api/network/discover", {
    method: "POST",
    body: { cidr: "192.168.88.0/24" },
  });
  check(priv.status === 200, "a private range is accepted", `status ${priv.status}`);
}

console.log(
  fail.length === 0
    ? "\nAll flows passed."
    : `\n${fail.length} failed: ${fail.join(", ")}`,
);
process.exit(fail.length === 0 ? 0 : 1);
