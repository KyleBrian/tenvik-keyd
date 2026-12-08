import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const manifestPath = join("public", "site.webmanifest");
const serviceWorker = readFileSync(join("public", "sw.js"), "utf8");
const pwaRegister = readFileSync(join("components", "pwa-register.tsx"), "utf8");
const androidManifest = readFileSync(join("android", "app", "src", "main", "AndroidManifest.xml"), "utf8");
const androidReleaseWorkflow = readFileSync(join(".github", "workflows", "android-release.yml"), "utf8");
const androidGradle = readFileSync(join("android", "app", "build.gradle"), "utf8");
const androidActivity = readFileSync(join("android", "app", "src", "main", "java", "ke", "co", "tenvik", "app", "MainActivity.java"), "utf8");
const androidNativeAuthPath = join("android", "app", "src", "main", "java", "ke", "co", "tenvik", "app", "NativeAuthPlugin.java");
const androidNativeAuth = readFileSync(androidNativeAuthPath, "utf8");
const nativeSignIn = readFileSync(join("components", "native-app-signin.tsx"), "utf8");
const nativeIntent = readFileSync(join("lib", "native-auth-intent.ts"), "utf8");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

assert.equal(manifest.name, "Tenvik", "Web app manifest must have the Tenvik name.");
assert.equal(manifest.short_name, "Tenvik", "Web app manifest must have the Tenvik short name.");
assert.equal(manifest.display, "standalone", "Web app manifest must request standalone display.");
const androidDispatchInput = androidReleaseWorkflow.match(/workflow_dispatch:[\s\S]*?inputs:[\s\S]*?version:[\s\S]*?(?=\n  pull_request:)/)?.[0] ?? "";
assert.match(androidDispatchInput, /required:\s*true/, "Manual Android releases must require an explicit version.");
assert.doesNotMatch(androidDispatchInput, /default:/, "Manual Android releases must not default to an old version.");
assert.match(androidReleaseWorkflow, /TAG_STATUS=[\s\S]*?git\/ref\/tags\/\$RELEASE_TAG/, "Manual Android releases must refuse an existing tag.");
assert.match(androidReleaseWorkflow, /make_latest:\s*false/, "Android releases must not replace the desktop stable release.");
assert.equal(manifest.start_url, "/", "Web app manifest must start at the application root.");
assert.equal(manifest.scope, "/", "Web app manifest scope must cover the application root.");
assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, "Web app manifest must declare icons.");

for (const icon of manifest.icons) {
  assert.ok(icon.src, "Every web app icon must have a source path.");
  const iconPath = join("public", icon.src.replace(/^\/+/, ""));
  assert.ok(existsSync(iconPath), `Manifest icon does not exist: ${icon.src}`);
}

const offlinePage = readFileSync(join("public", "offline.html"), "utf8");
const offlineRetry = readFileSync(join("public", "offline.js"), "utf8");
assert.match(offlinePage, /button id="retry"[^>]*type="button"/, "Browser retry must reload the original URL rather than submit an empty GET form.");
assert.match(offlinePage, /href="https:\/\/v0-tenvikisup\.vercel\.app\//, "The native error page must provide an explicit route back to the configured production host.");
assert.match(offlinePage, /<script src="\/offline\.js" defer><\/script>/, "Offline retry behavior must be loaded from a same-origin script.");
assert.match(offlineRetry, /window\.location\.reload\(\)/, "Browser retry must reload the full current URL, including its query string.");

const capacitorConfig = readFileSync("capacitor.config.ts", "utf8");
assert.match(
  capacitorConfig,
  /https:\/\/v0-tenvikisup\.vercel\.app/,
  "Capacitor must default to the canonical Tenvik production URL.",
);

const errorPath = capacitorConfig.match(/errorPath:\s*["']([^"']+)["']/)?.[1];
assert.ok(errorPath, "Capacitor must configure a local WebView error page.");
assert.ok(
  existsSync(join("public", errorPath)),
  `Capacitor error page does not exist under public/: ${errorPath}`,
);

assert.ok(existsSync(androidNativeAuthPath), "Android native authentication plugin must be packaged in the native project.");
assert.match(androidManifest, /android:scheme="tenvik" android:host="auth" android:path="\/callback"/, "Android must register the Tenvik auth callback deep link.");
assert.match(androidActivity, /registerPlugin\(NativeAuthPlugin\.class\)/, "Capacitor must register the Android native auth plugin.");
assert.match(androidActivity, /NativeAuthPlugin\.handleCallback/, "Android must forward cold and warm deep-link callbacks to native auth.");
assert.match(androidNativeAuth, /CustomTabsIntent/, "Android authentication must use the system browser, not an embedded Auth0 login.");
assert.match(androidNativeAuth, /BuildConfig\.TENVIK_APP_URL/, "Native authentication must use the configured application origin.");
assert.doesNotMatch(androidNativeAuth, /tenvik\.co\.ke/, "Native authentication must not retain the obsolete domain.");
assert.match(androidGradle, /buildConfigField\s+"String",\s+"TENVIK_APP_URL"/, "Android must inject the configured origin into BuildConfig.");
assert.match(androidGradle, /TENVIK_APP_URL.*https:\/\/v0-tenvikisup\.vercel\.app/, "Android Gradle must default to the active Vercel deployment.");
assert.match(androidReleaseWorkflow, /Verify signing identity continuity with published Android releases/, "Production Android releases must verify signing continuity with the currently published baseline.");
assert.match(androidReleaseWorkflow, /Verify published Android release compatibility baseline/, "Android PR verification must confirm the published signing baseline is update-compatible.");
assert.match(androidNativeAuth, /AndroidKeyStore/, "The Android PKCE verifier must be encrypted with Android Keystore.");
assert.match(androidNativeAuth, /api\/auth\/native\/exchange/, "Android must exchange the one-time PKCE handoff.");
assert.match(androidNativeAuth, /HttpOnly; SameSite=Lax/, "Android must install the Tenvik session as an HTTP-only cookie.");
assert.match(nativeSignIn, /NativeAuth\.startLogin/, "The Android sign-in page must invoke the registered native plugin.");
assert.match(nativeSignIn, /NativeAuth\.startLogin\(\{[\s\S]*mode,[\s\S]*selectAccount: forceAccountSelection[\s\S]*\}\)/, "Android login, signup and account switching must remain inside the PKCE system-browser handoff.");
assert.match(androidNativeAuth, /call\.getBoolean\("selectAccount", false\)/, "Android native auth must accept only an explicit account-switch intent.");
assert.match(androidNativeAuth, /appendQueryParameter\("prompt", "login"\)/, "Android account switching must request fresh Auth0 authentication.");
assert.match(androidNativeAuth, /appendQueryParameter\("screen_hint", "signup"\)/, "Android signup must open the Auth0 signup screen through the native handoff.");
assert.match(androidNativeAuth, /call\.getString\("mode", "login"\)/, "Android must validate the requested native login or signup mode.");

const consumeStart = androidNativeAuth.indexOf("private static Pending consumePending");
const stateGuard = androidNativeAuth.indexOf("if (!expectedState.equals", consumeStart);
const pendingRemoval = androidNativeAuth.indexOf("preferences.edit().remove", consumeStart);
assert.ok(consumeStart >= 0 && stateGuard > consumeStart && pendingRemoval > stateGuard, "Android must validate callback state before consuming the pending verifier.");
assert.match(androidNativeAuth, /if \(pending == null\) \{\s*Log\.w\([\s\S]*?return;/, "Unrelated Android deep links must be ignored without navigating away from the active app.");

const exchangeStart = androidNativeAuth.indexOf("private static void exchangeAndInstall");
const uiDispatch = androidNativeAuth.indexOf("activity.runOnUiThread", exchangeStart);
const cookieWrite = androidNativeAuth.indexOf("cookies.setCookie", uiDispatch);
assert.ok(exchangeStart >= 0 && uiDispatch > exchangeStart && cookieWrite > uiDispatch, "Android WebView cookie writes must execute on the UI thread.");

assert.match(nativeIntent, /value\.nonce !== callbackNonce/, "A stale native intent cookie must not authorize a later browser callback.");
assert.match(nativeIntent, /validPkceChallenge/, "Native callback intent must validate the PKCE challenge.");


assert.ok(serviceWorker.includes("SHELL_ASSETS.includes(url.pathname)"), "The worker must serve its explicit public shell asset allowlist.");
assert.ok(serviceWorker.includes('const MAX_STATIC_ASSETS = 80'), "The static asset cache must have a fixed storage bound.");
assert.ok(serviceWorker.includes("await trimStaticCache(cache)"), "New static assets must trigger cache trimming.");
assert.ok(serviceWorker.includes('url.pathname.startsWith("/api/")') && serviceWorker.includes('url.pathname.startsWith("/auth/")'), "API and auth routes must bypass the worker.");
assert.ok(serviceWorker.includes('request.mode === "navigate"'), "Failed navigations must use the offline fallback.");
assert.ok(serviceWorker.includes('url.pathname.startsWith("/_next/static/")'), "Only fingerprinted Next.js assets may be cached.");
assert.ok(pwaRegister.includes('navigator.serviceWorker.register("/sw.js"'), "Ordinary browsers must register the offline shell.");
assert.ok(pwaRegister.includes("Capacitor.isNativePlatform()") && pwaRegister.includes("window.tenvikDesktop"), "Native shells must not register the browser worker.");

const serviceWorkerTests = spawnSync(process.execPath, ["--test", "scripts/service-worker.test.mjs"], { encoding: "utf8" });
assert.equal(serviceWorkerTests.status, 0, serviceWorkerTests.stderr || serviceWorkerTests.stdout || "Service worker behavior tests failed.");

console.log("Mobile assets verified: native auth, manifest, privacy-safe offline shell, and service worker behavior.");

