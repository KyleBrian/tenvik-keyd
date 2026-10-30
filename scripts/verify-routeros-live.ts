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
  section("6. idempotency — apply again, nothing should change");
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
  check(
    "second apply is a no-op",
    second.every((c) => c.action === "unchanged"),
    second.map((c) => `${c.step}=${c.action}`).join(", "),
  );

  // -------------------------------------------------------------------------
  section("7. write path — create a hotspot user and a PPPoE secret");
  // -------------------------------------------------------------------------
  try {
    const user = await client.addHotspotUser({
      name: "tenvik-probe-user",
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
      name: "tenvik-probe-pppoe",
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
    hotspotAfter.some((r) => r["name"] === "tenvik-probe-user") &&
      pppAfter.some((r) => r["name"] === "tenvik-probe-pppoe"),
    "read-back found the rows we just wrote",
  );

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
  process.exitCode = 1;
});
