import assert from "node:assert/strict";
import test from "node:test";
import {
  hotspotDestination,
  hotspotRouterHost,
  matchesHotspotRouterHost,
  validatedRouterLoginUrl,
  routerOsChapResponse,
  buildRouterOsLoginHtml,
  hotspotPortalProfilesReady,
  hotspotPortalLoginPagesReady,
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


test("builds RouterOS HTTP-CHAP response from octal-escaped challenge bytes", () => {
  const challenge = "\\000\\001\\002\\003\\004\\005\\006\\007\\010\\011\\012\\013\\014\\015\\016\\017";
  assert.equal(
    routerOsChapResponse("\\001", "boston", challenge),
    "44e455dbada6320a04cce5aa4a8bcf55",
  );
});

test("refuses malformed or incomplete CHAP challenges instead of sending plaintext", () => {
  assert.equal(routerOsChapResponse(null, "secret", "\\000"), null);
  assert.equal(routerOsChapResponse("\\001", "secret", "\\000\\\\bad"), null);
  assert.equal(routerOsChapResponse("\\001", "secret", "\\000"), null);
});


test("accepts RouterOS link-orig as a normal URL and keeps legacy base64 URLs", () => {
  assert.equal(
    hotspotDestination("https://example.com/welcome?from=hotspot"),
    "https://example.com/welcome?from=hotspot",
  );
  assert.equal(
    hotspotDestination(btoa("https://example.com/welcome")),
    "https://example.com/welcome",
  );
});

test("builds a local RouterOS redirect page that forwards CHAP and router identity", () => {
  const html = buildRouterOsLoginHtml("https://v0-tenvikisup.vercel.app/hotspot/demo", "router-id");
  assert.match(html, /name="chap-id" value="\$\(chap-id-esc\)"/);
  assert.match(html, /name="chap-challenge" value="\$\(chap-challenge-esc\)"/);
  assert.match(html, /name="link-login" value="\$\(link-login-only-esc\)"/);
  assert.match(html, /name="routerId" value="router-id"/);
  assert.match(html, /action="https:\/\/v0-tenvikisup\.vercel\.app\/hotspot\/demo"/);
});

test("rejects non-HTTPS router portal targets", () => {
  assert.throws(
    () => buildRouterOsLoginHtml("http://v0-tenvikisup.vercel.app/hotspot/demo", "router-id"),
    /HTTPS URL/,
  );
});

test("portal readiness requires every active server profile to be configured", () => {
  const servers = [{ profile: "guest" }, { profile: "staff" }];
  const profile = (name: string) => ({
    name,
    loginBy: "mac-cookie,cookie,http-chap",
    htmlDirectoryOverride: "flash/tenvik-portal",
    addMacCookie: "yes",
    macCookieTimeout: "72h",
    httpCookieLifetime: "72h",
  });
  assert.equal(hotspotPortalProfilesReady(servers, [profile("guest"), profile("staff")]), true);
  assert.equal(hotspotPortalProfilesReady(servers, [profile("guest")]), false);
  assert.equal(hotspotPortalProfilesReady([...servers, { profile: null }], [profile("guest"), profile("staff")]), false);
  assert.equal(hotspotPortalProfilesReady(servers, [
    profile("guest"),
    { ...profile("staff"), macCookieTimeout: "0s" },
  ]), false);
  assert.equal(hotspotPortalProfilesReady(servers, [
    profile("guest"),
    { ...profile("staff"), loginBy: "cookie,http-chap" },
  ]), false);
});

test("portal readiness requires login.html in every active profile directory", () => {
  const profiles = [
    { htmlDirectoryOverride: "flash/tenvik-portal" },
    { htmlDirectoryOverride: "tenvik-portal" },
  ];
  assert.equal(
    hotspotPortalLoginPagesReady(profiles, ["flash/tenvik-portal/login.html", "tenvik-portal/login.html"]),
    true,
  );
  assert.equal(hotspotPortalLoginPagesReady(profiles, ["flash/tenvik-portal/login.html"]), false);
  assert.equal(hotspotPortalLoginPagesReady([], []), false);
});

test("URL-escapes all RouterOS variables before embedding them in HTML attributes", () => {
  const html = buildRouterOsLoginHtml("https://v0-tenvikisup.vercel.app/hotspot/demo", "router-id");
  for (const variable of [
    "link-login-only",
    "link-orig",
    "chap-id",
    "chap-challenge",
    "mac",
    "ip",
    "username",
  ]) {
    assert.ok(html.includes(`$(${variable}-esc)`));
    assert.ok(!html.includes(`$(${variable})`));
  }
});
