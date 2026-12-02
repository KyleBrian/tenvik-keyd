import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const desktopPackage = JSON.parse(readFileSync(join("desktop", "package.json"), "utf8"));
const desktopRelease = JSON.parse(readFileSync(join(".github", "desktop-release.json"), "utf8"));
const mainPath = join("desktop", "main.cjs");
const offlinePath = join("desktop", "offline.html");
const preloadPath = join("desktop", "preload.cjs");
const smokeTestPath = join("scripts", "smoke-test-desktop.mjs");
const main = readFileSync(mainPath, "utf8");
const desktopReleaseWorkflow = readFileSync(join(".github", "workflows", "desktop-release.yml"), "utf8");
const ciWorkflow = readFileSync(join(".github", "workflows", "ci.yml"), "utf8");
const offline = readFileSync(offlinePath, "utf8");
const preload = readFileSync(preloadPath, "utf8");

function readPngDimensions(filePath) {
  const image = readFileSync(filePath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(image.subarray(0, 8).equals(signature), `Expected a PNG icon: ${filePath}`);
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
}

assert.ok(existsSync(offlinePath), "Desktop offline page must be present.");
assert.match(
  offline,
  /https:\/\/tenvik-keyd\.vercel\.app\//,
  "Desktop offline retry must default to the canonical Tenvik production URL.",
);
assert.ok(existsSync(preloadPath), "Secure desktop preload bridge must be present.");
assert.ok(existsSync(smokeTestPath), "Desktop install smoke test must be present.");
assert.ok(desktopPackage.build.files.includes("offline.html"), "Desktop package must include its offline page.");
assert.ok(desktopPackage.build.files.includes("main.cjs"), "Desktop package must include its main process entry.");
assert.ok(desktopPackage.build.files.includes("preload.cjs"), "Desktop package must include its secure preload bridge.");
const windowsIconPath = join("desktop", desktopPackage.build.win.icon);
const linuxIconPath = join("desktop", desktopPackage.build.linux.icon);
assert.ok(existsSync(windowsIconPath), "Windows application icon must exist.");
assert.ok(existsSync(linuxIconPath), "Linux application icon must exist.");
const windowsIconDimensions = readPngDimensions(windowsIconPath);
assert.ok(
  windowsIconDimensions.width >= 256 && windowsIconDimensions.height >= 256,
  `Windows PNG icon must be at least 256x256; received ${windowsIconDimensions.width}x${windowsIconDimensions.height}.`,
);
assert.equal(desktopPackage.build.publish[0]?.provider, "github", "Desktop updater must use GitHub Releases.");
assert.equal(desktopPackage.build.publish[0]?.tagNamePrefix, "v", "Desktop updater must only use v-prefixed desktop tags.");
assert.equal(desktopPackage.build.publish[0]?.channel, "latest", "Desktop updater must use the stable release channel.");
assert.equal(desktopPackage.build.publish[0]?.releaseType, "release", "Desktop releases must be published, not left as drafts.");
assert.equal(desktopPackage.build.publish[0]?.publishAutoUpdate, true, "Desktop packages must include auto-update configuration.");
assert.equal(desktopRelease.version, desktopPackage.version, "The reviewed desktop release manifest must match the desktop package version.");
assert.equal(desktopRelease.releaseChannel, "latest", "The desktop release manifest must target the stable channel.");
assert.equal(desktopPackage.build.win.artifactName, "Tenvik-Windows-x64-v${version}.${ext}", "Windows installer must have a platform/version-specific name.");
assert.equal(desktopPackage.build.linux.artifactName, "Tenvik-Linux-x64-v${version}.${ext}", "Linux AppImage must have a platform/version-specific name.");
assert.ok(
  desktopPackage.build.mac.target.some((target) => typeof target === "object" && target.target === "dmg" && target.arch.includes("universal")),
  "macOS must build a universal DMG for Apple Silicon and Intel Macs.",
);
assert.ok(
  desktopPackage.build.mac.target.some((target) => typeof target === "object" && target.target === "zip" && target.arch.includes("universal")),
  "macOS must build a universal ZIP for manual installation and recovery.",
);
assert.equal(desktopPackage.build.mac.artifactName, "Tenvik-macOS-universal-v${version}.${ext}", "macOS packages must have a platform/version-specific name.");
assert.equal(desktopPackage.build.mac.icon, "tenvik.icns", "macOS must use a native ICNS application icon.");
assert.ok(existsSync(join("public", "android-chrome-512x512.png")), "The source Tenvik application icon must exist.");
assert.ok(existsSync(join("scripts", "create-macos-icon.sh")), "The macOS icon generation script must be present.");
assert.match(main, /!\["win32", "linux"\]\.includes\(process\.platform\)/, "macOS automatic updates must remain disabled until signing and notarization are configured.");
assert.match(desktopReleaseWorkflow, /runs-on: macos-latest/, "The desktop release workflow must build macOS packages on a macOS runner.");
assert.match(desktopReleaseWorkflow, /--mac dmg zip --universal/, "The desktop release workflow must publish universal macOS DMG and ZIP packages.");
assert.match(desktopReleaseWorkflow, /unsigned and not notarized/, "The release notes must disclose the unsigned macOS distribution status.");
assert.match(ciWorkflow, /platform: macos[\s\S]*?os: macos-latest/, "CI must include the macOS build target.");
assert.match(main, /https:\/\/tenvik-keyd\.vercel\.app/, "Desktop must default to the canonical Tenvik production URL.");
assert.match(main, /contextIsolation:\s*true/, "Electron context isolation must remain enabled.");
assert.match(main, /nodeIntegration:\s*false/, "Electron Node integration must remain disabled.");
assert.match(main, /sandbox:\s*true/, "Electron renderer sandboxing must remain enabled.");
assert.match(main, /did-fail-load/, "Desktop must handle failed main-frame navigation.");
assert.ok(main.includes("autoUpdater.autoDownload = false"), "Desktop updates must require the user to approve the download.");
assert.ok(main.includes("autoUpdater.autoInstallOnAppQuit = false"), "Desktop updates must not install silently on quit.");
assert.match(main, /update-downloaded/, "Desktop must expose the downloaded-and-ready update state.");
assert.match(main, /download-progress/, "Desktop must expose download progress.");
assert.match(main, /updateCheckIntervalMs/, "Desktop must periodically check for updates.");
assert.match(main, /tenvik:update-install/, "Desktop must support an explicit install action.");
assert.ok(main.includes('preload: path.join(__dirname, "preload.cjs")'), "Desktop must load its secure preload bridge.");
assert.ok(preload.includes("contextBridge.exposeInMainWorld"), "Preload must expose a restricted context bridge.");
assert.ok(preload.includes("tenvik:update-check"), "Preload must expose manual update checks.");
assert.ok(preload.includes("tenvik:update-download"), "Preload must expose user-approved downloads.");
assert.ok(preload.includes("tenvik:update-install"), "Preload must expose the explicit restart/install action.");
assert.match(main, /fileURLToPath\(sender\) === offlinePagePath/, "The bundled offline page must remain a trusted updater surface even with retry query parameters.");
assert.match(main, /updateDownloaded \|\| updateDownloadInProgress \|\| updateCheckInProgress/, "Periodic checks must not replace a downloading or ready update state.");
assert.ok(!main.includes('state.status === "idle"'), "Opening the update centre must not trigger a stale-state automatic check.");
assert.match(main, /renderUpdateCentre\(\)/, "Desktop must render the update centre in its application window.");
assert.match(main, /loadFile\(path\.join\(__dirname,\s*["']offline\.html["']\)/, "Desktop must load its bundled offline page.");
assert.match(offline, /retryUrl/, "Offline page must accept the configured retry URL.");
assert.ok(offline.includes("data:image/png;base64,"), "Offline fallback must display the real Tenvik app mark.");
assert.match(offline, /target\.protocol === ["']https:["']/, "Offline retry must allow HTTPS.");
assert.match(offline, /target\.protocol === ["']http:["'] && target\.hostname === ["']localhost["']/, "Offline retry may allow HTTP only for localhost.");

for (const scriptPath of [mainPath, preloadPath, smokeTestPath]) {
  const syntax = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr || `Desktop script syntax check failed: ${scriptPath}`);
}

console.log("Desktop client verified: package assets, secure update bridge, automatic update checks, user-approved download/install, navigation security, and offline fallback.");
