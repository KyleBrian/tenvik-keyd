import assert from "node:assert/strict";

const base = new URL(process.env.TENVIK_SMOKE_URL ?? "https://v0-tenvikisup.vercel.app");
async function request(path, init = {}) {
  return fetch(new URL(path, base), {
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
    ...init,
  });
}

function setCookieHeaders(headers) {
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie().join("\n");
  }
  return headers.get("set-cookie") ?? "";
}

function assertRedirect(response, label) {
  assert.ok(
    [302, 303, 307, 308].includes(response.status),
    `${label} should redirect; received HTTP ${response.status}`,
  );
  const location = response.headers.get("location");
  assert.ok(location, `${label} did not return a Location header`);
  return new URL(location, base);
}

const home = await request("/");
assert.equal(home.status, 200, "Production homepage must return HTTP 200");
assert.match(home.headers.get("content-type") ?? "", /text\/html/i);
console.log("PASS production homepage");

const login = await request("/login");
assert.equal(login.status, 200, "Production operator login page must return HTTP 200");
assert.match(await login.text(), /Sign in to Tenvik/i);
console.log("PASS operator login page");

const noSession = await request("/api/auth/session/refresh", {
  method: "POST",
  headers: {
    Origin: base.origin,
    "Sec-Fetch-Site": "same-origin",
    "x-tenvik-session-refresh": "1",
  },
});
assert.equal(noSession.status, 204, "A missing session must be a quiet no-op");
console.log("PASS unauthenticated session refresh");

const invalidSession = await request("/api/auth/session/refresh", {
  method: "POST",
  headers: {
    Origin: base.origin,
    "Sec-Fetch-Site": "same-origin",
    Cookie: "isp_session=invalid-production-smoke-token",
    "x-tenvik-session-refresh": "1",
  },
});
assert.equal(invalidSession.status, 401, "An invalid session must be rejected");
assert.match(
  setCookieHeaders(invalidSession.headers),
  /isp_session=;/,
  "An invalid session cookie must be cleared",
);
console.log("PASS stale session rejection and cookie clearing");

const crossOrigin = await request("/api/auth/session/refresh", {
  method: "POST",
  headers: {
    Origin: "https://attacker.invalid",
    "Sec-Fetch-Site": "cross-site",
    "x-tenvik-session-refresh": "1",
  },
});
assert.equal(crossOrigin.status, 403, "Cross-origin renewal must be rejected");
console.log("PASS cross-origin renewal rejection");

const logout = await request("/api/auth/logout", { method: "POST" });
const logoutLocation = assertRedirect(logout, "Local logout");
assert.equal(logoutLocation.pathname, "/login");
assert.equal(logoutLocation.searchParams.get("signed_out"), "1");
assert.match(setCookieHeaders(logout.headers), /isp_session=;/);
assert.match(logout.headers.get("set-cookie") ?? "", /tenvik_org=;/);
console.log("PASS local logout stays in Tenvik and clears both cookies");

const accountSwitch = await request("/api/auth/account-switch");
const accountSwitchLocation = assertRedirect(accountSwitch, "Account switch");
assert.equal(accountSwitchLocation.searchParams.get("prompt"), "login");
assert.equal(accountSwitchLocation.searchParams.get("max_age"), "0");
console.log("PASS explicit account switch requires fresh authentication");

const challenge = "A".repeat(43);
const state = "S".repeat(43);
const nativeSignup = await request(
  `/api/auth/native/start?platform=android&challenge=${challenge}&state=${state}&screen_hint=signup`,
);
const nativeSignupLocation = assertRedirect(nativeSignup, "Native signup");
assert.equal(nativeSignupLocation.searchParams.get("screen_hint"), "signup");
console.log("PASS Android native signup PKCE handoff");

const nativeAccountSwitch = await request(
  `/api/auth/native/start?platform=desktop&challenge=${challenge}&state=${state}&prompt=login`,
);
const nativeAccountSwitchLocation = assertRedirect(
  nativeAccountSwitch,
  "Native account switch",
);
assert.equal(nativeAccountSwitchLocation.searchParams.get("prompt"), "login");
assert.equal(nativeAccountSwitchLocation.searchParams.get("max_age"), "0");
console.log("PASS desktop native account-switch PKCE handoff");

console.log(`Production smoke passed for ${base.origin}`);
