/**
 * MNDP discovery without the API.
 *
 * WHY THIS EXISTS
 *
 * Everything the platform knows about a router it learns by logging in to a
 * router. `lib/network/discovery` reads `/ip/neighbor/print`, which means
 * RouterOS does the neighbour discovery for us — and it means a router that
 * has no IP address is invisible, because there is nothing to log in to.
 *
 * That is exactly the state a new router arrives in. Out of the box, before
 * anybody has configured it, a MikroTik announces itself over MNDP
 * (MikroTik Neighbor Discovery Protocol) — a broadcast on UDP 5678 that
 * carries its MAC address, its board, its version and, if it has one, its
 * address. No credentials, no IP on our side, no API.
 *
 * So this script is the missing first step of zero-touch: point a laptop at
 * the switch port, run it, and see what is actually on the wire.
 *
 *   node scripts/mndp-listen.mjs            # listen for 30 seconds
 *   node scripts/mndp-listen.mjs 60         # listen for a minute
 *
 * It is a diagnostic, deliberately. It prints every TLV it receives, decoded
 * as text where the bytes are text and as hex where they are not, because the
 * point is to find out what this device sends rather than to assume a
 * specification.
 */
import { createSocket } from "node:dgram";

const SECONDS = Number(process.argv[2] || 30);

/**
 * The TLV types, as far as they are known.
 *
 * MikroTik does not publish a complete table and the numbers have moved
 * between versions, so this map is a convenience: an unknown type is still
 * printed, with its number, so a higher version of RouterOS shows up as a
 * line of output rather than as silence.
 */
const TYPES = {
  0x0001: "mac",
  0x0002: "identity",
  0x0003: "version",
  0x0004: "platform",
  0x0005: "software-id",
  0x0006: "board",
  0x0007: "unpack",
  0x0008: "ipv6",
  0x0009: "uptime",
  0x000a: "sequence",
  0x000b: "software-id",
  0x000c: "board",
  0x000d: "ipv4",
  0x000e: "unpack",
  0x000f: "ipv6",
  0x0010: "interface-name",
  0x0011: "ipv4",
  0x0012: "uptime",
};

function printable(buffer) {
  // Text if every byte is a printable ASCII character, otherwise hex.
  const isText = buffer.every((byte) => byte === 0 || (byte >= 0x20 && byte <= 0x7e));
  return isText
    ? JSON.stringify(buffer.toString("utf8").replace(/\0+$/, ""))
    : buffer.toString("hex").match(/.{1,2}/g).join(":");
}

function decodeTlvs(buffer) {
  const out = [];
  let offset = 0;
  while (offset + 4 <= buffer.length) {
    const type = buffer.readUInt16BE(offset);
    const length = buffer.readUInt16BE(offset + 2);
    offset += 4;
    if (offset + length > buffer.length) break;
    const value = buffer.subarray(offset, offset + length);
    offset += length;

    let rendered = printable(value);
    if (type === 0x0001 && length === 6) {
      rendered = [...value].map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(":");
    } else if (length === 4 && (type === 0x0009 || type === 0x0012)) {
      const seconds = value.readUInt32LE(0);
      rendered = `${rendered}  (${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ${seconds % 60}s)`;
    }

    out.push({
      type,
      name: TYPES[type] ?? `unknown(0x${type.toString(16).padStart(4, "0")})`,
      length,
      rendered,
    });
  }
  return out;
}

const socket = createSocket({ type: "udp4", reuseAddr: true });

const seen = new Set();
let packets = 0;

socket.on("message", (message, remote) => {
  packets += 1;
  const tlvs = decodeTlvs(message);

  const mac = tlvs.find((t) => t.name === "mac")?.rendered ?? "";

  console.log(
    `\n--- packet ${packets} from ${remote.address}:${remote.port} (${message.length} bytes) ---`,
  );
  for (const tlv of tlvs) {
    console.log(
      `  ${tlv.name.padEnd(16)} len=${String(tlv.length).padEnd(3)} ${tlv.rendered}`,
    );
  }
  if (!seen.has(mac)) {
    seen.add(mac);
    console.log(`  >>> new device: ${mac}`);
  }
});

socket.on("error", (error) => {
  console.error(`socket error: ${error.message}`);
  if (error.message.includes("EADDRINUSE")) {
    console.error(
      "\nPort 5678 is already in use. Something else is listening for MNDP\n" +
        "(Winbox and the MikroTik app both do). Close it and run this again.",
    );
  }
  process.exit(1);
});

socket.bind(5678, () => {
  socket.setBroadcast(true);
  console.log(`listening for MNDP on UDP 5678 for ${SECONDS}s...`);
  console.log("(plug the laptop into the router; it announces on link-up and then periodically)\n");
});

setTimeout(() => {
  console.log(
    `\n${packets === 0 ? "no MNDP packets seen" : `${packets} packet(s) from ${seen.size} device(s)`}`,
  );
  if (packets === 0) {
    console.log("");
    console.log("Nothing arrived. In order of likelihood:");
    console.log("  1. MNDP is disabled on the router (IP > Neighbors > Discovery Settings).");
    console.log("  2. The laptop is not on the same layer-2 segment as the router.");
    console.log("  3. A firewall on this machine dropped the broadcast.");
    console.log("  4. Something else already holds UDP 5678.");
  }
  socket.close();
  process.exit(0);
}, SECONDS * 1000);
