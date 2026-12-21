import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const desktopPackage = JSON.parse(readFileSync(join("desktop", "package.json"), "utf8"));
const desktopRelease = JSON.parse(readFileSync(join(".github", "desktop-release.json"), "utf8"));
const mainPath = join("desktop", "main.cjs");
const desktopEntryPath = join("app", "desktop", "page.tsx");
const desktopWelcomePath = join("components", "desktop-welcome.tsx");
const offlinePath = join("desktop", "offline.html");
const preloadPath = join("desktop", "preload.cjs");
const updateFeedbackPath = join("desktop", "update-feedback.cjs");
const updateFeedbackTestPath = join("desktop", "update-feedback.test.cjs");
const smokeTestPath = join("scripts", "smoke-test-desktop.mjs");
const main = readFileSync(mainPath, "utf8");
const desktopEntry = readFileSync(desktopEntryPath, "utf8");
const desktopWelcome = readFileSync(desktopWelcomePath, "utf8");
const nativeSignIn = readFileSync(join("components", "native-app-signin.tsx"), "utf8");
const desktopReleaseWorkflow = readFileSync(join(".github", "workflows", "desktop-release.yml"), "utf8");
const desktopUpdateGuide = readFileSync(join("desktop", "UPDATES.md"), "utf8");
const ciWorkflow = readFileSync(join(".github", "workflows", "ci.yml"), "utf8");
const offline = readFileSync(offlinePath, "utf8");
const preload = readFileSync(preloadPath, "utf8");
const nativeAuth = readFileSync(join("lib", "native-auth.ts"), "utf8");
const nativeStart = readFileSync(join("app", "api", "auth", "native", "start", "route.ts"), "utf8");
const nativeExchange = readFileSync(join("app", "api", "auth", "native", "exchange", "route.ts"), "utf8");
const authBridge = readFileSync(join("app", "api", "auth", "bridge", "route.ts"), "utf8");

function readPngDimensions(filePath) {
  const image = readFileSync(filePath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(image.subarray(0, 8).equals(signature), `Expected a PNG icon: ${filePath}`);
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
}

assert.ok(existsSync(offlinePath), "Desktop offline page must be present.");
assert.ok(existsSync(desktopEntryPath), "Dedicated desktop entry route must be present.");
assert.ok(existsSync(desktopWelcomePath), "Dedicated desktop welcome screen must be present.");
assert.ok(main.includes(`new URL("/desktop", trustedOrigin)`), "Desktop startup must open the dedicated application entry instead of the public homepage.");
assert.ok(main.includes("retryUrl: desktopEntryUrl"), "Offline recovery must return to the desktop application entry.");
assert.ok(desktopEntry.includes("getSession()"), "Desktop entry must check the current platform session.");
assert.ok(desktopEntry.includes("landingFor("), "Returning desktop users must be routed to their workspace.");
assert.ok(desktopEntry.includes("/workspaces"), "New identities without a workspace must enter the workspace setup flow.");
assert.ok(
  desktopWelcome.includes("/auth/login?screen_hint=signup&returnTo=%2Fdesktop"),
  "Desktop welcome must open Auth0's sign-up page directly for a new account.",
);
assert.ok(
  desktopWelcome.includes("/auth/login?returnTo=%2Fdesktop"),
  "Desktop welcome must open Auth0's sign-in page directly for an existing account.",
);
assert.ok(
  nativeSignIn.includes("/auth/login") && main.includes("isSignInOrigin(target)"),
  "Desktop sign-in must stay inside the app window instead of leaving for the system browser.",
);
assert.ok(
  preload.includes("isPlatformPage"),
  "The desktop bridge must stay on the platform's own origin, not the hosted sign-in page.",
);
assert.match(
  offline,
  /https:\/\/v0-tenvikisup\.vercel\.app\//,
  "Desktop offline retry must default to the current Tenvik production URL.",
);
assert.ok(existsSync(preloadPath), "Secure desktop preload bridge must be present.");
assert.ok(main.includes('ipcMain.handle("tenvik:site-runtime-status"'), "Desktop main process must broker the site-runtime status request.");
assert.ok(main.includes("isTrustedMainFrameSender(event)"), "Site-runtime IPC must reject untrusted frames.");
assert.ok(/tenvik-site-runtime-v1/.test(main) && main.includes("net.createConnection(pipePath)"), "Windows desktop must connect only to the versioned local service pipe.");
assert.ok(preload.includes('getSiteRuntimeStatus: () => ipcRenderer.invoke("tenvik:site-runtime-status")'), "Preload must expose only the typed runtime-status request.");
assert.ok(readFileSync(smokeTestPath, "utf8").includes('typeof window.tenvikDesktop.getSiteRuntimeStatus === "function"'), "Installed desktop smoke test must verify the site-runtime preload bridge.");

assert.ok(existsSync(smokeTestPath), "Desktop install smoke test must be present.");
assert.ok(desktopPackage.build.files.includes("offline.html"), "Desktop package must include its offline page.");
assert.ok(desktopPackage.build.files.includes("main.cjs"), "Desktop package must include its main process entry.");
assert.ok(desktopPackage.build.files.includes("preload.cjs"), "Desktop package must include its secure preload bridge.");
assert.ok(desktopPackage.build.files.includes("update-feedback.cjs"), "Desktop package must include tested updater feedback logic.");
assert.ok(desktopPackage.build.win.extraResources?.some((resource) => resource.from === "../connector/windows/artifacts/package" && resource.to === "site-runtime"), "Windows Tenvik installer must bundle the site runtime payload.");
assert.equal(desktopPackage.build.nsis.include, "installer.nsh", "Windows installer must run the integrated site-runtime lifecycle hooks.");
assert.equal(desktopPackage.build.nsis.perMachine, true, "The integrated Windows site runtime requires a machine-wide installation.");
assert.equal(desktopPackage.build.nsis.allowElevation, true, "The integrated Windows site runtime must request elevation.");
assert.ok(existsSync(join("desktop", "installer.nsh")), "The integrated NSIS service lifecycle script must be present.");
const siteInstaller = readFileSync(join("desktop", "installer.nsh"), "utf8");
assert.ok(siteInstaller.includes("!macro customInstall") && siteInstaller.includes("install.ps1"), "Tenvik setup must install the bundled site service.");
assert.ok(siteInstaller.includes("!macro customUnInstall") && siteInstaller.includes("uninstall.ps1"), "Tenvik uninstall must remove the service while preserving its protected data.");
assert.ok(desktopReleaseWorkflow.includes("dotnet publish connector/windows/src/Tenvik.RouterConnector.Worker") && desktopReleaseWorkflow.includes("--self-contained true"), "Windows release must build the self-contained site runtime before packaging.");
assert.ok(desktopReleaseWorkflow.includes("Copy-Item connector/windows/installer/* connector/windows/artifacts/package"), "Windows release must stage the connector installer scripts inside Tenvik.");
assert.ok(desktopReleaseWorkflow.includes("Copy-Item scripts/collector-agent.mjs connector/windows/artifacts/package/payload/collector-agent.mjs"), "Windows release must bundle the existing discovery agent.");
assert.ok(desktopReleaseWorkflow.includes("node-LICENSE.txt"), "Windows release must include the bundled Node runtime license.");
assert.ok(desktopReleaseWorkflow.includes('Get-Service -Name "Tenvik RouterOS Connector"') && desktopReleaseWorkflow.includes("siteRuntimeRoot"), "Windows installer smoke test must verify the integrated service and all bundled runtime files.");
assert.ok(ciWorkflow.includes("Stage the integrated Windows site runtime") && ciWorkflow.includes("dotnet publish connector/windows/src/Tenvik.RouterConnector.Worker"), "Pull-request desktop builds must stage the site runtime before packaging.");
assert.ok(ciWorkflow.includes("'connector/windows/**'") && ciWorkflow.includes("'scripts/collector-agent.mjs'"), "Changes to the site runtime must trigger desktop installer builds.");
assert.ok(ciWorkflow.includes('Get-Service -Name "Tenvik RouterOS Connector"') && ciWorkflow.includes("siteRuntimeRoot"), "Pull-request Windows installer smoke test must verify the integrated service and its runtime files.");
const siteInstallScript = readFileSync(join("connector", "windows", "installer", "install.ps1"), "utf8");
assert.ok(siteInstallScript.includes("enroll-site.ps1") && siteInstallScript.includes("provision-router.ps1"), "The integrated site setup helpers must be installed with Tenvik.");
const routerProvisionScript = readFileSync(join("connector", "windows", "installer", "provision-router.ps1"), "utf8");
assert.ok(routerProvisionScript.includes("--provision-router") && routerProvisionScript.includes("Restart-Service"), "Router provisioning must reload the service-owned router allowlist.");
assert.ok(siteInstallScript.includes("node.exe") && siteInstallScript.includes("collector-agent.mjs"), "The installer must reject a partial site package without the discovery runtime.");
const windowsIconPath = join("desktop", desktopPackage.build.win.icon);
const linuxIconPath = join("desktop", desktopPackage.build.linux.icon);
assert.ok(existsSync(windowsIconPath), "Windows application icon must exist.");
assert.ok(existsSync(linuxIconPath), "Linux application icon must exist.");
const windowsIconDimensions = readPngDimensions(windowsIconPath);
assert.ok(
  windowsIconDimensions.width >= 256 && windowsIconDimensions.height >= 256,
  `Windows PNG icon must be at least 256x256; received ${windowsIconDimensions.width}x${windowsIconDimensions.height}.`,
);
assert.equal(desktopPackage.build.publish[0]?.provider, "generic", "Desktop updater must use its dedicated generic feed.");
assert.equal(
  desktopPackage.build.publish[0]?.url,
  "https://github.com/KyleBrian/tenvik-keyd/releases/download/desktop-latest/",
  "Desktop updater must not read the repository's mixed Android/desktop latest-release feed.",
);
assert.equal(desktopPackage.build.publish[0]?.channel, "latest", "Desktop updater must use the stable release channel.");
assert.match(desktopUpdateGuide, /Android releases.*cannot be mistaken for desktop releases/i, "Desktop update documentation must explain the cross-package feed isolation.");
assert.match(desktopReleaseWorkflow, /desktop-latest/, "Desktop release workflow must publish the dedicated updater feed.");
assert.match(desktopReleaseWorkflow, /gh release download/, "The updater feed must copy assets from the completed versioned release.");
assert.match(desktopReleaseWorkflow, /gh release upload desktop-latest .*--clobber/, "The updater feed must replace its assets atomically for each desktop version.");
assert.match(desktopReleaseWorkflow, /latest-linux\.yml/, "The dedicated feed must include Linux updater metadata.");
assert.match(desktopReleaseWorkflow, /latest-mac\.yml/, "The dedicated feed must include macOS updater metadata.");
const desktopDispatchInput = desktopReleaseWorkflow.match(/workflow_dispatch:[\s\S]*?inputs:[\s\S]*?version:[\s\S]*?(?=\n  push:)/)?.[0] ?? "";
assert.match(desktopDispatchInput, /required:\s*true/, "Manual desktop releases must require an explicit version.");
assert.doesNotMatch(desktopDispatchInput, /default:/, "Manual desktop releases must not default to a stale version.");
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
assert.match(main, /https:\/\/v0-tenvikisup\.vercel\.app/, "Desktop must default to the canonical Tenvik production URL.");
assert.doesNotMatch(main, /tenvik-keyd\.vercel\.app/, "Desktop main process must not retain the retired Vercel deployment.");
assert.match(offline, /v0-tenvikisup\.vercel\.app/, "Desktop offline retry must use the canonical production deployment.");
assert.doesNotMatch(offline, /tenvik-keyd\.vercel\.app/, "Desktop offline retry must not retain the retired Vercel deployment.");
assert.match(desktopReleaseWorkflow, /TENVIK_APP_URL:\s*https:\/\/v0-tenvikisup\.vercel\.app/, "Desktop release builds must target the canonical production deployment.");
assert.doesNotMatch(desktopReleaseWorkflow, /tenvik-keyd\.vercel\.app/, "Desktop release workflow must not target the retired Vercel deployment.");
assert.match(main, /contextIsolation:\s*true/, "Electron context isolation must remain enabled.");
assert.match(main, /nodeIntegration:\s*false/, "Electron Node integration must remain disabled.");
assert.match(main, /sandbox:\s*true/, "Electron renderer sandboxing must remain enabled.");
assert.match(main, /did-fail-load/, "Desktop must handle failed main-frame navigation.");
assert.ok(main.includes("autoUpdater.autoDownload = false"), "Desktop updates must require the user to approve the download.");
assert.ok(main.includes("autoUpdater.autoInstallOnAppQuit = false"), "Desktop updates must not install silently on quit.");
assert.match(main, /update-downloaded/, "Desktop must expose the downloaded-and-ready update state.");
assert.match(main, /download-progress/, "Desktop must expose download progress.");
assert.match(main, /tenvik-update-spinner/, "The update centre must show an animated checking indicator.");
assert.match(main, /tenvik-update-complete/, "The update centre must show a clear downloaded-and-ready completion state.");
assert.match(main, /friendlyUpdateError/, "Updater failures must be translated into actionable user-facing messages.");
assert.match(main, /getUpdateView/, "Visible updater states must be derived from a tested view model.");
assert.match(main, /const view = JSON\.stringify\(getUpdateView\(lastUpdateStatus\)\)/, "Updater view state must be computed in the Electron main process.");
assert.match(main, /const view = \$\{view\}/, "Updater view state must be serialized into the renderer script.");
assert.ok(existsSync(updateFeedbackTestPath), "Updater behaviour tests must be present.");
assert.match(main, /aria-valuemax="100"/, "Download progress must expose accessible progress semantics.");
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
assert.match(main, /setAsDefaultProtocolClient\(["']tenvik["']\)/, "Desktop must register the Tenvik authentication callback protocol.");
assert.match(main, /requestSingleInstanceLock/, "Desktop must route authentication callbacks to the running application instance.");
assert.match(main, /safeStorage\.encryptString/, "Desktop PKCE verifiers must be encrypted with operating-system storage.");
assert.match(main, /getSelectedStorageBackend\?\.\(\) === "basic_text"/, "Linux must reject Electron's insecure basic_text storage backend.");
assert.match(main, /api\/auth\/native\/start/, "Desktop sign-in must start the browser PKCE handoff.");
assert.match(main, /api\/auth\/native\/exchange/, "Desktop sign-in must exchange the one-time handoff code.");
assert.match(main, /cookies\.set\(/, "Desktop must install the returned session as an HTTP-only application cookie.");

const nativeCallbackStart = main.indexOf("async function handleNativeCallback");
const callbackStateGuard = main.indexOf("pending.state !== state", nativeCallbackStart);
const verifierRemoval = main.indexOf("fs.unlink(nativeVerifierPath)", nativeCallbackStart);
assert.ok(nativeCallbackStart >= 0 && callbackStateGuard > nativeCallbackStart && verifierRemoval > callbackStateGuard, "Desktop must validate callback state before consuming the pending verifier.");
assert.match(main, /nativeCallbackInProgress/, "Desktop must serialize callback handling to prevent concurrent verifier consumption.");
assert.match(authBridge, /native_intent/, "The Auth0 bridge must require the callback-specific native intent nonce.");
assert.match(nativeStart, /native_intent/, "The native login start route must bind its Auth0 return destination to a unique intent nonce.");
assert.match(nativeStart, /screen_hint/, "The native login start route must support the Auth0 signup screen hint.");
assert.match(nativeStart, /screenHint === "signup"/, "Only the explicit signup intent may select the Auth0 signup screen.");
assert.match(nativeStart, /prompt === "login"/, "Native account switching must request explicit Auth0 reauthentication.");
assert.match(nativeStart, /auth0\.startInteractiveLogin/, "Native Auth0 login must use the supported server SDK flow.");
assert.match(main, /typeof selectAccount !== "boolean"/, "Desktop must validate the account-switch IPC argument.");
assert.match(main, /searchParams\.set\("prompt", "login"\)/, "Desktop account switching must request fresh Auth0 authentication.");
assert.match(preload, /selectAccount = false/, "Desktop preload must pass account-switch intent through the restricted IPC bridge.");
assert.match(preload, /startNativeLogin/, "The restricted preload bridge must expose the desktop sign-in action.");
assert.match(nativeAuth, /withIdentity/, "Native handoff codes must be created under the owning identity's RLS context.");
assert.match(nativeAuth, /withToken/, "Native handoff exchange must prove possession of the one-time code.");
assert.match(nativeAuth, /updateMany\(/, "Native handoff consumption must be atomic and single-use.");
assert.match(nativeAuth, /expiresAt:\s*\{\s*gt:/, "Expired native handoff codes must be rejected.");
assert.match(nativeAuth, /set_config\('app\.identity_id'/, "Native exchange must set identity RLS context before membership checks.");
assert.match(nativeStart, /tenvik_native_login/, "Native login intent must be stored in a short-lived HTTP-only cookie.");
assert.match(nativeStart, /returnTo/, "Native login must return through the existing Auth0 bridge.");
assert.match(nativeExchange, /exchangeNativeHandoff/, "The exchange endpoint must use the PKCE-bound handoff service.");
assert.match(authBridge, /tenvik:\/\/auth\/callback/, "Auth0 must return a one-time code to the registered app protocol.");
assert.match(authBridge, /createNativeHandoff/, "Only a verified Auth0 identity may receive a native handoff code.");
assert.doesNotMatch(authBridge, /searchParams\.set\(["']token["']/, "The session token must never be placed in the callback URL.");
assert.match(main, /loadFile\(path\.join\(__dirname,\s*["']offline\.html["']\)/, "Desktop must load its bundled offline page.");
assert.match(offline, /retryUrl/, "Offline page must accept the configured retry URL.");
assert.ok(offline.includes("data:image/png;base64,"), "Offline fallback must display the real Tenvik app mark.");
assert.match(offline, /target\.protocol === ["']https:["']/, "Offline retry must allow HTTPS.");
assert.match(offline, /target\.protocol === ["']http:["'] && target\.hostname === ["']localhost["']/, "Offline retry may allow HTTP only for localhost.");

const feedbackTests = spawnSync(process.execPath, ["--test", updateFeedbackTestPath], { encoding: "utf8" });
assert.equal(feedbackTests.status, 0, feedbackTests.stderr || feedbackTests.stdout || "Desktop updater behaviour tests failed.");

for (const scriptPath of [mainPath, preloadPath, smokeTestPath, updateFeedbackPath, updateFeedbackTestPath]) {
  const syntax = spawnSync(process.execPath, ["--check", scriptPath], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr || `Desktop script syntax check failed: ${scriptPath}`);
}

console.log("Desktop client verified: application-first entry, native signup and login, secure update bridge, navigation security, and offline fallback.");
