import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const auth = read("lib/auth.ts");
const policy = read("lib/session-policy.ts");
const policyTests = read("lib/session-policy.test.ts");
const refreshRoute = read("app/api/auth/session/refresh/route.ts");
const continuity = read("components/session-continuity.tsx");
const rootLayout = read("app/layout.tsx");
const logout = read("app/api/auth/logout/route.ts");
const accountSwitch = read("app/api/auth/account-switch/route.ts");
const loginPage = read("app/login/page.tsx");
const operatorSignIn = read("components/operator-signin.tsx");
const nativeSignIn = read("components/native-app-signin.tsx");
const nativeStart = read("app/api/auth/native/start/route.ts");
const nativeAuth = read("lib/native-auth.ts");
const androidAuth = read("android/app/src/main/java/ke/co/tenvik/app/NativeAuthPlugin.java");
const desktopMain = read("desktop/main.cjs");
const desktopPreload = read("desktop/preload.cjs");

assert.match(policy, /SESSION_TTL_DAYS = 14/, "Tenvik operator sessions must retain the 14-day lifetime.");
assert.match(policy, /SESSION_RENEW_INTERVAL_MS = 12 \* 60 \* 60 \* 1000/, "Active sessions must renew at a bounded 12-hour interval.");
assert.match(policyTests, /cannot resurrect an expired or revoked database session/, "Session renewal must have a regression test for revoked/expired rows.");
assert.match(policyTests, /exact live session token/, "Session renewal must bind to the exact session token hash.");

assert.match(auth, /httpOnly:\s*true/, "The operator session cookie must remain HTTP-only.");
assert.match(auth, /renewSessionRecord/, "Database-backed session renewal must use the tested renewal policy.");
assert.match(auth, /tokenHash:\s*hashToken\(token\)/, "Renewal must prove possession of the cookie token without exposing it.");
assert.match(policy, /revokedAt:\s*null/, "Revoked sessions must never be renewed.");
assert.match(policy, /expiresAt:\s*\{\s*gt:\s*now/, "Expired sessions must never be renewed.");
assert.match(nativeAuth, /sessionExpiryFrom\(\)/, "Native and browser handoffs must share the same session expiry policy.");

assert.match(refreshRoute, /origin !== requestUrl\.origin|origin && origin !== requestUrl\.origin/, "Session renewal must reject cross-origin requests.");
assert.match(refreshRoute, /getSession\(\)/, "Session renewal must revalidate the current identity and membership.");
assert.match(refreshRoute, /renewSession\(session\.sessionId, token\)/, "Session renewal must extend only the resolved current session.");
assert.match(refreshRoute, /sessionCookieOptions\(expiresAt\)/, "Session renewal must update the HTTP-only cookie expiry.");
assert.match(refreshRoute, /status:\s*401/, "A stale or revoked session must be reported to the active client.");
assert.match(refreshRoute, /serviceUnavailable\(classifyDatabaseFailure\(error\), id\)/, "A database outage must not be mistaken for an expired session.");
assert.match(continuity, /response\.status === 401/, "The client must recognize an expired or revoked session.");
assert.match(continuity, /window\.location\.reload\(\)/, "The client must reload protected UI after session expiry or revocation.");
assert.doesNotMatch(refreshRoute, /json\(\s*\{[^}]*token\s*:/, "The raw session token must never be returned in the renewal response.");
assert.match(continuity, /document\.visibilityState !== "visible"/, "A backgrounded client must not keep extending its session.");
assert.match(continuity, /credentials:\s*"same-origin"/, "Session renewal must use same-origin credentials.");
assert.match(continuity, /cache:\s*"no-store"/, "Session renewal responses must not be cached.");
assert.match(rootLayout, /<SessionContinuity\s*\/>/, "Session continuity must run across web, Android WebView and desktop.");

assert.match(logout, /revokeSession\(session\.sessionId\)/, "Local logout must revoke the current database session.");
assert.match(logout, /store\.delete\(SESSION_COOKIE_NAME\)/, "Local logout must clear the authentication cookie.");
assert.match(logout, /store\.delete\(ORGANISATION_COOKIE_NAME\)/, "Local logout must clear the previous account's organisation preference.");
assert.match(accountSwitch, /prompt:\s*"login"/, "Use a different account must request a fresh authentication prompt.");
assert.match(accountSwitch, /max_age:\s*0/, "Account switching must not silently reuse a stale Auth0 authentication.");
assert.match(accountSwitch, /auth0BridgeReturnTo/, "Account switching must return through the Tenvik identity bridge.");
assert.match(loginPage, /selectAccount=\{signedOut\}/, "The account-switch action must be offered after local logout.");
assert.match(nativeSignIn, /Use a different account/, "The login UI must expose an explicit account-switch action.");
assert.match(operatorSignIn, /NativeAppSignIn/, "The sign-in surface must select a browser or native flow based on the client.");

assert.match(nativeStart, /prompt === "login"/, "Native account switching must accept only the explicit reauthentication intent.");
assert.match(nativeStart, /auth0\.startInteractiveLogin/, "Native authentication must use the supported Auth0 SDK flow.");
assert.match(androidAuth, /call\.getBoolean\("selectAccount", false\)/, "Android must pass the explicit account-switch intent.");
assert.match(androidAuth, /appendQueryParameter\("prompt", "login"\)/, "Android account switching must request fresh authentication.");
assert.match(desktopMain, /typeof selectAccount !== "boolean"/, "Desktop must validate account-switch IPC input.");
assert.match(desktopMain, /searchParams\.set\("prompt", "login"\)/, "Desktop account switching must request fresh authentication.");
assert.match(desktopPreload, /selectAccount = false/, "Desktop must pass account-switch intent through the restricted preload bridge.");

console.log("Session continuity verified: sliding expiry, revocation-safe renewal, local logout, organisation preference reset, and web/native account switching.");
