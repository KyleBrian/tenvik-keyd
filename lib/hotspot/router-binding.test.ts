import assert from "node:assert/strict";
import test from "node:test";
import {
  hotspotDestination,
  hotspotRouterHost,
  matchesHotspotRouterHost,
  validatedRouterLoginUrl,
} from "./router-binding";

const router = { ipAddress: "192.168.88.1", nasName: "gateway.local" };

test("extracts the host from a valid MikroTik login URL", () => {
  assert.equal(hotspotRouterHost("http://192.168.88.1/login?dst=x"), "192.168.88.1");
  assert.equal(hotspotRouterHost("javascript:alert(1)"), null);
});

test("matches only a registered router address", () => {
  assert.equal(matchesHotspotRouterHost("http://192.168.88.1/login?", router), true);
  assert.equal(matchesHotspotRouterHost("http://gateway.local/login", router), true);
  assert.equal(matchesHotspotRouterHost("https://attacker.example/login", router), false);
  assert.equal(matchesHotspotRouterHost("http://user:pass@192.168.88.1/login", router), false);
});

test("login action retains the registered router origin and strips untrusted query data", () => {
  assert.equal(
    validatedRouterLoginUrl("http://192.168.88.1/login?username=attacker#fragment", router),
    "http://192.168.88.1/login",
  );
  assert.equal(
    validatedRouterLoginUrl("http://attacker.example/login", router),
    null,
  );
  assert.equal(
    validatedRouterLoginUrl("http://192.168.88.1/status", router),
    null,
  );
  assert.equal(
    validatedRouterLoginUrl("http://192.168.88.1:8080/login", router),
    null,
  );
});

test("destination accepts only credential-free HTTP(S) URLs", () => {
  assert.equal(hotspotDestination(btoa("https://example.com/welcome")), "https://example.com/welcome");
  assert.equal(hotspotDestination(btoa("javascript:alert(1)")), null);
  assert.equal(hotspotDestination(btoa("https://user:pass@example.com/")), null);
  assert.equal(hotspotDestination("not-base64!"), null);
});
