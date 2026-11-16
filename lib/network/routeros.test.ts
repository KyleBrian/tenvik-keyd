/**
 * Tests for the RADIUS wiring writer and verifier.
 *
 * The real client speaks the RouterOS protocol over a TCP socket. Both
 * methods under test only need the public `command` method, so the tests
 * replace it with a table of canned replies: no router, no socket, no
 * timers, and the whole file runs in milliseconds.
 *
 * The point of these tests is not that the commands look right. It is that
 * a half-configured router is described honestly: an operator who is told
 * "the hotspot profile is not wired" can go and fix it, and an operator
 * who is told "all good" can believe it.
 */
import { describe, it, expect } from "vitest";
import { RouterOsClient, type RouterOsReply } from "./routeros";

type Replies = Record<string, RouterOsReply[]>;

/**
 * A router whose answers are scripted.
 *
 * Every command is recorded so a test can assert what was actually sent,
 * and any path listed in `failures` throws instead of answering, which is
 * how a router that refuses one command behaves.
 */
class FakeRouter extends RouterOsClient {
  /** Every command sent to the router, in order. */
  readonly sent: string[][] = [];

  constructor(
    private readonly replies: Replies,
    private readonly failures: Record<string, string> = {},
  ) {
    super({ host: "router.test", username: "admin", password: "unused" });
  }

  async command(words: string[]): Promise<RouterOsReply[]> {
    this.sent.push(words);
    const path = words[0] ?? "";
    const failure = this.failures[path];
    if (failure !== undefined) throw new Error(failure);
    return this.replies[path] ?? [];
  }

  /** The command paths that were sent, in order. */
  paths(): string[] {
    return this.sent.map((words) => words[0] ?? "");
  }

  /** The commands sent to one path. */
  sentTo(path: string): string[][] {
    return this.sent.filter((words) => words[0] === path);
  }
}

/** A router that is already wired the way the platform wants it. */
const WIRED: Replies = {
  "/radius/print": [{ ".id": "*1", address: "10.0.0.1", "use-radius": "yes" }],
  "/ppp/aaa/print": [{ "use-radius": "yes" }],
  "/ip/hotspot/profile/print": [
    { ".id": "*2", name: "default", "use-radius": "yes" },
  ],
  "/radius/incoming/print": [{ accept: "yes", port: "3799" }],
};

/** A router that has never heard of the platform's RADIUS server. */
const UNWIRED: Replies = {
  "/radius/print": [],
  "/ppp/aaa/print": [{ "use-radius": "no" }],
  "/ip/hotspot/profile/print": [],
  "/radius/incoming/print": [{ accept: "no", port: "1812" }],
};

const TARGET = { serverIp: "10.0.0.1", secret: "s3cret" };

/**
 * A router that reports its flags as "true" instead of "yes".
 *
 * RouterOS answers "yes" and "no", but some versions and some hand-written
 * scripts write "true". Both spellings mean the same thing, and the readers
 * and the writer have to agree on that â€” a router that the writer calls
 * "unchanged" while a reader calls "not wired" is a contradiction the
 * operator cannot resolve.
 */
const TRUTHY: Replies = {
  "/radius/print": [{ ".id": "*1", address: "10.0.0.1", "use-radius": "true" }],
  "/ppp/aaa/print": [{ "use-radius": "true" }],
  "/ip/hotspot/profile/print": [
    { ".id": "*2", name: "default", "use-radius": "true" },
  ],
  "/radius/incoming/print": [{ accept: "yes", port: "3799" }],
};

describe("configureRadius", () => {
  it("creates a RADIUS client when the router has none", async () => {
    const router = new FakeRouter({ ...UNWIRED });
    const changes = await router.configureRadius(TARGET);

    // Only two parameters, and that is the point.
//
// "use-radius" is not a /radius parameter on any RouterOS version, and
// "radius-version" exists on v7 only. A 6.47 router rejects the whole
// sentence with a trap saying "unknown parameter", so the RADIUS client was
// never created at all - confirmed against an RB941-2nD.
    expect(router.sent).toContainEqual([
      "/radius/add",
      "=address=10.0.0.1",
      "=secret=s3cret",
    ]);
    expect(changes[0]).toEqual({
      step: "radius client",
      action: "created",
      detail: "10.0.0.1",
    });
  });

  it("updates the existing RADIUS client instead of adding a second one", async () => {
    const router = new FakeRouter({ ...WIRED });
    const changes = await router.configureRadius(TARGET);

    expect(router.sent).toContainEqual([
      "/radius/set",
      "=.id=*1",
      "=secret=s3cret",
    ]);
    // A second entry would leave the router authenticating against two
    // servers, and the operator would not know which one answers.
    expect(router.paths()).not.toContain("/radius/add");
    expect(changes[0]).toMatchObject({
      step: "radius client",
      action: "updated",
    });
  });

  it("matches the RADIUS client by address, not by position", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/radius/print": [
        { ".id": "*7", address: "192.168.1.1", "use-radius": "yes" },
        { ".id": "*8", address: "10.0.0.1", "use-radius": "yes" },
      ],
    });
    await router.configureRadius(TARGET);

    expect(router.sent).toContainEqual([
      "/radius/set",
      "=.id=*8",
      "=secret=s3cret",
    ]);
    expect(router.paths()).not.toContain("/radius/add");
  });

  it("rewrites the shared secret even when the client already exists", async () => {
    // RouterOS never returns a secret in print output, so the writer cannot
    // know whether the stored one is the one the platform thinks it is.
    // Writing it again is the only way to be sure the two agree.
    const router = new FakeRouter({ ...WIRED });
    await router.configureRadius(TARGET);

    const set = router.sentTo("/radius/set")[0] ?? [];
    expect(set).toContain("=secret=s3cret");
  });

  it("turns RADIUS on for PPPoE", async () => {
    const router = new FakeRouter({ ...UNWIRED });
    const changes = await router.configureRadius(TARGET);

    expect(router.sent).toContainEqual(["/ppp/aaa/set", "=use-radius=yes"]);
    expect(changes[1]).toMatchObject({
      step: "ppp use-radius",
      action: "updated",
    });
  });

  it("reports the PPP step as unchanged when PPPoE already uses RADIUS", async () => {
    const router = new FakeRouter({ ...WIRED });
    const changes = await router.configureRadius(TARGET);

    expect(changes[1]).toMatchObject({
      step: "ppp use-radius",
      action: "unchanged",
    });
  });

  it("reads a flag written as \"true\" the same way it reads \"yes\"", async () => {
    const router = new FakeRouter({ ...TRUTHY });
    const changes = await router.configureRadius(TARGET);

    // The writer and the reader have to agree. If the writer called this
    // "updated" while the reader called the same router "not wired", the
    // operator would be told two different things about one machine.
    expect(changes[1]).toMatchObject({
      step: "ppp use-radius",
      action: "unchanged",
    });
    expect(changes[2]).toMatchObject({
      step: "hotspot use-radius",
      action: "unchanged",
    });
  });

  it("adds a default hotspot profile when the router has none", async () => {
    const router = new FakeRouter({ ...UNWIRED });
    const changes = await router.configureRadius(TARGET);

    expect(router.sent).toContainEqual([
      "/ip/hotspot/profile/add",
      "=name=default",
      "=use-radius=yes",
    ]);
    expect(changes[2]).toMatchObject({
      step: "hotspot use-radius",
      action: "created",
    });
  });

  it("sets RADIUS on the default hotspot profile that already exists", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/ip/hotspot/profile/print": [
        { ".id": "*2", name: "default", "use-radius": "no" },
        { ".id": "*3", name: "other", "use-radius": "no" },
      ],
    });
    const changes = await router.configureRadius(TARGET);

    expect(router.sent).toContainEqual([
      "/ip/hotspot/profile/set",
      "=.id=*2",
      "=use-radius=yes",
    ]);
    expect(router.paths()).not.toContain("/ip/hotspot/profile/add");
    expect(changes[2]).toMatchObject({
      step: "hotspot use-radius",
      action: "updated",
    });
  });

  it("reports the hotspot step as unchanged when the profile already uses RADIUS", async () => {
    const router = new FakeRouter({ ...WIRED });
    const changes = await router.configureRadius(TARGET);

    expect(changes[2]).toMatchObject({
      step: "hotspot use-radius",
      action: "unchanged",
    });
  });

  it("opens the CoA listener on the port it was given, and on 3799 otherwise", async () => {
    const withPort = new FakeRouter({ ...UNWIRED });
    await withPort.configureRadius({ ...TARGET, coaPort: 1813 });
    expect(withPort.sent).toContainEqual([
      "/radius/incoming/set",
      "=accept=yes",
      "=port=1813",
    ]);

    // The router has to listen where the platform actually sends CoA, and
    // the platform's own default is 3799.
    const withoutPort = new FakeRouter({ ...UNWIRED });
    await withoutPort.configureRadius(TARGET);
    expect(withoutPort.sent).toContainEqual([
      "/radius/incoming/set",
      "=accept=yes",
      "=port=3799",
    ]);
  });

  it("reports the CoA step as unchanged when accept and the port both match", async () => {
    const router = new FakeRouter({ ...WIRED });
    const changes = await router.configureRadius(TARGET);

    expect(changes[3]).toMatchObject({
      step: "coa incoming",
      action: "unchanged",
    });
  });

  it("rewrites the CoA port when the router listens somewhere else", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/radius/incoming/print": [{ accept: "yes", port: "1812" }],
    });
    const changes = await router.configureRadius(TARGET);

    expect(router.sent).toContainEqual([
      "/radius/incoming/set",
      "=accept=yes",
      "=port=3799",
    ]);
    expect(changes[3]).toMatchObject({
      step: "coa incoming",
      action: "updated",
    });
  });

  it("one failing step does not stop the others", async () => {
    const router = new FakeRouter(
      { ...WIRED },
      { "/ip/hotspot/profile/print": "no such command prefix" },
    );
    const changes = await router.configureRadius(TARGET);

    expect(changes).toHaveLength(4);
    const failed = changes.find((c) => c.action === "failed");
    expect(failed).toMatchObject({
      step: "hotspot use-radius",
      action: "failed",
    });
    expect(failed?.detail).toContain("no such command prefix");
    // The router still got its PPPoE setting and its CoA listener, which is
    // the whole point of not stopping at the first refusal.
    expect(changes.filter((c) => c.action !== "failed")).toHaveLength(3);
  });

  it("reports one change per step, in order", async () => {
    const router = new FakeRouter({ ...WIRED });
    const changes = await router.configureRadius(TARGET);

    expect(changes.map((c) => c.step)).toEqual([
      "radius client",
      "ppp use-radius",
      "hotspot use-radius",
      "coa incoming",
    ]);
  });

  it("reports the already-correct steps as unchanged on a wired router", async () => {
    const router = new FakeRouter({ ...WIRED });
    const changes = await router.configureRadius(TARGET);

    // The RADIUS client is still reported as "updated" on a router that is
    // already wired, because the secret is written every time.
    expect(changes.map((c) => c.action)).toEqual([
      "updated",
      "unchanged",
      "unchanged",
      "unchanged",
    ]);
  });
});

describe("verifyRadiusWiring", () => {
  it("reports every check as ok when the router is fully wired", async () => {
    const router = new FakeRouter({ ...WIRED });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks).toHaveLength(4);
    expect(checks.every((c) => c.ok)).toBe(true);
  });

  it("fails the radius-client check when the router has no entry for the server IP", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/radius/print": [
        { ".id": "*1", address: "192.168.1.1", "use-radius": "yes" },
      ],
    });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks[0]?.ok).toBe(false);
    // The detail has to name the IP, or the operator has nothing to grep for.
    expect(checks[0]?.detail).toContain("10.0.0.1");
  });

  /**
   * A /radius row carries `disabled`, not `use-radius`.
   *
   * This test used to assert that a /radius entry saying `use-radius: "no"`
   * failed the check. That field does not exist on a /radius row on any
   * RouterOS version - a real 6.47 row is `.id, service, address, secret,
   * authentication-port, accounting-port, timeout, protocol, disabled, ...` -
   * so the check failed on a router that had been wired perfectly, and the
   * operator was told their RADIUS was broken when it was not.
   *
   * `disabled` is the field that actually decides whether the router talks to
   * that server.
   */
  it("fails the radius-client check when the entry is disabled", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/radius/print": [
        { ".id": "*1", address: "10.0.0.1", disabled: "true" },
      ],
    });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.detail).toContain("disabled");
  });

  it("explains the consequence when PPPoE authenticates locally", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/ppp/aaa/print": [{ "use-radius": "no" }],
    });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks[1]?.ok).toBe(false);
    // "use-radius is not yes" is a flag; the operator needs to know that
    // their platform's users are the ones being ignored.
    expect(checks[1]?.detail).toContain("authenticates subscribers locally");
  });

  it("fails the hotspot check when there is no default profile", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/ip/hotspot/profile/print": [],
    });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks[2]?.ok).toBe(false);
    expect(checks[2]?.detail).toContain("no default hotspot profile");
  });

  it("fails the hotspot check when the default profile does not use RADIUS", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/ip/hotspot/profile/print": [
        { ".id": "*2", name: "default", "use-radius": "no" },
      ],
    });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks[2]?.ok).toBe(false);
    expect(checks[2]?.detail).toContain("does not use RADIUS");
  });

  it("fails the CoA check when the router does not accept CoA", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/radius/incoming/print": [{ accept: "no", port: "3799" }],
    });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks[3]?.ok).toBe(false);
    expect(checks[3]?.detail).toContain("cannot be disconnected");
  });

  it("fails the CoA check when the router listens on a different port", async () => {
    const router = new FakeRouter({
      ...WIRED,
      "/radius/incoming/print": [{ accept: "yes", port: "1812" }],
    });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks[3]?.ok).toBe(false);
    // Both numbers belong in the detail: what the router has, and what the
    // platform is going to send to.
    expect(checks[3]?.detail).toContain("1812");
    expect(checks[3]?.detail).toContain("3799");
  });

  it("turns a thrown command into a failed check and keeps going", async () => {
    const router = new FakeRouter(
      { ...WIRED },
      { "/radius/print": "RouterOS command failed: not enough permissions" },
    );
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks).toHaveLength(4);
    expect(checks[0]?.ok).toBe(false);
    expect(checks[0]?.detail).toContain("not enough permissions");
    // The rest of the report is still worth having.
    expect(checks.slice(1).every((c) => c.ok)).toBe(true);
  });

  it("writes nothing", async () => {
    const router = new FakeRouter({ ...WIRED });
    await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    // A "verify" that writes is not verification, it is a slow way of
    // changing the router the operator was checking.
    expect(router.paths()).toEqual([
      "/radius/print",
      "/ppp/aaa/print",
      "/ip/hotspot/profile/print",
      "/radius/incoming/print",
    ]);
    expect(
      router.paths().some((p) => p.endsWith("/set") || p.endsWith("/add")),
    ).toBe(false);
  });

  it("reads a flag written as \"true\" the same way it reads \"yes\"", async () => {
    const router = new FakeRouter({ ...TRUTHY });
    const checks = await router.verifyRadiusWiring({ serverIp: "10.0.0.1" });

    expect(checks).toHaveLength(4);
    expect(checks.every((c) => c.ok)).toBe(true);
  });
});
