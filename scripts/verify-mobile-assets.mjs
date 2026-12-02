import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const manifestPath = join("public", "site.webmanifest");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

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
  /https:\/\/tenvik-keyd\.vercel\.app\//,
  "Mobile offline retry must target the canonical Tenvik production URL.",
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

console.log("Mobile assets verified: manifest identity, icons, canonical production URL, and local error page.");
