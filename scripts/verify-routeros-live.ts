/**
 * Prove the RouterOS client against a real router.
 *
 * The unit tests in lib/network/routeros.test.ts replace `command()` with a
 * table of canned replies, so they prove the decisions are right but say
 * nothing about the wire: the MD5 challenge-response handshake, the
 * length-prefixed sentence framing, and the way a reply is split into rows.
 * Those are the parts that only a real RouterOS can answer.
 *
 * This script talks to a real router and prints what happened at every
 * step. It never throws on a failed check — it reports, because a proof that
 * stops at the first failure hides the failures after it.
 *
 *   pnpm exec tsx scripts/verify-routeros-live.ts \
 *     --host 127.0.0.1 --port 8729 \
 *     --user admin --password secret --radius-ip 10.0.2.2
 */
import { RouterOsClient, testRouterConnection } from "../lib/network/routeros";

function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index !== -1 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

const host = arg("host", "127.0.0.1")!;
const port = Number(arg("port", "8728")!);
const username = arg("user", "admin")!;
const password = arg("password", "")!;
const radiusIp = arg("radius-ip", "10.0.2.2")!;
const secret = arg("secret", "tenvik-shared-secret")!;
const coaPort = Number(arg("coa-port", "3799")!);

let failures = 0;
let checks = 0;

function check(name: string, ok: boolean, detail: string): void {
  checks += 1;
  if (!ok) failures += 1;
  const mark = ok ? "PASS" : "FAIL";
  console.log(`  [${mark}] ${name}${detail ? ` — ${detail}` : ""}`);
}

function section(title: string): void {
  console.log(`\n=== ${title} ===`);
}

async function main() {
  console.log(`target        : ${host}:${port}`);
  console.log(`user          : ${username}`);
  console.log(`radius server : ${radiusIp}`);
  console.log(`coa port      : ${coaPort}`);

  // -------------------------------------------------------------------------
  section("1. login (MD5 challenge-response over a real socket)");
  // -------------------------------------------------------------------------
  const client = new RouterOsClient({ host, port, username, password });
  const startedLogin = Date.now();
  try {
    await client.login();
    check("login", true, `authenticated in ${Date.now() - startedLogin}ms`);
  } catch (err) {
    check("login", false, err instanceof Error ? err.message : String(err));
    console.log("\nCannot continue without a session.");

    // The socket is already open — login() connects before it authenticates —
    // so returning here without closing it leaves a live TCP handle holding
    // the Node event loop open. The process then does not exit: it sits there
    // after printing its verdict, and in CI that is a timeout rather than the
    // failure that actually happened. Close it and let the exit code speak.
    client.close();
    process.exitCode = 1;
    return;
  }

  // -------------------------------------------------------------------------
  section("2. identity read");
  // -------------------------------------------------------------------------
  const resource = await client.systemResource();
  console.log(`  version    : ${resource["version"]}`);
  console.log(`  board-name : ${resource["board-name"]}`);
  console.log(`  uptime     : ${resource["uptime"]}`);
  console.log(`  cpu        : ${resource["cpu"]}`);
  check(
    "router identifies itself",
    Boolean(resource["version"] && resource["board-name"]),
    `${resource["version"]} / ${resource["board-name"]}`,
  );

  // -------------------------------------------------------------------------
  section("3. multi-row read (the sentence splitter)");
  // -------------------------------------------------------------------------
  // A router that answers with more than one row is the normal case: a
  // hotspot with five users, a DHCP server with forty leases. If the client
  // cannot split one TCP segment into separate sentences, every row after
  // the first is lost or merged, and every list the platform shows the
  // operator is quietly wrong.
  const hotspotUsers = await client.command(["/ip/hotspot/user/print"]);
  const pppSecrets = await client.command(["/ppp/secret/print"]);
  const dhcpLeases = await client.command(["/ip/dhcp-server/lease/print"]);
  const radiusClients = await client.command(["/radius/print"]);

  console.log(`  /ip/hotspot/user/print        -> ${hotspotUsers.length} row(s)`);
  console.log(`  /ppp/secret/print             -> ${pppSecrets.length} row(s)`);
  console.log(`  /ip/dhcp-server/lease/print   -> ${dhcpLeases.length} row(s)`);
  console.log(`  /radius/print                 -> ${radiusClients.length} row(s)`);

  for (const row of hotspotUsers.slice(0, 5)) {
    console.log(`      hotspot user: name=${row["name"]} .id=${row[".id"]}`);
  }

  // -------------------------------------------------------------------------
  section("4. apply — configureRadius writes to the router");
  // -------------------------------------------------------------------------
  const changes = await client.configureRadius({
    serverIp: radiusIp,
    secret,
    coaPort,
  });
  for (const change of changes) {
    console.log(
      `  ${change.action.toUpperCase().padEnd(9)} ${change.step} ${change.detail ?? ""}`,
    );
  }
  check(
    "every wiring step succeeded",
    changes.every((c) => c.action !== "failed"),
    changes.filter((c) => c.action === "failed").map((c) => c.detail).join("; "),
  );

  // -------------------------------------------------------------------------
  section("5. verify — read the wiring back");
  // -------------------------------------------------------------------------
  const checksOut = await client.verifyRadiusWiring({ serverIp: radiusIp, coaPort });
  for (const item of checksOut) {
    check(item.step, item.ok, item.detail);
  }

  // -------------------------------------------------------------------------
  section("6. idempotency — apply again, nothing new is created");
  // -------------------------------------------------------------------------
  const second = await client.configureRadius({
    serverIp: radiusIp,
    secret,
    coaPort,
  });
  for (const change of second) {
    console.log(
      `  ${change.action.toUpperCase().padEnd(9)} ${change.step} ${change.detail ?? ""}`,
    );
  }

  // The radius-client step ALWAYS reports "updated", and that is correct
  // behaviour, not a bug: RouterOS never returns a shared secret in print
  // output, so the client cannot tell whether the stored secret is the one it
  // wants, and rewrites it every time (see configureRadius in
  // lib/network/routeros.ts).
  //
  // This check used to assert that every step said "unchanged". That can
  // never be true against any router, real or simulated, so the proof could
  // never pass — and a proof that can never pass is not a proof, it is a
  // script nobody runs. The property that actually matters is the one below:
  // a second run creates nothing and breaks nothing.
  const radiusAfter = await client.command(["/radius/print"]);
  const matching = radiusAfter.filter((row) => row["address"] === radiusIp);

  check(
    "second apply creates nothing and fails nothing",
    second.every((c) => c.action !== "created" && c.action !== "failed"),
    second.map((c) => `${c.step}=${c.action}`).join(", "),
  );

  check(
    "still exactly one RADIUS client for that server",
    matching.length === 1,
    `${matching.length} entr${matching.length === 1 ? "y" : "ies"}`,
  );

  const wiringAgain = await client.verifyRadiusWiring({ serverIp: radiusIp, coaPort });
  check(
    "the wiring still verifies after a second apply",
    wiringAgain.every((item) => item.ok),
    wiringAgain.filter((item) => !item.ok).map((item) => item.step).join("; ") ||
      "all checks pass",
  );

  // -------------------------------------------------------------------------
  section("7. write path — create a hotspot user and a PPPoE secret");
  // -------------------------------------------------------------------------
  //
  // The names carry the run's timestamp, and the rows are removed again at the
  // end of the section.
  //
  // The first version used fixed names ("tenvik-probe-user") and left them
  // behind. The second run against the same router then failed with
  // `failure: already have user with this name for this server` — so the
  // script could only ever be run once per router, and the failure it produced
  // on every later run had nothing to do with the client it was testing. A
  // proof that dirties the thing it is proving is a proof you stop running.
  const suffix = Date.now().toString(36).slice(-6);
  const hotspotName = `tenvik-probe-${suffix}`;
  const pppName = `tenvik-pppoe-${suffix}`;

  try {
    const user = await client.addHotspotUser({
      name: hotspotName,
      password: "probe-secret",
    });
    check("addHotspotUser", Boolean(user[".id"]), `.id=${user[".id"]}`);
  } catch (err) {
    check(
      "addHotspotUser",
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  try {
    const secretRow = await client.addPppSecret({
      name: pppName,
      password: "probe-secret",
    });
    check("addPppSecret", Boolean(secretRow[".id"]), `.id=${secretRow[".id"]}`);
  } catch (err) {
    check(
      "addPppSecret",
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // Re-read: the row we just wrote must be visible, and its siblings too.
  const hotspotAfter = await client.command(["/ip/hotspot/user/print"]);
  const pppAfter = await client.command(["/ppp/secret/print"]);
  console.log(`  hotspot users after write : ${hotspotAfter.length}`);
  console.log(`  ppp secrets after write  : ${pppAfter.length}`);
  check(
    "written rows are visible",
    hotspotAfter.some((r) => r["name"] === hotspotName) &&
      pppAfter.some((r) => r["name"] === pppName),
    "read-back found the rows we just wrote",
  );

  // Leave the router as it was found.
  try {
    await client.removeHotspotUser(hotspotName);
    await client.removePppSecret(pppName);
    const cleanHotspot = await client.command(["/ip/hotspot/user/print"]);
    const cleanPpp = await client.command(["/ppp/secret/print"]);
    check(
      "the probe rows were removed again",
      !cleanHotspot.some((r) => r["name"] === hotspotName) &&
        !cleanPpp.some((r) => r["name"] === pppName),
      "the router is back as it was",
    );
  } catch (err) {
    check(
      "the probe rows were removed again",
      false,
      err instanceof Error ? err.message : String(err),
    );
  }

  // -------------------------------------------------------------------------
  section("8. live sessions");
  // -------------------------------------------------------------------------
  const pppActive = await client.activePppSessions();
  const hotspotActive = await client.activeHotspotUsers();
  console.log(`  active PPPoE sessions   : ${pppActive.length}`);
  console.log(`  active hotspot sessions : ${hotspotActive.length}`);

  // -------------------------------------------------------------------------
  section("9. testRouterConnection (the dashboard's connectivity test)");
  // -------------------------------------------------------------------------
  const result = await testRouterConnection({
    host,
    port,
    username,
    password,
    radiusIp,
  });
  console.log(`  ok        : ${result.ok}`);
  console.log(`  model     : ${result.model}`);
  console.log(`  version   : ${result.version}`);
  console.log(`  duration  : ${result.durationMs}ms`);
  if (result.error) console.log(`  error     : ${result.error}`);
  check("testRouterConnection", result.ok, result.error ?? "ok");

  client.close();

  console.log(`\n=== ${checks - failures}/${checks} checks passed ===`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("\nScript crashed:", err);
  // Exit rather than set a code. A crash can happen with the socket still
  // open — an unhandled `!trap` in one of the reads, for instance — and an
  // open socket keeps the event loop alive. The script would then print its
  // crash and refuse to die, which in CI is a timeout that hides the crash.
  process.exit(1);
});
