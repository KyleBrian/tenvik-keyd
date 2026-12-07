import assert from "node:assert/strict";

const endpoint = process.env.ELECTRON_CDP_URL ?? "http://127.0.0.1:9222/json";
const expectedRetryPrefix = process.env.TENVIK_SMOKE_RETRY_PREFIX ?? "https://127.0.0.1:65534";
const timeoutMs = Number(process.env.ELECTRON_CDP_TIMEOUT_MS ?? 45_000);
const deadline = Date.now() + timeoutMs;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findPageTarget() {
  try {
    const response = await fetch(endpoint);
    if (!response.ok) return null;
    const targets = await response.json();
    return targets.find((target) => target.type === "page" && target.webSocketDebuggerUrl) ?? null;
  } catch {
    return null;
  }
}

let target = null;
while (!target && Date.now() < deadline) {
  target = await findPageTarget();
  if (!target) await sleep(500);
}

assert.ok(target, `Electron DevTools endpoint did not become available: ${endpoint}`);

const debuggerUrl = new URL(target.webSocketDebuggerUrl);
debuggerUrl.hostname = "127.0.0.1";
const socket = new WebSocket(debuggerUrl.toString());
await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Timed out opening Electron DevTools WebSocket.")), 10_000);
  socket.addEventListener("open", () => {
    clearTimeout(timer);
    resolve();
  }, { once: true });
  socket.addEventListener("error", () => {
    clearTimeout(timer);
    reject(new Error("Unable to connect to Electron DevTools WebSocket."));
  }, { once: true });
});

let nextId = 1;

function evaluateOnce(expression) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    let onMessage;
    const timer = setTimeout(() => {
      if (onMessage) socket.removeEventListener("message", onMessage);
      reject(new Error("Timed out evaluating the desktop page."));
    }, 5_000);
    onMessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== id) return;
      clearTimeout(timer);
      socket.removeEventListener("message", onMessage);
      if (message.error) {
        reject(new Error(message.error.message));
        return;
      }

      // CDP represents rejected promises and renderer exceptions in
      // exceptionDetails. Error objects are non-enumerable, so
      // returnByValue can otherwise reduce them to an empty object and hide
      // the actual IPC failure behind a misleading status-shape assertion.
      const exceptionDetails = message.result?.exceptionDetails;
      if (exceptionDetails) {
        const exception = exceptionDetails.exception;
        const description =
          exception?.description ??
          exceptionDetails.text ??
          exception?.value ??
          "The desktop renderer evaluation failed.";
        reject(new Error(String(description)));
        return;
      }

      resolve(message.result?.result?.value);
    };

    socket.addEventListener("message", onMessage);
    socket.send(JSON.stringify({
      id,
      method: "Runtime.evaluate",
      params: {
        expression,
        returnByValue: true,
        awaitPromise: true,
      },
    }));
  });
}

function isTransientNavigationContextError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return /cannot find default execution context|execution context was destroyed|inspected target navigated or closed/i.test(message);
}

async function evaluate(expression) {
  let lastNavigationError = null;

  while (Date.now() < deadline) {
    try {
      return await evaluateOnce(expression);
    } catch (error) {
      if (!isTransientNavigationContextError(error)) throw error;
      lastNavigationError = error;
      await sleep(150);
    }
  }

  throw (lastNavigationError ?? new Error("Timed out waiting for the desktop renderer context."));
}

let pageState = null;
let localRuntimeStatus = null;

try {
  while (Date.now() < deadline) {
    pageState = await evaluate(`({
      bodyText: document.body?.innerText ?? "",
      retryHref: document.getElementById("retry-link")?.href ?? "",
      protocol: window.location.protocol,
      desktopBridgeAvailable: typeof window.tenvikDesktop === "object" && typeof window.tenvikDesktop.checkForUpdates === "function" && typeof window.tenvikDesktop.downloadUpdate === "function" && typeof window.tenvikDesktop.installUpdate === "function" && typeof window.tenvikDesktop.getSiteRuntimeStatus === "function",
      updateCentreAvailable: Boolean(document.getElementById("tenvik-desktop-update-centre")),
      updateToggleText: document.getElementById("tenvik-update-toggle")?.innerText ?? ""
    })`);

    if (pageState?.bodyText?.includes("Let's try that again.") && pageState.updateCentreAvailable) break;
    await sleep(750);
  }

  assert.ok(
    pageState?.bodyText?.includes("Let's try that again."),
    "The installed desktop app did not display the bundled offline fallback.",
  );
  assert.equal(pageState.protocol, "file:", "Offline fallback must be loaded from the locally packaged file.");
  assert.equal(pageState.desktopBridgeAvailable, true, "The packaged desktop preload bridge must be available in the renderer.");

  if (process.platform === "win32") {
    let lastIpcError = null;
    const ipcDeadline = Date.now() + 15_000;
    while (!localRuntimeStatus && Date.now() < ipcDeadline) {
      try {
        localRuntimeStatus = await evaluate("window.tenvikDesktop.getSiteRuntimeStatus()");
      } catch (error) {
        lastIpcError = error;
        await sleep(500);
      }
    }
    assert.ok(
      localRuntimeStatus,
      `Electron could not obtain local service status over named-pipe IPC: ${lastIpcError instanceof Error ? lastIpcError.message : "no response"}`,
    );
    assert.equal(localRuntimeStatus.state, "running", "The local site service must answer the desktop IPC status request.");
    assert.equal(localRuntimeStatus.configured, true, "The installed service must load its provisioned settings.");
    assert.equal(localRuntimeStatus.routerCount, 0, "A clean installation must not invent local router credentials.");
    assert.equal(localRuntimeStatus.managementEnrolled, false, "A clean installation must not claim a cloud management identity.");
    assert.equal("token" in localRuntimeStatus, false, "The local status response must never expose connector tokens.");
    assert.equal("password" in localRuntimeStatus, false, "The local status response must never expose router passwords.");
  } else {
    console.log(`Skipping Windows named-pipe IPC assertion on ${process.platform}; this transport is Windows-only.`);
  }
  assert.equal(pageState.updateCentreAvailable, true, "The desktop update centre must render over the bundled offline fallback.");
  assert.match(pageState.updateToggleText, /Updates/, "The desktop update centre must expose its persistent Updates control.");
  await evaluate('document.getElementById("tenvik-update-toggle")?.click()');
  const updatePanel = await evaluate(`({
    visible: document.getElementById("tenvik-update-panel")?.hidden === false,
    checkControlExists: Boolean(document.getElementById("tenvik-update-check"))
  })`);
  assert.equal(updatePanel.visible, true, "The Updates control must open the update centre.");
  assert.equal(updatePanel.checkControlExists, true, "The update centre must include a manual update-check control.");
  assert.ok(
    pageState.retryHref.startsWith(expectedRetryPrefix),
    `Offline retry link did not use the configured app URL: ${pageState.retryHref}`,
  );

  console.log("Desktop install smoke test passed: offline fallback, secure updater bridge, in-app update centre, and retry URL are correct.");
} catch (error) {
  console.error("Desktop smoke test diagnostic snapshot:");
  console.error(JSON.stringify({
    endpoint,
    platform: process.platform,
    pageState,
    localRuntimeStatus,
  }, null, 2));
  throw error;
} finally {
  socket.close();
}
