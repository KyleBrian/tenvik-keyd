import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const workerSource = readFileSync("public/sw.js", "utf8");

function createHarness({ cached = {}, failOpen = false, failMatch = false, failPut = false, network } = {}) {
  const handlers = new Map();
  const stores = new Map();
  for (const [path, value] of Object.entries(cached)) {
    stores.set(path, value);
  }

  const cache = {
    async addAll() {},
    async match(input) {
      if (failMatch) throw new Error("cache read failed");
      const path = typeof input === "string" ? input : new URL(input.url).pathname;
      return stores.get(path) || null;
    },
    async put(input, response) {
      if (failPut) throw new Error("quota exceeded");
      const path = typeof input === "string" ? input : new URL(input.url).pathname;
      stores.set(path, response);
    },
  };

  const caches = {
    async open() {
      if (failOpen) throw new Error("storage unavailable");
      return cache;
    },
    async keys() { return []; },
    async delete() { return true; },
  };

  const self = {
    location: { origin: "https://tenvik.co.ke" },
    clients: { async claim() {} },
    addEventListener(type, handler) { handlers.set(type, handler); },
    async skipWaiting() {},
  };

  const networkFetch = network || (async () => ({
    ok: true,
    type: "basic",
    body: "network asset",
    clone() { return this; },
  }));

  vm.runInNewContext(workerSource, {
    self,
    caches,
    fetch: networkFetch,
    URL,
    Response,
  });

  return {
    async request({ path, mode = "no-cors", method = "GET" }) {
      const request = { method, mode, url: `https://tenvik.co.ke${path}` };
      let responsePromise;
      let intercepted = false;
      handlers.get("fetch")({
        request,
        respondWith(value) {
          intercepted = true;
          responsePromise = Promise.resolve(value);
        },
      });
      return {
        intercepted,
        response: responsePromise ? await responsePromise : undefined,
      };
    },
    stores,
  };
}

test("API and authentication requests bypass the service worker", async () => {
  const harness = createHarness();
  assert.equal((await harness.request({ path: "/api/subscribers" })).intercepted, false);
  assert.equal((await harness.request({ path: "/auth/callback" })).intercepted, false);
});

test("failed navigations receive the cached offline page", async () => {
  const offline = new Response("offline shell", { status: 200 });
  const harness = createHarness({
    cached: { "/offline.html": offline },
    network: async () => { throw new Error("offline"); },
  });
  const result = await harness.request({ path: "/dashboard?tab=usage", mode: "navigate" });
  assert.equal(result.intercepted, true);
  assert.equal(await result.response.text(), "offline shell");
});

test("pre-cached public shell assets are served while offline", async () => {
  const icon = { body: "cached icon" };
  const harness = createHarness({
    cached: { "/apple-touch-icon.png": icon },
    network: async () => { throw new Error("network should not be used"); },
  });
  const result = await harness.request({ path: "/apple-touch-icon.png?v=2" });
  assert.equal(result.response, icon);
});

test("shell assets fall back to the network when shell cache storage is unavailable", async () => {
  const harness = createHarness({
    failOpen: true,
    network: async () => ({ ok: true, type: "basic", body: "network icon" }),
  });
  const result = await harness.request({ path: "/apple-touch-icon.png" });
  assert.equal(result.intercepted, true);
  assert.equal(result.response.body, "network icon");
});

test("shell assets fall back to the network when cached reads fail", async () => {
  const harness = createHarness({
    failMatch: true,
    network: async () => ({ ok: true, type: "basic", body: "network manifest" }),
  });
  const result = await harness.request({ path: "/site.webmanifest" });
  assert.equal(result.intercepted, true);
  assert.equal(result.response.body, "network manifest");
});

test("static assets still load when cache storage cannot be opened", async () => {
  const harness = createHarness({
    failOpen: true,
    network: async () => ({ ok: true, type: "basic", body: "fresh asset" }),
  });
  const result = await harness.request({ path: "/_next/static/chunks/app.js" });
  assert.equal(result.response.body, "fresh asset");
});

test("static assets still load when cache writes fail", async () => {
  const harness = createHarness({
    failPut: true,
    network: async () => ({ ok: true, type: "basic", body: "fresh asset" }),
  });
  const result = await harness.request({ path: "/_next/static/chunks/app.js" });
  assert.equal(result.response.body, "fresh asset");
});

test("failed static cache reads fall back to the network", async () => {
  const harness = createHarness({
    failMatch: true,
    network: async () => ({ ok: true, type: "basic", body: "fresh asset" }),
  });
  const result = await harness.request({ path: "/_next/static/chunks/app.js" });
  assert.equal(result.response.body, "fresh asset");
});

test("arbitrary uploaded images are not intercepted or cached", async () => {
  const harness = createHarness();
  const result = await harness.request({ path: "/uploads/customer-logo.png" });
  assert.equal(result.intercepted, false);
  assert.equal(harness.stores.size, 0);
});
