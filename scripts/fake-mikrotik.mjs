/**
 * A MikroTik, written from the protocol.
 *
 * A development aid: it answers the reads the discovery engine makes and
 * nothing else, so the discovery can be exercised — by hand, or by the
 * smoke test — without a router on the desk.
 *
 * The addresses it advertises are loopback addresses (127.0.0.2 and
 * friends) because that is where it can actually be reached on a
 * development machine: every one of them is a real, connectable address
 * in 127.0.0.0/8, and it listens on all interfaces.
 */
import { createServer } from "node:net";

function encodeWord(text) {
  const body = Buffer.from(text, "utf8");
  const len = body.length;
  let prefix;
  if (len < 0x80) prefix = Buffer.from([len]);
  else if (len < 0x4000) prefix = Buffer.from([0x80 | (len >> 8), len & 0xff]);
  else prefix = Buffer.from([0xc0 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
  return Buffer.concat([prefix, body]);
}

const sentence = (words) =>
  Buffer.concat([...words.map(encodeWord), Buffer.from([0x00])]);

function decode(buf) {
  const words = [];
  let offset = 0;
  while (offset < buf.length) {
    const first = buf[offset];
    let len, size;
    if ((first & 0x80) === 0x00) { len = first; size = 1; }
    else if ((first & 0xc0) === 0x80) { len = ((first & 0x3f) << 8) + buf[offset + 1]; size = 2; }
    else { len = ((first & 0x1f) << 16) + (buf[offset + 1] << 8) + buf[offset + 2]; size = 3; }
    if (buf.length < offset + size + len) return null;
    words.push(buf.subarray(offset + size, offset + size + len).toString("utf8"));
    offset += size + len;
    if (len === 0) return { words, size: offset };
  }
  return null;
}

const REPLIES = {
  "/ip/neighbor/print": [
    [
      "=interface=ether2", "=ip-address=127.0.0.2", "=mac-address=D4:CA:6D:AA:BB:CC",
      "=identity=branch-core", "=platform=MikroTik", "=board=CCR2004-1G-12S+2XS",
      "=version=7.14.3", "=unmanaged=no",
    ],
    [
      "=interface=ether3", "=ip-address=127.0.0.3", "=identity=core-sw",
      "=system-description=Cisco IOS Software, C2960 Software", "=system-type=Cisco IOS Software",
    ],
  ],
  "/ip/dhcp-server/lease/print": [
    [
      "=address=127.0.0.50", "=mac-address=8C:85:90:11:22:33", "=host-name=laptop-jo",
      "=server=dhcp-main", "=status=bound",
    ],
  ],
  "/ip/arp/print": [
    [
      "=address=127.0.0.50", "=mac-address=8C:85:90:11:22:33", "=interface=ether2",
      "=complete=yes", "=dynamic=yes",
    ],
  ],
  "/ip/address/print": [
    ["=address=127.0.0.1", "=interface=ether1", "=network=127.0.0.0/24"],
  ],
  "/interface/print": [
    ["=name=ether1", "=type=ether", "=running=true", "=mac-address=48:A9:8A:00:00:01", "=arp=enabled"],
    ["=name=api", "=type=api", "=running=true", "=mac-address=00:00:00:00:00:00"],
    ["=name=www-ssl", "=type=www-ssl", "=running=true"],
  ],
  "/system/resource/print": [
    ["=version=7.14.3", "=board-name=CCR2004-1G-12S+2XS", "=serial-number=HX23456"],
  ],
};

const PORT = Number(process.argv[2] || 8800);

createServer((socket) => {
  let buffer = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const s = decode(buffer);
      if (!s) break;
      buffer = buffer.subarray(s.size);
      const command = s.words[0];
      if (command === "/login") { socket.write(sentence(["!done"])); continue; }
      const rows = REPLIES[command];
      if (!rows) { socket.write(sentence(["!trap", "=message=no such command"])); continue; }
      for (const row of rows) socket.write(sentence(["!re", ...row]));
      socket.write(sentence(["!done"]));
    }
  });
  socket.on("error", () => {});
}).listen(PORT, "0.0.0.0", () => console.log(`fake MikroTik on ${PORT}`));
