/**
 * MikroTik RouterOS API client.
 *
 * Implements the RouterOS API protocol directly over TCP (default port 8728)
 * with no external dependency. The protocol is a length-prefixed word
 * stream:
 *
 *   sentence ::= word (word)* empty-word
 *   word     ::= len text          -- len is a single byte, or
 *              | 0x80 len16 text    -- a two-byte big-endian length
 *              | 0xC0 len24 text    -- a three-byte big-endian length
 *   empty-word ::= len             -- len is zero, and it ends the sentence
 *
 * The length prefix is variable width, and the width matters. A word of 200
 * bytes is two bytes long on the wire, not three:
 *
 *   len < 0x80          one byte:  len
 *   len < 0x4000        two bytes: 0x80 | (len >> 8), len & 0xff
 *   len < 0x200000      three bytes: 0xC0 | (len >> 16), ...
 *   len < 0x10000000    four bytes: 0xE0 | (len >> 24), ...
 *
 * Getting that wrong is not cosmetic. The router reads the prefix, takes
 * that many bytes as the word, and then reads the next byte as the next
 * prefix. One extra byte and the rest of the sentence is garbage.
 *
 * Authentication has two forms. RouterOS v6.43 and later — which is
 * everything in the field today — takes the password in plain text in the
 * first message. Older routers answer a login with a challenge instead
 * ( =ret= ), and expect MD5(0x00 + password + the raw challenge bytes) in
 * return. Modern routers still answer an empty-password login with a
 * challenge, and then REJECT the legacy response, so a client that only
 * knows the legacy method cannot log in to a current router at all. This one
 * tries the plain method first and falls back to the challenge.
 *
 * The password crosses the wire in plain text inside the length-prefixed
 * framing. On a router on the operator's own network that is what every
 * RouterOS library does. Where that is not acceptable, the api-ssl service
 * on port 8729 is the answer, and it is a separate transport rather than a
 * separate login.
 *
 * This matters for the platform because direct RouterOS access is what makes
 * hotspot vouchers, PPPoE secrets, and queue profiles possible even when
 * RADIUS is unavailable, and it is the fallback path when a CoA is NAKed.
 */

import { createHash } from "node:crypto";
import { connect, type Socket } from "node:net";

export interface RouterOsOptions {
  host: string;
  port?: number;
  username: string;
  password: string;
  timeoutMs?: number;
}

export interface RouterOsReply {
  [key: string]: string | undefined;
}

/** What the router should be pointed at, and with which secret. */
export interface RadiusWiringOptions {
  /** The FreeRADIUS server the router authenticates against. */
  serverIp: string;
  /** The shared secret between this router and that server. */
  secret: string;
  /** The port the platform sends CoA and Disconnect-Requests to. */
  coaPort?: number;
}

/** What one step of the wiring did. */
export interface RadiusWiringChange {
  step: string;
  action: "created" | "updated" | "unchanged" | "failed";
  detail?: string;
}

/** What one check of the wiring found. */
export interface RadiusWiringCheck {
  step: string;
  ok: boolean;
  detail: string;
}

/**
 * The most replies the client will read for one command.
 *
 * A command that returns more rows than this is a sign of something wrong,
 * not a limit to work around. The client used to stop at fifty and return
 * what it had, which meant a router with more than fifty DHCP leases
 * silently produced a short list.
 */
const MAX_REPLY_SENTENCES = 10000;

/**
 * Is a RouterOS boolean flag on?
 *
 * RouterOS answers "yes" and "no", but some versions and some scripts write
 * "true" instead. Both are accepted, and they are accepted the same way
 * everywhere in this file: the older readers below already took "true", and
 * a writer that reported "unchanged" while a reader reported "not wired"
 * would be a contradiction the operator could never resolve.
 */
function isEnabled(value: string | undefined): boolean {
  return value === "yes" || value === "true";
}

/**
 * The words that open a reply sentence.
 *
 * A tag at the start of a sentence opens it. A tag anywhere else means the
 * previous sentence's terminator was missing, which some routers do when
 * they are busy, and the sentence ended before this word.
 */
const TAG_WORDS = new Set(["!re", "!done", "!trap", "!fatal"]);

function isTagWord(word: string): boolean {
  return TAG_WORDS.has(word);
}

/**
 * Encode one word, with the length prefix the protocol asks for.
 *
 * The prefix width depends on the length. Everything below 0x80 is a single
 * byte; a 200-byte word is two bytes, and a 100KB word is three.
 */
export function encodeWord(text: string): Buffer {
  const body = Buffer.from(text, "utf8");
  let len = body.length;

  if (len < 0x80) {
    return Buffer.concat([Buffer.from([len]), body]);
  }
  if (len < 0x4000) {
    len |= 0x8000;
    return Buffer.concat([
      Buffer.from([(len >> 8) & 0xff, len & 0xff]),
      body,
    ]);
  }
  if (len < 0x200000) {
    len |= 0xc00000;
    return Buffer.concat([
      Buffer.from([(len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]),
      body,
    ]);
  }
  if (len < 0x10000000) {
    len |= 0xe0000000;
    return Buffer.concat([
      Buffer.from([
        (len >> 24) & 0xff,
        (len >> 16) & 0xff,
        (len >> 8) & 0xff,
        len & 0xff,
      ]),
      body,
    ]);
  }
  return Buffer.concat([
    Buffer.from([0xf0, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]),
    body,
  ]);
}

/**
 * Encode a whole sentence.
 *
 * The sentence is terminated by a zero-length word. Without it the router
 * may take the words it has so far, but a client that does not send it is
 * relying on the router being lenient.
 */
export function encodeSentence(words: string[]): Buffer {
  return Buffer.concat([
    ...words.map(encodeWord),
    // The terminator: a word of length zero.
    Buffer.from([0x00]),
  ]);
}

/**
 * Read a length prefix.
 *
 * Returns the length of the word and how many bytes the prefix occupied. A
 * length of zero is the sentence terminator, not a word.
 */
export function decodeLength(buf: Buffer, offset: number): { len: number; size: number } {
  const first = buf[offset]!;

  if ((first & 0x80) === 0x00) {
    return { len: first, size: 1 };
  }
  if ((first & 0xc0) === 0x80) {
    const second = buf[offset + 1]!;
    return { len: ((first & 0x3f) << 8) + second, size: 2 };
  }
  if ((first & 0xe0) === 0xc0) {
    const second = buf[offset + 1]!;
    const third = buf[offset + 2]!;
    return { len: ((first & 0x1f) << 16) + (second << 8) + third, size: 3 };
  }
  if ((first & 0xf0) === 0xe0) {
    const second = buf[offset + 1]!;
    const third = buf[offset + 2]!;
    const fourth = buf[offset + 3]!;
    return {
      len: ((first & 0x0f) << 24) + (second << 16) + (third << 8) + fourth,
      size: 4,
    };
  }
  const second = buf[offset + 1]!;
  const third = buf[offset + 2]!;
  const fourth = buf[offset + 3]!;
  const fifth = buf[offset + 4]!;
  return {
    len: (second << 24) + (third << 16) + (fourth << 8) + fifth,
    size: 5,
  };
}

export class RouterOsError extends Error {
  constructor(
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "RouterOsError";
  }
}

export class RouterOsClient {
  private socket: Socket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private readonly timeoutMs: number;

  constructor(private readonly opts: RouterOsOptions) {
    this.timeoutMs = opts.timeoutMs ?? 8000;
  }

  private connect(): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const socket = connect({
        host: this.opts.host,
        port: this.opts.port ?? 8728,
      });

      const timer = setTimeout(() => {
        socket.destroy();
        reject(
          new RouterOsError(
            `Connection to ${this.opts.host} timed out after ${this.timeoutMs}ms`,
          ),
        );
      }, this.timeoutMs);

      socket.once("error", (err) => {
        clearTimeout(timer);
        reject(
          new RouterOsError(
            `Cannot reach RouterOS at ${this.opts.host}:${this.opts.port ?? 8728}`,
            err.message,
          ),
        );
      });

      socket.once("connect", () => {
        clearTimeout(timer);
        socket.removeAllListeners("error");
        this.socket = socket;
        resolve(socket);
      });
    });
  }

  /**
   * Read one complete sentence from the socket.
   *
   * The buffer is checked before the socket is waited on. A router that
   * answers a listing sends every row in one go, so by the time the second
   * sentence is wanted there is no more data coming — it is already in the
   * buffer. Waiting for a socket event that will never arrive is how a
   * three-row reply turns into a timeout.
   */
  private readSentence(): Promise<string[]> {
    const buffered = this.tryParse();
    if (buffered) return Promise.resolve(buffered);

    return new Promise((resolve, reject) => {
      const onData = (chunk: Buffer) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        const parsed = this.tryParse();
        if (parsed) {
          cleanup();
          resolve(parsed);
        }
      };
      const onError = (err: Error) => {
        cleanup();
        reject(new RouterOsError("RouterOS socket error", err.message));
      };
      const onTimeout = () => {
        cleanup();
        reject(
          new RouterOsError(`RouterOS read timed out after ${this.timeoutMs}ms`),
        );
      };
      const cleanup = () => {
        this.socket?.off("data", onData);
        this.socket?.off("error", onError);
        this.socket?.off("close", onClose);
        clearTimeout(timer);
      };
      const onClose = () => {
        cleanup();
        reject(new RouterOsError("RouterOS closed the connection"));
      };

      this.socket?.on("data", onData);
      this.socket?.on("error", onError);
      this.socket?.on("close", onClose);
      const timer = setTimeout(onTimeout, this.timeoutMs);
    });
  }

  /**
   * Take one sentence out of the buffer.
   *
   * A sentence ends at the zero-length word the router sends after it. That
   * terminator is the only thing that separates one reply row from the
   * next, and a router answering a listing sends every row in the same
   * breath: one TCP segment, several sentences.
   *
   * Reading the whole buffer as one sentence — which is what this used to
   * do — merges every row into a single object. The list the operator sees
   * is then wrong in a way nothing on the screen can explain.
   */
  private tryParse(): string[] | null {
    const words: string[] = [];
    let offset = 0;

    while (offset < this.buffer.length) {
      const { len, size } = decodeLength(this.buffer, offset);
      if (this.buffer.length < offset + size + len) return null; // incomplete
      const word = this.buffer
        .subarray(offset + size, offset + size + len)
        .toString("utf8");
      offset += size + len;

      if (len === 0) {
        // The sentence terminator. Consume it and hand over the sentence.
        this.buffer = this.buffer.subarray(offset);
        if (words.length === 0) continue; // a stray terminator: ignore it
        return words;
      }

      if (words.length > 0 && isTagWord(word)) {
        // The previous sentence was not terminated and this tag opens the
        // next one. Put it back for the next read.
        this.buffer = this.buffer.subarray(offset - size - len);
        return words;
      }

      words.push(word);
    }

    // No terminator yet. Wait for the rest of the sentence.
    return null;
  }

  private write(words: string[]): void {
    if (!this.socket) throw new RouterOsError("RouterOS not connected");
    this.socket.write(encodeSentence(words));
  }

  /**
   * Log in.
   *
   * RouterOS v6.43 and later take the password in plain text. Older routers
   * answer a login with a challenge and want the legacy MD5 response
   * instead, so that case is handled rather than assumed away.
   *
   * The order matters. A client that sends an empty password first and
   * expects a challenge works against a router from 2005 and against no
   * router at all after that, because a current router answers the empty
   * password with a challenge and then rejects the legacy response.
   */
  async login(): Promise<void> {
    await this.connect();

    // First request: the password in plain text. This is what a current
    // router expects.
    const reply = await this.readReply([
      "/login",
      "=name=" + this.opts.username,
      "=password=" + this.opts.password,
    ]);

    const failure = reply.find((w) => w.startsWith("=failure="));
    if (failure) {
      throw new RouterOsError(
        "RouterOS login failed: invalid credentials",
        failure.slice("=failure=".length),
      );
    }

    // A router that answers with =ret= wants the legacy exchange.
    const challengeWord = reply.find((w) => w.startsWith("=ret="));
    if (challengeWord) {
      await this.legacyLogin(challengeWord.slice("=ret=".length));
      return;
    }
  }

  /**
   * Complete the legacy challenge-response exchange.
   *
   * The response is "00" followed by the MD5 of the zero byte, the
   * password, and the challenge taken as raw bytes — not as the hex string
   * the router printed it as.
   */
  private async legacyLogin(challengeHex: string): Promise<void> {
    const challenge = Buffer.from(challengeHex, "hex");

    const hash = createHash("md5")
      .update(Buffer.concat([
        Buffer.from([0x00]),
        Buffer.from(this.opts.password, "utf8"),
        challenge,
      ]))
      .digest("hex");

    const reply = await this.readReply([
      "/login",
      "=name=" + this.opts.username,
      "=response=00" + hash,
    ]);

    const failure = reply.find((w) => w.startsWith("=failure="));
    if (failure) {
      throw new RouterOsError(
        "RouterOS login failed: invalid credentials",
        failure.slice("=failure=".length),
      );
    }
  }

  /**
   * Write one command and read the sentence it answers with.
   *
   * The command is written exactly once. A command that answers with many
   * rows must not be re-sent per row: on a write that creates a second
   * hotspot user with the same name, and on a read it is just noise.
   */
  private async readReply(words: string[]): Promise<string[]> {
    this.write(words);
    return this.readSentence();
  }

  /**
   * Point the router at the RADIUS server.
   *
   * Four settings have to be true for the platform to work with a router,
   * and until now the platform could only read them. It could verify a
   * router that somebody had wired by hand, and never wire one itself.
   *
   * The writes are idempotent. Running them on a router that is already
   * wired changes nothing, and the report says which steps were already
   * right, so an operator can run "apply" as often as they like without
   * wondering whether it doubled anything.
   *
   * The shared secret is always written, even when the entry already
   * exists. RouterOS does not return a secret in print output, so there is
   * no way to know whether the stored one is the one the platform thinks it
   * is. Writing it again is the only way to be sure.
   *
   * One failing step does not stop the others. A router that refuses the
   * hotspot profile still gets its PPPoE profile and its CoA listener.
   */
  async configureRadius(
    options: RadiusWiringOptions,
  ): Promise<RadiusWiringChange[]> {
    const changes: RadiusWiringChange[] = [];
    const coaPort = options.coaPort ?? 3799;

    const step = async (
      name: string,
      run: () => Promise<RadiusWiringChange>,
    ): Promise<void> => {
      try {
        changes.push(await run());
      } catch (err) {
        changes.push({
          step: name,
          action: "failed",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    };

    await step("radius client", async () => {
      const clients = await this.command(["/radius/print"]);
      const existing = clients.find((c) => c["address"] === options.serverIp);

      if (existing?.[".id"]) {
        await this.command([
          "/radius/set",
          `=.id=${existing[".id"]}`,
          `=secret=${options.secret}`,
          "=use-radius=yes",
        ]);
        return {
          step: "radius client",
          action: "updated",
          detail: options.serverIp,
        };
      }

      await this.command([
        "/radius/add",
        `=address=${options.serverIp}`,
        `=secret=${options.secret}`,
        "=use-radius=yes",
        "=radius-version=2",
      ]);
      return {
        step: "radius client",
        action: "created",
        detail: options.serverIp,
      };
    });

    await step("ppp use-radius", async () => {
      const before = await this.command(["/ppp/aaa/get"]);
      const already = isEnabled(before[0]?.["use-radius"]);
      await this.command(["/ppp/aaa/set", "=use-radius=yes"]);
      return {
        step: "ppp use-radius",
        action: already ? "unchanged" : "updated",
        detail: already ? "already yes" : "set to yes",
      };
    });

    await step("hotspot use-radius", async () => {
      const profiles = await this.command(["/ip/hotspot/profile/print"]);
      const def = profiles.find((p) => p["name"] === "default");

      if (def?.[".id"]) {
        const already = isEnabled(def["use-radius"]);
        await this.command([
          "/ip/hotspot/profile/set",
          `=.id=${def[".id"]}`,
          "=use-radius=yes",
        ]);
        return {
          step: "hotspot use-radius",
          action: already ? "unchanged" : "updated",
          detail: already ? "already yes" : "set to yes",
        };
      }

      await this.command([
        "/ip/hotspot/profile/add",
        "=name=default",
        "=use-radius=yes",
      ]);
      return {
        step: "hotspot use-radius",
        action: "created",
        detail: "default profile",
      };
    });

    await step("coa incoming", async () => {
      const before = await this.command(["/radius/incoming/get"]);
      const row = before[0];
      const already =
        row?.["accept"] === "yes" && String(row?.["port"] ?? "") === String(coaPort);
      await this.command([
        "/radius/incoming/set",
        "=accept=yes",
        `=port=${coaPort}`,
      ]);
      return {
        step: "coa incoming",
        action: already ? "unchanged" : "updated",
        detail: already
          ? `already accepting on ${coaPort}`
          : `accept=yes port=${coaPort}`,
      };
    });

    return changes;
  }

  /**
   * Check the RADIUS wiring and report it line by line.
   *
   * The report is a list rather than a single boolean because an operator
   * who is told "the router is not wired" cannot act on it. Told that PPPoE
   * is set but the hotspot profile is not, they can.
   */
  async verifyRadiusWiring(options: {
    serverIp: string;
    coaPort?: number;
  }): Promise<RadiusWiringCheck[]> {
    const coaPort = options.coaPort ?? 3799;
    const checks: RadiusWiringCheck[] = [];

    const check = async (
      step: string,
      run: () => Promise<{ ok: boolean; detail: string }>,
    ): Promise<void> => {
      try {
        const result = await run();
        checks.push({ step, ok: result.ok, detail: result.detail });
      } catch (err) {
        checks.push({
          step,
          ok: false,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    };

    await check("radius client points at the RADIUS server", async () => {
      const clients = await this.command(["/radius/print"]);
      const client = clients.find((c) => c["address"] === options.serverIp);
      if (!client) {
        return {
          ok: false,
          detail: `no /radius entry for ${options.serverIp}`,
        };
      }
      const useRadius = isEnabled(client["use-radius"]);
      return {
        ok: useRadius,
        detail: useRadius
          ? options.serverIp
          : `${options.serverIp} exists but use-radius is not yes`,
      };
    });

    await check("ppp authenticates against RADIUS", async () => {
      const res = await this.command(["/ppp/aaa/get"]);
      const ok = isEnabled(res[0]?.["use-radius"]);
      return {
        ok,
        detail: ok
          ? "yes"
          : "no — the router authenticates subscribers locally, so the platform's users are ignored",
      };
    });

    await check("hotspot authenticates against RADIUS", async () => {
      const res = await this.command(["/ip/hotspot/profile/print"]);
      const def = res.find((p) => p["name"] === "default");
      const ok = isEnabled(def?.["use-radius"]);
      return {
        ok,
        detail: def
          ? ok
            ? "yes"
            : "no — the default hotspot profile does not use RADIUS"
          : "no — there is no default hotspot profile",
      };
    });

    await check("the router accepts CoA from the platform", async () => {
      const res = await this.command(["/radius/incoming/get"]);
      const row = res[0];
      const accept = row?.["accept"] === "yes";
      const port = String(row?.["port"] ?? "");
      return {
        ok: accept && port === String(coaPort),
        detail: accept
          ? port === String(coaPort)
            ? `accept=yes port=${port}`
            : `accept=yes but port is ${port}, expected ${coaPort}`
          : "no — accept is not yes, so live sessions cannot be disconnected",
      };
    });

    return checks;
  }

  /**
   * Run a command and collect every reply sentence.
   * !re means "another row"; !done ends the reply.
   *
   * The command is written once. Every sentence the router sends back is
   * read until the router says the reply is over.
   */
  async command(words: string[]): Promise<RouterOsReply[]> {
    if (!this.socket) throw new RouterOsError("RouterOS not connected");

    const results: RouterOsReply[] = [];
    let current: RouterOsReply = {};

    this.write(words);

    for (let i = 0; i < MAX_REPLY_SENTENCES; i++) {
      const reply = await this.readSentence();
      const tag = reply[0];
      if (tag === undefined) break;

      if (tag === "!re") {
        const attrs: RouterOsReply = {};
        for (const w of reply.slice(1)) {
          const parsed = parseAttribute(w);
          if (parsed) attrs[parsed.key] = parsed.value;
        }
        results.push(attrs);
        continue;
      }

      if (tag === "!done") {
        for (const w of reply.slice(1)) {
          const parsed = parseAttribute(w);
          if (parsed) current[parsed.key] = parsed.value;
        }
        if (Object.keys(current).length > 0) results.push(current);
        break;
      }

      if (tag === "!trap" || tag === "!fatal") {
        const message =
          reply.find((w) => w.startsWith("=message="))?.slice("=message=".length) ??
          "unknown error";
        throw new RouterOsError(`RouterOS command failed: ${message}`);
      }
    }

    // The loop only ends early on !done. Reaching the end of it means the
    // router kept sending and never finished, and returning a partial
    // answer would be a silent lie: the caller would believe it had the
    // whole list. A busy edge router returns more than fifty DHCP leases
    // and more than fifty firewall rules without noticing.
    if (results.length >= MAX_REPLY_SENTENCES) {
      throw new RouterOsError(
        `RouterOS sent more than ${MAX_REPLY_SENTENCES} replies for "${words[0]}" and never ended the reply`,
      );
    }

    return results;
  }

  close(): void {
    this.socket?.destroy();
    this.socket = null;
  }

  // -------------------------------------------------------------------------
  // Operational helpers
  // -------------------------------------------------------------------------

  /** Router identity and resource snapshot. Used by the connectivity test. */
  async systemResource(): Promise<RouterOsReply> {
    const res = await this.command(["/system/resource/get"]);
    return res[0] ?? {};
  }

  /** RouterOS version string. */
  async systemVersion(): Promise<string | undefined> {
    const res = await this.command(["/system/resource/get"]);
    return res[0]?.["version"];
  }

  /** Is the RADIUS client configured to use the server? */
  async radiusClientConfigured(radiusIp: string): Promise<boolean> {
    try {
      // /radius/print, not /radius/get: a router can have more than one
      // RADIUS client, and /radius/get answers with the first one whether
      // or not it is the one being asked about.
      const res = await this.command(["/radius/print"]);
      return res.some(
        (r) =>
          r["address"] === radiusIp &&
          isEnabled(r["use-radius"]),
      );
    } catch {
      return false;
    }
  }

  /**
   * Is RADIUS enabled for PPPoE? This is the single most common
   * misconfiguration: /ppp aaa use-radius=no means the router authenticates
   * locally and the platform's RADIUS users are silently ignored.
   */
  async pppRadiusEnabled(): Promise<boolean> {
    try {
      const res = await this.command(["/ppp/aaa/get"]);
      return isEnabled(res[0]?.["use-radius"]);
    } catch {
      return false;
    }
  }

  /** Is RADIUS enabled for hotspot users? */
  async hotspotRadiusEnabled(): Promise<boolean> {
    try {
      const res = await this.command(["/ip/hotspot/profile/get"]);
      return res.some(
        (r) =>
          r["name"] === "default" &&
          isEnabled(r["use-radius"]),
      );
    } catch {
      return false;
    }
  }

  /** Accept unsolicited CoA/Disconnect messages from the RADIUS server. */
  async coaIncomingEnabled(): Promise<boolean> {
    try {
      const res = await this.command(["/radius/incoming/get"]);
      return res.some(
        (r) =>
          r["accept"] === "yes" || r["accept"] === "true",
      );
    } catch {
      return false;
    }
  }

  /** Create a PPPoE secret. Used for subscribers provisioned outside RADIUS. */
  async addPppSecret(params: {
    name: string;
    password: string;
    service?: "pppoe";
    profile?: string;
    remoteAddress?: string;
  }): Promise<RouterOsReply> {
    const words = [
      "/ppp/secret/add",
      "=name=" + params.name,
      "=password=" + params.password,
      "=service=" + (params.service ?? "pppoe"),
    ];
    if (params.profile) words.push("=profile=" + params.profile);
    if (params.remoteAddress)
      words.push("=remote-address=" + params.remoteAddress);

    const res = await this.command(words);
    return res[0] ?? {};
  }

  /**
   * Remove a PPPoE secret.
   *
   * RouterOS removes by internal id, not by name, so the row is looked up
   * first. Removing by name was never supported and silently did nothing.
   */
  async removePppSecret(name: string): Promise<void> {
    const rows = await this.command(["/ppp/secret/print"]);
    const row = rows.find((r) => r["name"] === name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no PPPoE secret named ${name}`);
    }
    await this.command(["/ppp/secret/remove", "=.id=" + row[".id"]]);
  }

  /** Create a hotspot user. */
  async addHotspotUser(params: {
    name: string;
    password: string;
    profile?: string;
    server?: string;
    limitUp?: string;
    limitDown?: string;
  }): Promise<RouterOsReply> {
    const words = [
      "/ip/hotspot/user/add",
      "=name=" + params.name,
      "=password=" + params.password,
    ];
    if (params.profile) words.push("=profile=" + params.profile);
    if (params.server) words.push("=server=" + params.server);
    if (params.limitUp) words.push("=limit-up=" + params.limitUp);
    if (params.limitDown) words.push("=limit-down=" + params.limitDown);

    const res = await this.command(words);
    return res[0] ?? {};
  }

  /**
   * Remove a hotspot user.
   *
   * RouterOS removes by internal id, not by name.
   */
  async removeHotspotUser(name: string): Promise<void> {
    const rows = await this.command(["/ip/hotspot/user/print"]);
    const row = rows.find((r) => r["name"] === name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no hotspot user named ${name}`);
    }
    await this.command(["/ip/hotspot/user/remove", "=.id=" + row[".id"]]);
  }

  /** List the hotspot users on the router. */
  async listHotspotUsers(): Promise<RouterOsReply[]> {
    return this.command(["/ip/hotspot/user/print"]);
  }

  /** List the PPPoE secrets on the router. */
  async listPppSecrets(): Promise<RouterOsReply[]> {
    return this.command(["/ppp/secret/print"]);
  }

  /** List active hotspot sessions. */
  async activeHotspotUsers(): Promise<RouterOsReply[]> {
    return this.command(["/ip/hotspot/user/active/print"]);
  }

  /** List active PPPoE sessions. */
  async activePppSessions(): Promise<RouterOsReply[]> {
    return this.command(["/ppp/active/print"]);
  }
}

function parseAttribute(word: string): { key: string; value: string } | null {
  if (!word.startsWith("=")) return null;
  const eq = word.indexOf("=", 1);
  if (eq === -1) return null;
  return {
    key: word.slice(1, eq),
    value: word.slice(eq + 1),
  };
}

/**
 * Run a connectivity test against a router. Never throws — the result object
 * carries the failure so the dashboard can render it.
 */
export async function testRouterConnection(
  opts: RouterOsOptions & { radiusIp?: string },
): Promise<{
  ok: boolean;
  version?: string;
  model?: string;
  uptime?: string;
  radiusConfigured?: boolean;
  pppRadiusEnabled?: boolean;
  hotspotRadiusEnabled?: boolean;
  coaIncomingEnabled?: boolean;
  error?: string;
  durationMs: number;
}> {
  const started = Date.now();
  const client = new RouterOsClient(opts);

  try {
    await client.login();
    const resource = await client.systemResource();

    const [radiusConfigured, pppRadiusEnabled, hotspotRadiusEnabled, coaIncomingEnabled] =
      await Promise.all([
        opts.radiusIp
          ? client.radiusClientConfigured(opts.radiusIp)
          : Promise.resolve(undefined),
        client.pppRadiusEnabled(),
        client.hotspotRadiusEnabled(),
        client.coaIncomingEnabled(),
      ]);

    return {
      ok: true,
      version: resource["version"],
      model: resource["board-name"] ?? resource["model"],
      uptime: resource["uptime"],
      radiusConfigured,
      pppRadiusEnabled,
      hotspotRadiusEnabled,
      coaIncomingEnabled,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      durationMs: Date.now() - started,
    };
  } finally {
    client.close();
  }
}
