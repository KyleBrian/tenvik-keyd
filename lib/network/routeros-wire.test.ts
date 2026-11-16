/**
 * Wire-level tests for the RouterOS client.
 *
 * The other test file for this client replaces `command()` with a table of
 * canned replies, so it proves the decisions are right and says nothing at
 * all about the wire: the length prefix, the sentence terminator, the login
 * handshake and the way a reply is split into rows are never exercised.
 *
 * That is not a theoretical gap. The client once spoke the legacy
 * challenge-response login only, which no RouterOS since v6.43 accepts, and
 * it read a whole TCP segment as one sentence, which merges every row of a
 * listing into one. Both passed the other test file.
 *
 * So this file talks to a RouterOS over a real TCP socket. That RouterOS is
 * written from the protocol description and not from the client, so a
 * mistake in the client cannot hide by being mirrored in the test double.
 *
 * The framing here follows the published protocol:
 *
 *   length < 0x80        one byte:  len
 *   length < 0x4000      two bytes: 0x80 | (len >> 8), len & 0xff
 *   length < 0x200000    three bytes: 0xC0 | (len >> 16), ...
 *   length < 0x10000000  four bytes: 0xE0 | (len >> 24), ...
 *
 * and a sentence ends with a zero-length word.
 */
import { describe, it, expect, afterEach } from "vitest";
import { createServer, type Server, type Socket } from "node:net";
import { createHash } from "node:crypto";
import { RouterOsClient, RouterOsError } from "./routeros";

// ---------------------------------------------------------------------------
// A RouterOS, written from the protocol
// ---------------------------------------------------------------------------

function encodeWord(text: string): Buffer {
  const body = Buffer.from(text, "utf8");
  const len = body.length;
  let prefix: Buffer;
  if (len < 0x80) {
    prefix = Buffer.from([len]);
  } else if (len < 0x4000) {
    prefix = Buffer.from([0x80 | (len >> 8), len & 0xff]);
  } else if (len < 0x200000) {
    prefix = Buffer.from([
      0xc0 | (len >> 16),
      (len >> 8) & 0xff,
      len & 0xff,
    ]);
  } else {
    prefix = Buffer.from([
      0xe0 | (len >> 24),
      (len >> 16) & 0xff,
      (len >> 8) & 0xff,
      len & 0xff,
    ]);
  }
  return Buffer.concat([prefix, body]);
}

function encodeSentence(words: string[]): Buffer {
  return Buffer.concat([...words.map(encodeWord), Buffer.from([0x00])]);
}

/**
 * Read words out of a buffer, independently of the client.
 *
 * Returns the words and how many bytes were consumed, or null when the
 * buffer does not yet hold a whole sentence.
 */
function decodeSentence(buf: Buffer): { words: string[]; size: number } | null {
  const words: string[] = [];
  let offset = 0;

  while (offset < buf.length) {
    const first = buf[offset]!;
    let len: number;
    let size: number;

    if ((first & 0x80) === 0x00) {
      len = first;
      size = 1;
    } else if ((first & 0xc0) === 0x80) {
      if (buf.length < offset + 2) return null;
      len = ((first & 0x3f) << 8) + buf[offset + 1]!;
      size = 2;
    } else if ((first & 0xe0) === 0xc0) {
      if (buf.length < offset + 3) return null;
      len =
        ((first & 0x1f) << 16) +
        (buf[offset + 1]! << 8) +
        buf[offset + 2]!;
      size = 3;
    } else {
      if (buf.length < offset + 4) return null;
      len =
        ((first & 0x0f) << 24) +
        (buf[offset + 1]! << 16) +
        (buf[offset + 2]! << 8) +
        buf[offset + 3]!;
      size = 4;
    }

    if (buf.length < offset + size + len) return null;
    const text = buf.subarray(offset + size, offset + size + len).toString("utf8");
    offset += size + len;

    if (len === 0) return { words, size: offset }; // the terminator
    words.push(text);
  }

  return null;
}

/** What the fake router should answer with. */
type Handler = (words: string[]) => string[][];

class FakeRouter {
  readonly received: string[][] = [];
  readonly rawSent: Buffer[] = [];
  private server: Server;
  private sockets: Socket[] = [];
  private buffers = new Map<Socket, Buffer>();
  port = 0;

  constructor(private readonly handler: Handler) {
    this.server = createServer((socket) => {
      this.sockets.push(socket);
      this.buffers.set(socket, Buffer.alloc(0));
      socket.on("data", (chunk) => {
        this.rawSent.push(chunk);
        const buffer = Buffer.concat([this.buffers.get(socket)!, chunk]);
        let rest = buffer;

        for (;;) {
          const parsed = decodeSentence(rest);
          if (!parsed) break;
          rest = rest.subarray(parsed.size);
          this.received.push(parsed.words);
          const replies = this.handler(parsed.words);
          if (replies.length > 0) {
            // Every sentence of the reply goes out in ONE write, the way a
            // router answering a listing sends them: several rows, one
            // TCP segment.
            socket.write(
              Buffer.concat(replies.map((sentence) => encodeSentence(sentence))),
            );
          }
        }

        this.buffers.set(socket, rest);
      });
      socket.on("error", () => {});
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, "127.0.0.1", resolve);
    });
    const address = this.server.address();
    this.port = typeof address === "object" && address ? address.port : 0;
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      for (const socket of this.sockets) socket.destroy();
      this.sockets = [];
      this.server.close(() => resolve());
    });
  }

  /** How many commands the client actually sent. */
  get commandCount(): number {
    return this.received.filter((w) => w[0]?.startsWith("/") && w[0] !== "/login")
      .length;
  }
}

const CHALLENGE = "93b438ec9b80057c06dd9fe67d56aa9a";

/** The response MikroTik's own documentation gives for that challenge. */
function legacyResponse(password: string, challengeHex = CHALLENGE): string {
  const hash = createHash("md5")
    .update(
      Buffer.concat([
        Buffer.from([0x00]),
        Buffer.from(password, "utf8"),
        Buffer.from(challengeHex, "hex"),
      ]),
    )
    .digest("hex");
  return "00" + hash;
}

const servers: FakeRouter[] = [];
const clients: RouterOsClient[] = [];

afterEach(async () => {
  while (clients.length > 0) {
    clients.pop()!.close();
  }
  while (servers.length > 0) {
    await servers.pop()!.stop();
  }
});

async function startRouter(handler: Handler): Promise<FakeRouter> {
  const router = new FakeRouter(handler);
  servers.push(router);
  await router.start();
  return router;
}

// ---------------------------------------------------------------------------

describe("login", () => {
  it("uses the plain-text method a current router expects", async () => {
    const router = await startRouter((words) => {
      if (words[0] === "/login") return [["!done"]];
      return [["!done", "=version=7.23"]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "s3cret",
    });
    clients.push(client);

    await client.login();

    const login = router.received[0]!;
    expect(login[0]).toBe("/login");
    expect(login).toContain("=name=admin");
    expect(login).toContain("=password=s3cret");

    client.close();
  });

  it("completes the legacy challenge-response when the router asks for it", async () => {
    const router = await startRouter((words) => {
      if (words[0] !== "/login") return [["!done"]];
      // A router from before v6.43 answers every login with a challenge,
      // whichever password was sent, and only stops when it is given the
      // challenge response.
      if (words.some((w) => w.startsWith("=response="))) return [["!done"]];
      return [["!done", `=ret=${CHALLENGE}`]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "old-router",
    });
    clients.push(client);

    await client.login();

    const second = router.received[1]!;
    expect(second).toContain(`=response=${legacyResponse("old-router")}`);
    // The response is the MD5 of the zero byte, the password and the raw
    // challenge bytes — not the hex string the router printed.
    expect(second).toContain(
      "=response=00" +
        createHash("md5")
          .update(
            Buffer.concat([
              Buffer.from([0x00]),
              Buffer.from("old-router", "utf8"),
              Buffer.from(CHALLENGE, "hex"),
            ]),
          )
          .digest("hex"),
    );

    client.close();
  });

  it("computes the response MikroTik's own documentation gives", () => {
    // The published test vector: an empty password and that challenge.
    expect(legacyResponse("")).toBe(
      "00e134102a9d330dd7b1849fedfea3cb57",
    );
  });

  it("reports invalid credentials", async () => {
    const router = await startRouter((words) => {
      if (words[0] === "/login") {
        return [["!done", "=failure=invalid user name or password"]];
      }
      return [["!done"]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "wrong",
    });
    clients.push(client);

    await expect(client.login()).rejects.toThrow(/invalid credentials/i);
    client.close();
  });

  /**
   * The same refusal, in the dialect a current router actually speaks.
   *
   * The test above covers RouterOS 6.0, which answered a refused login with
   * `!done =failure=`. Everything since RouterOS 6.43 answers with
   * `!trap =message=`, and the client only looked for `=failure=` — so the
   * one shape it could not read was the shape real hardware sends.
   *
   * Observed on an RB941-2nD: `login()` resolved successfully in 79ms against
   * a password the router had just rejected, and the next command came back
   * `!fatal not logged in`. A rejected login that reports success is worse
   * than no login at all, because every later failure is attributed to
   * whatever happens to run next.
   */
  it("reports invalid credentials when the router refuses with a trap", async () => {
    const router = await startRouter((words) => {
      if (words[0] === "/login") {
        return [["!trap", "=message=invalid user name or password (6)"]];
      }
      return [["!done"]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "wrong",
    });
    clients.push(client);

    const error: unknown = await client.login().then(
      () => null,
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).message)).toMatch(/invalid credentials/i);

    // The router's own sentence is carried through, because
    // "invalid user name or password (6)" is what an operator can search for
    // and "unauthorised" is not.
    expect(String((error as { detail?: string }).detail)).toMatch(
      /invalid user name or password/i,
    );

    client.close();
  });

  it("terminates the sentence it sends", async () => {
    const router = await startRouter(() => [["!done"]]);

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "s3cret",
    });
    clients.push(client);
    await client.login();

    // The last byte of the login sentence is the zero-length terminator.
    const sent = Buffer.concat(router.rawSent);
    expect(sent[sent.length - 1]).toBe(0x00);

    client.close();
  });
});

describe("reading replies", () => {
  it("splits a multi-row reply into one row per sentence", async () => {
    const router = await startRouter((words) => {
      if (words[0] === "/login") return [["!done"]];
      if (words[0] === "/ip/hotspot/user/print") {
        // Three rows, sent in one write — one TCP segment, three sentences.
        return [
          ["!re", "=.id=*1", "=name=alpha"],
          ["!re", "=.id=*2", "=name=bravo"],
          ["!re", "=.id=*3", "=name=charlie"],
          ["!done"],
        ];
      }
      return [["!done"]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "s3cret",
    });
    clients.push(client);
    await client.login();

    const rows = await client.command(["/ip/hotspot/user/print"]);

    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r["name"])).toEqual(["alpha", "bravo", "charlie"]);
    expect(rows[1]![".id"]).toBe("*2");

    client.close();
  });

  it("sends the command once, not once per row", async () => {
    const router = await startRouter((words) => {
      if (words[0] === "/login") return [["!done"]];
      if (words[0] === "/ip/dhcp-server/lease/print") {
        return [
          ["!re", "=address=10.0.0.10"],
          ["!re", "=address=10.0.0.11"],
          ["!re", "=address=10.0.0.12"],
          ["!done"],
        ];
      }
      return [["!done"]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "s3cret",
    });
    clients.push(client);
    await client.login();

    const rows = await client.command(["/ip/dhcp-server/lease/print"]);

    expect(rows).toHaveLength(3);
    // Re-sending the command per row would create duplicates on a write and
    // is just noise on a read.
    expect(
      router.received.filter((w) => w[0] === "/ip/dhcp-server/lease/print"),
    ).toHaveLength(1);

    client.close();
  });

  it("round-trips a word longer than 128 bytes", async () => {
    const long = "x".repeat(300);
    const router = await startRouter((words) => {
      if (words[0] === "/login") return [["!done"]];
      return [["!re", `=comment=${long}`], ["!done"]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "s3cret",
    });
    clients.push(client);
    await client.login();

    const rows = await client.command(["/ip/hotspot/user/print"]);

    expect(rows).toHaveLength(1);
    expect(rows[0]!["comment"]).toBe(long);

    client.close();
  });

  it("surfaces a trap as an error", async () => {
    const router = await startRouter((words) => {
      if (words[0] === "/login") return [["!done"]];
      return [["!trap", "=message=no such item"]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "s3cret",
    });
    clients.push(client);
    await client.login();

    await expect(client.command(["/ppp/secret/print"])).rejects.toThrow(
      /no such item/,
    );

    client.close();
  });

  it("reaches the router when the reply arrives in pieces", async () => {
    const router = await startRouter((words) => {
      if (words[0] === "/login") return [["!done"]];
      return [["!re", "=name=split"], ["!done"]];
    });

    const client = new RouterOsClient({
      host: "127.0.0.1",
      port: router.port,
      username: "admin",
      password: "s3cret",
      timeoutMs: 4000,
    });
    clients.push(client);
    await client.login();

    const rows = await client.command(["/ip/hotspot/user/print"]);
    expect(rows[0]!["name"]).toBe("split");

    client.close();
  });
});

describe("RouterOsError", () => {
  it("keeps the detail", () => {
    const err = new RouterOsError("nope", "because");
    expect(err.detail).toBe("because");
    expect(err.name).toBe("RouterOsError");
  });
});
