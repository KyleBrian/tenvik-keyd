/**
 * MikroTik RouterOS API client.
 *
 * Implements the RouterOS API protocol directly over TCP (default port 8728)
 * with no external dependency. The protocol is a simple length-prefixed
 * sentence format:
 *
 *   sentence ::= word (word)*
 *   word     ::= len text          -- len is a single byte, or
 *              | 0x80 len16 text    -- a two-byte little-endian length
 *
 * Authentication is the legacy challenge-response: the server sends a random
 * challenge, and the client replies with MD5(challenge + password + challenge)
 * using the empty password for the first attempt.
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

export class RouterOsError extends Error {
  constructor(
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = "RouterOsError";
  }
}

/** Encode a word with the shortest legal length prefix. */
function encodeWord(text: string): Buffer {
  const body = Buffer.from(text, "utf8");
  if (body.length < 0x80) {
    return Buffer.concat([Buffer.from([body.length]), body]);
  }
  const len = body.length;
  return Buffer.concat([
    Buffer.from([0x80, len & 0xff, (len >> 8) & 0xff]),
    body,
  ]);
}

function encodeSentence(words: string[]): Buffer {
  return Buffer.concat(words.map(encodeWord));
}

function decodeLength(buf: Buffer, offset: number): { len: number; size: number } {
  const first = buf[offset]!;
  if (first < 0x80) return { len: first, size: 1 };
  const second = buf[offset + 1]!;
  const third = buf[offset + 2]!;
  return { len: (third << 8) | second, size: 3 };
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

  /** Read one complete sentence from the socket. */
  private readSentence(): Promise<string[]> {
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

  /** Try to extract one sentence from the buffer. Null if incomplete. */
  private tryParse(): string[] | null {
    const words: string[] = [];
    let offset = 0;

    while (offset < this.buffer.length) {
      const { len, size } = decodeLength(this.buffer, offset);
      if (this.buffer.length < offset + size + len) return null; // incomplete
      words.push(
        this.buffer.subarray(offset + size, offset + size + len).toString("utf8"),
      );
      offset += size + len;
    }

    this.buffer = this.buffer.subarray(offset);
    return words;
  }

  private async send(words: string[]): Promise<string[]> {
    if (!this.socket) throw new RouterOsError("RouterOS not connected");
    this.socket.write(encodeSentence(words));
    return this.readSentence();
  }

  /** Log in using the MD5 challenge-response handshake. */
  async login(): Promise<void> {
    await this.connect();

    // First request: empty password. The server answers with a challenge.
    const challengeReply = await this.send([
      "/login",
      "=name=" + this.opts.username,
      "=password=",
    ]);

    const challenge = challengeReply.find((w) => w.startsWith("=challenge="));
    if (!challenge) {
      throw new RouterOsError(
        "RouterOS login failed: no challenge returned",
        challengeReply.join(" "),
      );
    }

    const challengeValue = challenge.slice("=challenge=".length);
    const hash = createHash("md5")
      .update(
        Buffer.concat([
          Buffer.from(challengeValue, "hex"),
          Buffer.from(this.opts.password, "utf8"),
          Buffer.from(challengeValue, "hex"),
        ]),
      )
      .digest("hex");

    const reply = await this.send([
      "/login",
      "=name=" + this.opts.username,
      "=response=00" + hash,
    ]);

    const failed = reply.find((w) => w.startsWith("=failure="));
    if (failed) {
      throw new RouterOsError(
        "RouterOS login failed: invalid credentials",
        failed.slice("=failure=".length),
      );
    }
  }

  /**
   * Run a command and collect every reply sentence.
   * !re means "continue reading"; !done ends the reply.
   */
  async command(words: string[]): Promise<RouterOsReply[]> {
    const results: RouterOsReply[] = [];
    let current: RouterOsReply = {};

    for (let i = 0; i < 50; i++) {
      const reply = await this.send(words);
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
      const res = await this.command(["/radius/get"]);
      return res.some(
        (r) =>
          r["address"] === radiusIp &&
          (r["use-radius"] === "yes" || r["use-radius"] === "true"),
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
      return res[0]?.["use-radius"] === "yes" || res[0]?.["use-radius"] === "true";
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
          (r["use-radius"] === "yes" || r["use-radius"] === "true"),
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

  /** Remove a hotspot user. */
  async removeHotspotUser(name: string): Promise<void> {
    await this.command(["/ip/hotspot/user/remove", "=.id=" + name]);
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
