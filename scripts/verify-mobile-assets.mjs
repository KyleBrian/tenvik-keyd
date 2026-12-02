import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const manifestPath = join("public", "site.webmanifest");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const serviceWorker = readFileSync(join("public", "sw.js"), "utf8");
const pwaRegister = readFileSync(join("components", "pwa-register.tsx"), "utf8");

assert.equal(manifest.name, "Tenvik", "Web app manifest must have the Tenvik name.");
assert.equal(manifest.short_name, "Tenvik", "Web app manifest must have the Tenvik short name.");
assert.equal(manifest.display, "standalone", "Web app manifest must request standalone display.");
assert.equal(manifest.start_url, "/", "Web app manifest must start at the application root.");
assert.equal(manifest.scope, "/", "Web app manifest scope must cover the application root.");
assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, "Web app manifest must declare icons.");

for (const icon of manifest.icons) {
  assert.ok(icon.src, "Every web app icon must have a source path.");
  const iconPath = join("public", icon.src.replace(/^\/+/, ""));
  assert.ok(existsSync(iconPath), `Manifest icon does not exist: ${icon.src}`);
}

const offlinePage = readFileSync(join("public", "offline.html"), "utf8");
assert.match(
  offlinePage,
  /window\.location\.reload\(\)/,
  "Mobile offline retry must reload the current URL and preserve its host, path, and query.",
);
assert.doesNotMatch(
  offlinePage,
  /https:\/\/tenvik-keyd\.vercel\.app\//,
  "Mobile offline retry must not force users onto a different supported Tenvik host.",
);

const capacitorConfig = readFileSync("capacitor.config.ts", "utf8");
assert.match(
  capacitorConfig,
  /https:\/\/tenvik-keyd\.vercel\.app/,
  "Capacitor must default to the canonical Tenvik production URL.",
);

const errorPath = capacitorConfig.match(/errorPath:\s*["']([^"']+)["']/)?.[1];
assert.ok(errorPath, "Capacitor must configure a local WebView error page.");
assert.ok(
  existsSync(join("public", errorPath)),
  `Capacitor error page does not exist under public/: ${errorPath}`,
);

assert.match(serviceWorker, /SHELL_ASSETS/, "Browser offline support must precache the static shell assets.");
assert.match(serviceWorker, /SHELL_ASSETS\.includes\(url\.pathname\)/, "The service worker must serve its explicit public shell asset allowlist from cache.");
assert.match(serviceWorker, /cache\.put\(request, response\.clone\(\)\)[\s\S]*?catch/, "Static asset cache writes must not break successful network responses.");
assert.match(serviceWorker, /Only cache Next\.js fingerprinted build assets/, "The browser cache must avoid arbitrary same-origin user-upload URLs.");
assert.match(serviceWorker, /request\.mode === "navigate"/, "Offline navigation must fall back to the local offline page.");
assert.match(serviceWorker, /return await fetch\(request\);[\s\S]*?catch/, "Offline navigation must handle failed network requests and return the cached fallback.");
assert.match(serviceWorker, /url\.pathname\.startsWith\(["']\/api\/["']\)/, "The service worker must not cache API responses.");
assert.match(serviceWorker, /url\.pathname\.startsWith\(["']\/auth\/["']\)/, "The service worker must not cache authentication responses.");
assert.match(pwaRegister, /navigator\.serviceWorker\.register\(["']\/sw\.js["']/, "Browser clients must register the offline shell.");
assert.match(pwaRegister, /Capacitor\.isNativePlatform\(\)/, "The browser service worker must not replace native shell behaviour.");
assert.match(pwaRegister, /window\.tenvikDesktop/, "The browser service worker must not replace Electron offline handling.");

const serviceWorkerTests = spawnSync(process.execPath, ["--test", "scripts/service-worker.test.mjs"], { encoding: "utf8" });
assert.equal(serviceWorkerTests.status, 0, serviceWorkerTests.stderr || serviceWorkerTests.stdout || "Service worker behavior tests failed.");

console.log("Mobile assets verified: manifest identity, icons, privacy-safe offline fallback, and service worker behavior.");
