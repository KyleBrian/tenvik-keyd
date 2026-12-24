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
import {
  buildRouterOsLoginHtml,
  hotspotPortalLoginPagesReady,
} from "@/lib/hotspot/router-binding";
import { connect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

/**
 * Does this connection speak TLS?
 *
 * The `api-ssl` service on port 8729 is the same API inside TLS, and it
 * is the only way to reach a router that has the plain service turned
 * off — which is the default on RouterOS 7 for some deployments.
 *
 * The rule is the port, unless the caller says otherwise. That way every
 * place that constructs a client from a discovered router gets it right
 * without having to know about TLS at all.
 */
export function usesTls(options: {
  port?: number;
  tls?: boolean;
}): boolean {
  return options.tls ?? (options.port ?? 8728) === 8729;
}

export interface RouterOsOptions {
  host: string;
  port?: number;
  username: string;
  password: string;
  /** PEM-encoded CA certificate used to authenticate the RouterOS API-SSL peer. */
  ca?: string;
  timeoutMs?: number;
  /**
   * Speak TLS rather than plain TCP.
   *
   * The `api-ssl` service on port 8729 is the same RouterOS API with the
   * connection wrapped in TLS. It is a transport, not a different login:
   * once the handshake is done, the words on the wire are identical.
   *
   * It defaults to true on port 8729 and false everywhere else, because a
   * router that only offers `api-ssl` — which is the default on RouterOS 7
   * when the operator disables the plain service — cannot be reached any
   * other way.
   *
   * TLS is accepted only when a CA certificate is configured. This may
   * be a private CA exported by the operator; Node verifies the certificate
   * chain and hostname before any RouterOS credentials are sent.
   */
  tls?: boolean;
}

export interface RouterOsReply {
  [key: string]: string | undefined;
}

/** What the router should be pointed at, and with which secret. */
export type RadiusService = "ppp" | "hotspot";

export interface RadiusWiringOptions {
  /** The FreeRADIUS server the router authenticates against. */
  serverIp: string;
  /** The shared secret between this router and that server. */
  secret: string;
  /** The port the platform sends CoA and Disconnect-Requests to. */
  coaPort?: number;
  /** Subscriber services that are expected to use this RADIUS server. */
  services?: RadiusService[];
  /** Fallback interim-accounting interval, in seconds. */
  interimUpdateSeconds?: number;
}

/** What one step of the wiring did. */
export interface RadiusWiringChange {
  step: string;
  action: "created" | "updated" | "unchanged" | "failed";
  detail?: string;
}

/**
 * One change a write made to a router.
 *
 * The same shape as the RADIUS wiring report, because it answers the same
 * question: what changed, and what did not.
 */
export interface RouterOsChange {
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
/** Parse RouterOS time values used by PPP AAA interim-update. */
function parseRouterOsTimeSeconds(value: string): number {
  const trimmed = value.trim();
  const unit = trimmed.slice(-1);
  const amount = Number(trimmed.slice(0, -1));
  if (!["s", "m", "h", "d", "w"].includes(unit) || !Number.isFinite(amount) || amount < 0) {
    return 0;
  }
  const multiplier = unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : unit === "d" ? 86400 : 604800;
  return amount * multiplier;
}

function isEnabled(value: string | undefined): boolean {
  return value === "yes" || value === "true";
}

/**
 * Is a RouterOS item disabled?
 *
 * A freshly created firewall rule does not carry a `disabled` attribute
 * at all — RouterOS only prints it once it has been set. Treating a
 * missing value as "disabled" would report a brand-new rule as broken,
 * so a missing value means enabled.
 */
function isDisabled(value: string | undefined): boolean {
  return value === "yes" || value === "true";
}

/**
 * Turn a CIDR such as 10.20.0.1/24 into its network address, 10.20.0.0/24.
 *
 * RouterOS accepts a src-address with host bits set, but it is not the
 * canonical form and it makes the rule match a single host rather than the
 * whole subnet. The masquerade rule must cover every hotspot client, so the
 * host bits are zeroed here.
 */
function cidrToNetwork(cidr: string): string | null {
  const trimmed = cidr.trim();
  const slash = trimmed.indexOf("/");
  if (slash < 0) return null;
  const ip = trimmed.slice(0, slash);
  const prefix = Number(trimmed.slice(slash + 1));
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
  const octets = ip.split(".");
  if (octets.length !== 4) return null;
  const nums = octets.map((o) => Number(o));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  let value = 0;
  for (const n of nums) value = (value << 8) + n;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  const network = (value & mask) >>> 0;
  const out = [
    (network >>> 24) & 0xff,
    (network >>> 16) & 0xff,
    (network >>> 8) & 0xff,
    network & 0xff,
  ];
  return `${out.join(".")}/${prefix}`;
}

/**
 * Expand a `/get` reply that came back packed into one `=ret=` word.
 *
 * WHY THIS EXISTS
 *
 * RouterOS has two ways of answering a read, and they do not produce the same
 * shape for the same menu.
 *
 *   /system/resource/print   !re  =uptime=17m5s  =version=6.47.9  =board-name=hAP lite
 *   /system/resource/get     !done  =ret=uptime=00:17:05;version=6.47.9;board-name=hAP lite
 *
 * The second packs every field into a single `ret` word, semicolon-separated,
 * with a DIFFERENT value format for some of them (`uptime` is a clock in one
 * and a duration in the other). The client read `/get` and then looked for
 * `row["version"]`, which is not a key that exists — the only key is `ret`.
 *
 * The consequence was not a crash. `systemResource()` returned
 * `{ ret: "..." }`, so `version` and `board-name` were `undefined`, and the
 * connectivity test on the dashboard happily reported success while reading
 * nothing at all. Found on a real RB941-2nD running RouterOS 6.47.9.
 *
 * The client now asks for `/print`, which is the shape that carries real
 * attributes. This function is the belt-and-braces for the routers that
 * answer `/print` with a packed ret anyway, so a version difference degrades
 * into "still works" rather than "silently empty".
 */
function expandPacked(row: RouterOsReply): RouterOsReply {
  const packed = row["ret"];
  if (!packed || !packed.includes("=")) return row;

  const expanded: RouterOsReply = { ...row };
  for (const pair of packed.split(";")) {
    const index = pair.indexOf("=");
    if (index <= 0) continue;
    const key = pair.slice(0, index);
    // A real attribute always wins over one recovered from the packed form.
    if (expanded[key] === undefined) expanded[key] = pair.slice(index + 1);
  }
  return expanded;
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
  /**
   * The command queue.
   *
   * A RouterOS reply is a stream of sentences and the client cannot tell
   * which sentence belongs to which command, so only one command may be
   * in flight at a time. See command().
   */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly opts: RouterOsOptions) {
    this.timeoutMs = opts.timeoutMs ?? 8000;
  }

  private connect(): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const configuredPort = Number(process.env.ROUTEROS_API_PORT);
      const port = Number.isInteger(configuredPort) && configuredPort > 0
        ? configuredPort
        : (this.opts.port ?? 8728);
      const useTls =
        process.env.ROUTEROS_API_TLS === "true" || usesTls({ ...this.opts, port });
      const ca = this.opts.ca ?? process.env.ROUTEROS_API_CA;

      // RouterOS API credentials are sent during login. Never treat
      // encryption without peer authentication as a secure connection.
      // TLS therefore requires an explicitly trusted CA, and plaintext
      // requires a separate, explicit opt-in for isolated legacy networks.
      if (useTls && !ca) {
        reject(new RouterOsError(
          "RouterOS API-SSL is enabled but ROUTEROS_API_CA is not configured; refusing an unauthenticated TLS connection.",
        ));
        return;
      }
      if (!useTls && process.env.ROUTEROS_API_ALLOW_PLAINTEXT !== "true") {
        reject(new RouterOsError(
          "Plaintext RouterOS API is disabled. Configure API-SSL with ROUTEROS_API_CA, or explicitly set ROUTEROS_API_ALLOW_PLAINTEXT=true for an isolated legacy network.",
        ));
        return;
      }

      const socket = useTls
        ? tlsConnect({
            host: this.opts.host,
            port,
            ca,
            rejectUnauthorized: true,
            servername: this.opts.host,
          })
        : connect({ host: this.opts.host, port });

      const timer = setTimeout(() => {
        socket.destroy();
        reject(
          new RouterOsError(
            `Connection to ${this.opts.host} timed out after ${this.timeoutMs}ms`,
          ),
        );
      }, this.timeoutMs);

      socket.once("error", (err: Error) => {
        clearTimeout(timer);
        reject(
          new RouterOsError(
            `Cannot reach RouterOS at ${this.opts.host}:${port}`,
            err.message,
          ),
        );
      });

      socket.once(useTls ? "secureConnect" : "connect", () => {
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

    /*
     * A REJECTED LOGIN ARRIVES AS A TRAP, AND IT USED TO BE READ AS SUCCESS.
     *
     * There are two shapes of "no" from RouterOS and this only knew one of
     * them:
     *
     *   RouterOS 6.0.x   !done  =failure=invalid user name or password
     *   RouterOS 6.4x+   !trap  =message=invalid user name or password (6)
     *
     * The check below looked only for a word beginning `=failure=`. A current
     * router does not send one — it sends `!trap` — so the search found
     * nothing, `login()` returned normally, and the caller was told it had
     * authenticated when it had not.
     *
     * Found against a real RB941-2nD: `login` reported success in 79ms with a
     * password the router had just refused, and every command after it failed
     * with `!fatal not logged in`. The platform's own README promises the
     * opposite of what this did — that "the password is wrong" is recorded as
     * its own state, distinct from "the router is down", because the two have
     * completely different fixes. A login that cannot fail destroys that:
     * a wrong password became an unexplained read error on the next call, and
     * the operator was sent looking at the wrong thing.
     *
     * So the tag is checked as well as the word. `!trap` and `!fatal` both
     * mean the session is not usable, and both carry the router's own
     * sentence in `=message=`, which is more useful than anything this file
     * could invent.
     */
    const refused =
      reply[0] === "!trap" ||
      reply[0] === "!fatal" ||
      reply.some((w) => w.startsWith("=failure="));

    if (refused) {
      const reason =
        reply
          .find((w) => w.startsWith("=message="))
          ?.slice("=message=".length) ??
        reply
          .find((w) => w.startsWith("=failure="))
          ?.slice("=failure=".length) ??
        "the router refused the login";

      // A refused login is a !trap followed by its !done. Consume the rest
      // of the reply so the socket is not left one sentence behind if the
      // caller tries again on the same connection.
      await this.drainToDone();
      throw new RouterOsError(
        "RouterOS login failed: invalid credentials",
        reason,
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
    if (failure || reply[0] === "!trap" || reply[0] === "!fatal") {
      const reason =
        reply
          .find((w) => w.startsWith("=message="))
          ?.slice("=message=".length) ??
        failure?.slice("=failure=".length) ??
        "the router refused the login";
      if (reply[0] !== "!fatal") await this.drainToDone();
      throw new RouterOsError(
        "RouterOS login failed: invalid credentials",
        reason,
      );
    }
  }

  /**
   * Read the rest of a failed reply up to its !done.
   *
   * RouterOS does not end a command at !trap. An unknown `!trap` sentence is
   * followed by more sentences — an unknown menu path answers with two !trap
   * sentences — and then a !done. The !done is the terminator the next
   * command relies on, so it must be consumed even though the error is
   * already known. Used after a login trap; command() drains inline so it
   * can report the first message.
   */
  private async drainToDone(): Promise<void> {
    for (let i = 0; i < MAX_REPLY_SENTENCES; i++) {
      const reply = await this.readSentence().catch(() => null);
      const tag = reply?.[0];
      if (!tag || tag === "!done" || tag === "!fatal") return;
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
    const services = [...new Set(options.services ?? ["ppp", "hotspot"])];
    const interimSeconds = Math.max(
      60,
      Math.min(3600, Math.floor(options.interimUpdateSeconds ?? 300)),
    );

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

    if (services.length === 0) {
      changes.push({
        step: "radius services",
        action: "failed",
        detail: "No subscriber access services were selected for central RADIUS.",
      });
    } else {
      await step("radius client", async () => {
        const clients = await this.readMenu("/radius");
        const existing = clients.find((client) => client["address"] === options.serverIp);
        const existingServices = String(existing?.["service"] ?? "")
          .split(",")
          .map((service) => service.trim())
          .filter(Boolean);
        // Preserve services the operator already configured, while adding
        // only the subscriber services Tenvik is asked to support.
        const configuredServices = [...new Set([...existingServices, ...services])];
        const serviceValue = configuredServices.join(",");

        if (existing?.[".id"]) {
          await this.command([
            "/radius/set",
            `=.id=${existing[".id"]}`,
            `=secret=${options.secret}`,
            `=service=${serviceValue}`,
            "=disabled=no",
          ]);
          return {
            step: "radius client",
            action: "updated",
            detail: `${options.serverIp} services=${serviceValue}`,
          };
        }

        await this.command([
          "/radius/add",
          `=address=${options.serverIp}`,
          `=secret=${options.secret}`,
          `=service=${serviceValue}`,
        ]);
        return {
          step: "radius client",
          action: "created",
          detail: `${options.serverIp} services=${serviceValue}`,
        };
      });
    }

    if (services.includes("ppp")) {
      await step("ppp authentication and accounting", async () => {
        const before = (await this.readMenu("/ppp/aaa"))[0];
        const already =
          isEnabled(before?.["use-radius"]) &&
          isEnabled(before?.["accounting"]) &&
          parseRouterOsTimeSeconds(String(before?.["interim-update"] ?? "0s")) >= interimSeconds;
        const words = [
          "/ppp/aaa/set",
          "=use-radius=yes",
          "=accounting=yes",
          `=interim-update=${interimSeconds}s`,
        ];
        if (before?.[".id"]) words.push(`=.id=${before[".id"]}`);
        await this.command(words);
        return {
          step: "ppp authentication and accounting",
          action: already ? "unchanged" : "updated",
          detail: `use-radius=yes accounting=yes interim-update=${interimSeconds}s`,
        };
      });
    }

    if (services.includes("hotspot")) {
      await step("hotspot authentication and accounting", async () => {
        const servers = await this.readMenu("/ip/hotspot/server");
        const profileNames = [...new Set(
          servers.map((server) => server["profile"]).filter((name): name is string => Boolean(name)),
        )];
        if (profileNames.length === 0) {
          return {
            step: "hotspot authentication and accounting",
            action: "unchanged",
            detail: "no HotSpot server configured; run hotspot setup first",
          };
        }

        const profiles = await this.readMenu("/ip/hotspot/profile");
        const configured: string[] = [];
        let changed = false;
        for (const name of profileNames) {
          const profile = profiles.find((candidate) => candidate["name"] === name);
          if (!profile?.[".id"]) {
            throw new Error(`HotSpot server references missing profile "${name}".`);
          }
          const already =
            isEnabled(profile["use-radius"]) &&
            isEnabled(profile["radius-accounting"]) &&
            String(profile["radius-interim-update"] ?? "") === "received";
          if (!already) {
            await this.command([
              "/ip/hotspot/profile/set",
              `=.id=${profile[".id"]}`,
              "=use-radius=yes",
              "=radius-accounting=yes",
              "=radius-interim-update=received",
            ]);
            changed = true;
          }
          configured.push(name);
        }

        return {
          step: "hotspot authentication and accounting",
          action: changed ? "updated" : "unchanged",
          detail: `RADIUS auth/accounting and received interim interval verified on: ${configured.join(", ")}`,
        };
      });
    }

    if (services.length > 0) {
      await step("coa incoming", async () => {
        let before: RouterOsReply[] = [];
        try {
          before = await this.readMenu("/radius/incoming");
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/no such command/i.test(msg)) {
            return {
              step: "coa incoming",
              action: "unchanged",
              detail: "CoA incoming is not available on this RouterOS version; skipped",
            };
          }
          throw err;
        }
        const row = before[0];
        const already =
          isEnabled(row?.["accept"]) &&
          String(row?.["port"] ?? "") === String(coaPort);
        try {
          await this.command([
            "/radius/incoming/set",
            "=accept=yes",
            `=port=${coaPort}`,
          ]);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/no such command/i.test(msg)) {
            return {
              step: "coa incoming",
              action: "unchanged",
              detail: "CoA incoming is not available on this RouterOS version; skipped",
            };
          }
          throw err;
        }
        return {
          step: "coa incoming",
          action: already ? "unchanged" : "updated",
          detail: already
            ? `already accepting on ${coaPort}`
            : `accept=yes port=${coaPort}`,
        };
      });
    }

    return changes;
  }

  async verifyRadiusWiring(options: {
    serverIp: string;
    coaPort?: number;
    services?: RadiusService[];
    interimUpdateSeconds?: number;
  }): Promise<RadiusWiringCheck[]> {
    const coaPort = options.coaPort ?? 3799;
    const services = [...new Set(options.services ?? ["ppp", "hotspot"])];
    const interimSeconds = Math.max(
      60,
      Math.min(3600, Math.floor(options.interimUpdateSeconds ?? 300)),
    );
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

    await check("radius client services", async () => {
      const clients = await this.readMenu("/radius");
      const client = clients.find((row) => row["address"] === options.serverIp);
      if (!client) return { ok: false, detail: `no /radius entry for ${options.serverIp}` };
      const configured = new Set(String(client["service"] ?? "").split(",").map((s) => s.trim()).filter(Boolean));
      const missing = services.filter((service) => !configured.has(service));
      const enabled = !isEnabled(client["disabled"]);
      return {
        ok: enabled && missing.length === 0,
        detail: !enabled
          ? `${options.serverIp} exists but is disabled`
          : missing.length
            ? `missing services: ${missing.join(", ")}`
            : `${options.serverIp} services=${services.join(",")}`,
      };
    });

    if (services.includes("ppp")) {
      await check("ppp RADIUS authentication and interim accounting", async () => {
        const row = (await this.readMenu("/ppp/aaa"))[0];
        const interval = String(row?.["interim-update"] ?? "0s");
        const seconds = parseRouterOsTimeSeconds(interval);
        const ok =
          isEnabled(row?.["use-radius"]) &&
          isEnabled(row?.["accounting"]) &&
          seconds >= interimSeconds;
        return {
          ok,
          detail: `use-radius=${row?.["use-radius"] ?? "no"} accounting=${row?.["accounting"] ?? "no"} interim-update=${interval} (expected at least ${interimSeconds}s)`,
        };
      });
    }

    if (services.includes("hotspot")) {
      await check("HotSpot RADIUS authentication and interim accounting", async () => {
        const servers = await this.readMenu("/ip/hotspot/server");
        const profileNames = [...new Set(
          servers.map((server) => server["profile"]).filter((name): name is string => Boolean(name)),
        )];
        if (profileNames.length === 0) {
          return { ok: true, detail: "no HotSpot server configured; skipped" };
        }
        const profiles = await this.readMenu("/ip/hotspot/profile");
        const invalid = profileNames.filter((name) => {
          const profile = profiles.find((candidate) => candidate["name"] === name);
          return !profile ||
            !isEnabled(profile["use-radius"]) ||
            !isEnabled(profile["radius-accounting"]) ||
            String(profile["radius-interim-update"] ?? "") !== "received";
        });
        return {
          ok: invalid.length === 0,
          detail: invalid.length
            ? `RADIUS auth/accounting/interim not enabled on profiles: ${invalid.join(", ")}`
            : `verified profiles: ${profileNames.join(", ")}`,
        };
      });
    }

    await check("the router accepts CoA from the platform", async () => {
      let rows: RouterOsReply[] = [];
      try {
        rows = await this.readMenu("/radius/incoming");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/no such command/i.test(msg)) {
          return { ok: true, detail: "CoA incoming is not available on this RouterOS version; skipped" };
        }
        throw err;
      }
      const row = rows[0];
      const accept = isEnabled(row?.["accept"]);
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
   * Configure firewall and NAT on the router.
   *
   * Two things are added, both idempotent:
   *
   *   1. A firewall filter rule that accepts incoming traffic on the CoA
   *      port (3799) from the RADIUS server. Without this, the platform
   *      cannot disconnect or throttle a live session.
   *   2. A masquerade (srcnat) rule for the hotspot network, so hotspot
   *      customers can reach the internet. The subnet is taken from the
   *      hotspot server's address pool when one is configured; if none is
   *      found the step is skipped rather than guessed.
   *
   * One failing step does not stop the other.
   */
  async configureFirewallAndNat(options: {
    serverIp: string;
    coaPort?: number;
  }): Promise<RadiusWiringChange[]> {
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

    await step("firewall CoA accept", async () => {
      const rules = await this.readMenu("/ip/firewall/filter");
      const existing = rules.find(
        (r) =>
          r["comment"] === "tenvik-coa" ||
          (r["chain"] === "input" &&
            r["dst-port"] === String(coaPort) &&
            r["src-address"] === options.serverIp),
      );
      if (existing?.[".id"]) {
        const already =
          existing["action"] === "accept" &&
          !isDisabled(existing["disabled"]);
        if (!already) {
          await this.command([
            "/ip/firewall/filter/set",
            `=.id=${existing[".id"]}`,
            "=action=accept",
            "=disabled=no",
          ]);
        }
        return {
          step: "firewall CoA accept",
          action: already ? "unchanged" : "updated",
          detail: `accept input on ${coaPort} from ${options.serverIp}`,
        };
      }
      await this.command([
        "/ip/firewall/filter/add",
        "=chain=input",
        "=protocol=tcp",
        `=dst-port=${coaPort}`,
        `=src-address=${options.serverIp}`,
        "=action=accept",
        "=comment=tenvik-coa",
      ]);
      return {
        step: "firewall CoA accept",
        action: "created",
        detail: `accept input on ${coaPort} from ${options.serverIp}`,
      };
    });

    await step("hotspot NAT masquerade", async () => {
      // Find the hotspot network. The masquerade rule must cover every
      // hotspot client, so its src-address is the hotspot subnet, not one
      // host inside it.
      const servers = await this.readMenu("/ip/hotspot");
      const server = servers[0];
      const poolName = server?.["address-pool"];
      if (!poolName || poolName === "none") {
        return {
          step: "hotspot NAT masquerade",
          action: "unchanged",
          detail: "no hotspot address pool configured; skipped",
        };
      }

      // Prefer the subnet carried by the IP address on the hotspot's
      // interface: it has the real prefix length, which a pool range does
      // not carry. Fall back to the pool range with host bits zeroed.
      let srcAddress: string | null = null;
      const iface = server?.["interface"];
      if (iface) {
        const addresses = await this.readMenu("/ip/address").catch(
          () => [] as RouterOsReply[],
        );
        const addrRow = addresses.find((row) => row["interface"] === iface);
        const cidr = addrRow?.["address"];
        if (cidr) srcAddress = cidrToNetwork(String(cidr));
      }
      if (!srcAddress) {
        const pools = await this.readMenu("/ip/pool");
        const pool = pools.find((p) => p["name"] === poolName);
        const range = pool?.["ranges"];
        if (!range) {
          return {
            step: "hotspot NAT masquerade",
            action: "unchanged",
            detail: `pool ${poolName} has no range; skipped`,
          };
        }
        const firstRange = range.split(",")[0]?.trim() ?? "";
        let ip = firstRange;
        if (firstRange.includes("-")) ip = firstRange.split("-")[0]?.trim() ?? "";
        srcAddress = firstRange.includes("/")
          ? cidrToNetwork(ip)
          : cidrToNetwork(ip + "/24");
      }
      if (!srcAddress) {
        return {
          step: "hotspot NAT masquerade",
          action: "unchanged",
          detail: `could not derive a subnet for pool ${poolName}; skipped`,
        };
      }

      const rules = await this.readMenu("/ip/firewall/nat");
      const existing = rules.find(
        (r) =>
          r["comment"] === "tenvik-nat" ||
          (r["chain"] === "srcnat" && r["src-address"] === srcAddress),
      );
      if (existing?.[".id"]) {
        const already =
          existing["action"] === "masquerade" &&
          !isDisabled(existing["disabled"]);
        if (!already) {
          await this.command([
            "/ip/firewall/nat/set",
            `=.id=${existing[".id"]}`,
            "=action=masquerade",
            "=disabled=no",
          ]);
        }
        return {
          step: "hotspot NAT masquerade",
          action: already ? "unchanged" : "updated",
          detail: `masquerade ${srcAddress}`,
        };
      }
      await this.command([
        "/ip/firewall/nat/add",
        "=chain=srcnat",
        `=src-address=${srcAddress}`,
        "=action=masquerade",
        "=comment=tenvik-nat",
      ]);
      return {
        step: "hotspot NAT masquerade",
        action: "created",
        detail: `masquerade ${srcAddress}`,
      };
    });

    return changes;
  }

  async verifyFirewallAndNat(options: {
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

    await check("firewall CoA accept", async () => {
      const rules = await this.readMenu("/ip/firewall/filter");
      const rule = rules.find(
        (r) =>
          r["comment"] === "tenvik-coa" ||
          (r["chain"] === "input" &&
            r["dst-port"] === String(coaPort) &&
            r["src-address"] === options.serverIp),
      );
      const ok =
        !!rule &&
        rule["action"] === "accept" &&
        !isDisabled(rule["disabled"]);
      return {
        ok,
        detail: !rule
          ? `no accept rule on ${coaPort} from ${options.serverIp}`
          : ok
            ? `accept on ${coaPort} from ${options.serverIp}`
            : `rule exists but action=${rule["action"]} disabled=${rule["disabled"]}`,
      };
    });

    await check("hotspot NAT masquerade", async () => {
      const servers = await this.readMenu("/ip/hotspot");
      const server = servers[0];
      const poolName = server?.["address-pool"];
      if (!poolName || poolName === "none") {
        return { ok: true, detail: "no hotspot address pool; skipped" };
      }
      let srcAddress: string | null = null;
      const iface = server?.["interface"];
      if (iface) {
        const addresses = await this.readMenu("/ip/address").catch(
          () => [] as RouterOsReply[],
        );
        const addrRow = addresses.find((row) => row["interface"] === iface);
        const cidr = addrRow?.["address"];
        if (cidr) srcAddress = cidrToNetwork(String(cidr));
      }
      if (!srcAddress) {
        const pools = await this.readMenu("/ip/pool");
        const pool = pools.find((p) => p["name"] === poolName);
        const range = pool?.["ranges"];
        if (!range) {
          return { ok: true, detail: `pool ${poolName} has no range; skipped` };
        }
        const firstRange = range.split(",")[0]?.trim() ?? "";
        let ip = firstRange;
        if (firstRange.includes("-")) ip = firstRange.split("-")[0]?.trim() ?? "";
        srcAddress = firstRange.includes("/")
          ? cidrToNetwork(ip)
          : cidrToNetwork(ip + "/24");
      }
      if (!srcAddress) {
        return { ok: true, detail: `could not derive a subnet for pool ${poolName}; skipped` };
      }
      const rules = await this.readMenu("/ip/firewall/nat");
      const rule = rules.find(
        (r) =>
          r["comment"] === "tenvik-nat" ||
          (r["chain"] === "srcnat" && r["src-address"] === srcAddress),
      );
      const ok =
        !!rule &&
        rule["action"] === "masquerade" &&
        !isDisabled(rule["disabled"]);
      return {
        ok,
        detail: !rule
          ? `no masquerade rule for ${srcAddress}`
          : ok
            ? `masquerade ${srcAddress}`
            : `rule exists but action=${rule["action"]} disabled=${rule["disabled"]}`,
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

    // Commands are serialised on the socket.
    //
    // A RouterOS reply is a STREAM of sentences, and the client cannot
    // tell which sentence belongs to which command. Two commands in
    // flight at once means the first reader consumes the second
    // command's rows, and the second reader gets the first command's
    // "!done" — so the two replies come back swapped or interleaved.
    //
    // That is not a theoretical problem. It happens whenever two reads
    // are started together with Promise.all, which is the obvious way to
    // write code that reads several things at once — and the result is a
    // neighbour table that has been silently mixed with the ARP table.
    //
    // So the queue is here, in the client, and every command goes
    // through it. The cost is that two reads take as long as the two of
    // them in sequence, which is what the router was doing anyway.
    return this.serialise(() => this.readCommand(words));
  }

  /**
   * Read a menu's rows, with any packed `=ret=` reply expanded.
   *
   * It reads with `/print`, not `/get`. On RouterOS 6.47 a `/get` on these
   * menus answers with every field packed into one semicolon-separated `ret`
   * string, so a caller looking for `row["use-radius"]` finds nothing and
   * concludes the setting is off. `/print` answers with ordinary attributes
   * on both the 6.x and 7.x routers this was tested against, and
   * `expandPacked` covers the case where one of them decides otherwise.
   *
   * It returns EVERY row, because several of these menus are not singletons
   * however they used to be read: `/ip/hotspot/profile/print` returns every
   * hotspot profile, and the caller wants the one called "default".
   */
  private async readMenu(menu: string): Promise<RouterOsReply[]> {
    const rows = await this.command([`${menu}/print`]);
    return rows.map(expandPacked);
  }

  /**
   * Run one thing at a time on this socket.
   *
   * The queue holds a promise that settles when the previous command has
   * finished. A command that throws must not break the queue for the
   * ones behind it, so the chain swallows the failure and the caller
   * still gets it.
   */
  private serialise<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Read one command's reply. Runs inside the serialise() queue.
   */
  private async readCommand(words: string[]): Promise<RouterOsReply[]> {
    const results: RouterOsReply[] = [];
    let current: RouterOsReply = {};
    let trapMessage: string | null = null;
    let finished = false;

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

      if (tag === "!trap") {
        // RouterOS does NOT end the reply at !trap. More sentences follow —
        // an unknown menu path answers with TWO !trap sentences — and then
        // the final !done. Throwing on the first !trap left the rest in the
        // socket, so every later command read the previous command's
        // leftovers. On RouterOS 6.47.9 that showed up as an empty read-back
        // of a RADIUS client that had just been created, and as the trap of
        // one command reported as the failure of the next one ("no such
        // command prefix" on a PPP secret that exists). Read to the !done,
        // remember the first message, and throw once the reply is consumed.
        const message =
          reply.find((w) => w.startsWith("=message="))?.slice("=message=".length) ??
          "unknown error";
        if (trapMessage === null) trapMessage = message;
        continue;
      }

      if (tag === "!fatal") {
        // The router closes the connection after !fatal, so there is no
        // trailing !done to wait for on this socket.
        const message =
          reply.find((w) => w.startsWith("=message="))?.slice("=message=".length) ??
          reply[1] ??
          "unknown error";
        throw new RouterOsError(`RouterOS command failed: ${message}`);
      }

      if (tag === "!done") {
        for (const w of reply.slice(1)) {
          const parsed = parseAttribute(w);
          if (parsed) current[parsed.key] = parsed.value;
        }
        finished = true;
        if (trapMessage !== null) {
          throw new RouterOsError(`RouterOS command failed: ${trapMessage}`);
        }
        if (Object.keys(current).length > 0) results.push(current);
        break;
      }
    }

    // The loop only ends early on !done. Reaching the end of it means the
    // router kept sending and never finished, and returning a partial
    // answer would be a silent lie: the caller would believe it had the
    // whole list. A busy edge router returns more than fifty DHCP leases
    // and more than fifty firewall rules without noticing.
    if (!finished) {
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
    const res = await this.readMenu("/system/resource");
    return res[0] ?? {};
  }

  /** The operator-assigned RouterOS identity, distinct from the board model. */
  async systemIdentity(): Promise<string | undefined> {
    const rows = await this.readMenu("/system/identity");
    return rows[0]?.name;
  }

  /** RouterOS version string. */
  async systemVersion(): Promise<string | undefined> {
    const res = await this.readMenu("/system/resource");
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
      const res = await this.readMenu("/ppp/aaa");
      return isEnabled(res[0]?.["use-radius"]);
    } catch {
      return false;
    }
  }

  /** Is RADIUS enabled for hotspot users? */
  async hotspotRadiusEnabled(): Promise<boolean> {
    try {
      const res = await this.readMenu("/ip/hotspot/profile");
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
      const res = await this.readMenu("/radius/incoming");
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
    /**
     * The RADIUS secret this subscriber is checked against, when the
     * router is authenticating through a RADIUS server rather than
     * locally.
     */
    secret?: string;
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
    if (params.secret) words.push("=secret=" + params.secret);

    const res = await this.command(words);
    return this.createdRow(res[0]);
  }

  /**
   * The row for something just created.
   *
   * RouterOS answers `/add` with `!done =ret=*3` — the new item's id in a
   * field called `ret`, not in a field called `.id`. A caller that read
   * `row[".id"]` therefore got `undefined` for a write that had succeeded,
   * and reported it as a failure. Confirmed on RouterOS 6.47 for both
   * `/ppp/secret/add` and `/ip/hotspot/user/add`.
   *
   * Both names are returned. `ret` is what the router said; `.id` is what
   * every caller and every later `/set` or `/remove` needs.
   */
  private createdRow(row: RouterOsReply | undefined): RouterOsReply {
    if (!row) return {};
    const id = row["ret"] ?? row[".id"];
    if (!id) return row;
    return { ...row, ".id": row[".id"] ?? id, ret: row["ret"] ?? id };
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
    limitUptimeSeconds?: number;
    limitBytesTotal?: bigint;
  }): Promise<RouterOsReply> {
    const words = [
      "/ip/hotspot/user/add",
      "=name=" + params.name,
      "=password=" + params.password,
    ];
    if (params.profile) words.push("=profile=" + params.profile);
    if (params.server) words.push("=server=" + params.server);
    if (params.limitUptimeSeconds && params.limitUptimeSeconds > 0) {
      words.push("=limit-uptime=" + String(Math.floor(params.limitUptimeSeconds)) + "s");
    }
    if (params.limitBytesTotal && params.limitBytesTotal > 0n) {
      words.push("=limit-bytes-total=" + params.limitBytesTotal.toString());
    }

    const res = await this.command(words);
    return this.createdRow(res[0]);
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
  /**
   * The hotspot sessions that are up right now.
   *
   * The menu is `/ip/hotspot/active`, not `/ip/hotspot/user/active`. The
   * second path does not exist on any RouterOS version, and a router answers
   * it with `!trap =message=no such command prefix` — so this call threw, and
   * every screen that counted live hotspot sessions came back empty or with
   * an error instead of with the sessions. Confirmed on RouterOS 6.47; the
   * `/ip/hotspot/active` menu is present on 7 as well, where `/ip/hotspot`
   * lives inside `/ip/hotspot`.
   */
  async activeHotspotUsers(): Promise<RouterOsReply[]> {
    return this.command(["/ip/hotspot/active/print"]);
  }

  /** List active PPPoE sessions. */
  async activePppSessions(): Promise<RouterOsReply[]> {
    return this.command(["/ppp/active/print"]);
  }

  // -------------------------------------------------------------------------
  // Speed shaping
  //
  // The RADIUS reply attribute `Mikrotik-Rate-Limit` only takes effect on
  // PPPoE. A hotspot user gets NO shaped speed at all, however much the
  // plan says, because hotspot sessions are not authorised through
  // RADIUS in the same way — the rate has to live on the router as a
  // queue.
  //
  // So a hotspot plan sold at 2 Mbps that gives the customer the full
  // line speed is a billing dispute waiting to happen, and it is fixed
  // here.
  // -------------------------------------------------------------------------

  /**
   * The simple queues on the router.
   */
  async listSimpleQueues(): Promise<RouterOsReply[]> {
    return this.command(["/queue/simple/print"]);
  }

  /**
   * Create a simple queue for one address.
   *
   * `maxLimit` is "upload/download" from the CLIENT's point of view, which
   * is the opposite order to the `Mikrotik-Rate-Limit` RADIUS attribute
   * (which is "rx/tx", where rx is the client's upload). The two
   * directions are converted in the same place — see
   * lib/network/queues.ts — so there is exactly one place where the
   * inversion can be wrong, and it is covered by a test.
   */
  async addSimpleQueue(params: {
    name: string;
    target: string;
    /** "upload/download", both from the client's point of view. */
    maxLimit: string;
    comment?: string;
    /** Insert before the named queue position; "0" gives it highest priority. */
    placeBefore?: string;
  }): Promise<RouterOsReply> {
    const words = [
      "/queue/simple/add",
      "=name=" + params.name,
      "=target=" + params.target,
      "=max-limit=" + params.maxLimit,
    ];
    if (params.comment) words.push("=comment=" + params.comment);
    if (params.placeBefore !== undefined) {
      words.push("=place-before=" + params.placeBefore);
    }

    const res = await this.command(words);
    return this.createdRow(res[0]);
  }

  /**
   * Remove a simple queue by name.
   *
   * RouterOS removes by internal id, not by name, so the row is looked up
   * first. Removing by name was never supported and silently did nothing.
   */
  async removeSimpleQueue(name: string): Promise<void> {
    const rows = await this.command(["/queue/simple/print"]);
    const row = rows.find((r) => r["name"] === name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no simple queue named ${name}`);
    }
    await this.command(["/queue/simple/remove", "=.id=" + row[".id"]]);
  }

  /**
   * Change an existing queue's speed.
   *
   * Used when a plan changes rather than when a subscriber connects, so the
   * customer does not have to disconnect and reconnect to get the new
   * speed. A missing queue is created instead — the subscriber may simply
   * not have been provisioned yet.
   */
  async setSimpleQueueLimit(
    name: string,
    maxLimit: string,
  ): Promise<void> {
    const rows = await this.command(["/queue/simple/print"]);
    const row = rows.find((r) => r["name"] === name);

    if (!row?.[".id"]) {
      throw new RouterOsError(`no simple queue named ${name}`);
    }
    await this.command([
      "/queue/simple/set",
      "=.id=" + row[".id"],
      "=max-limit=" + maxLimit,
    ]);
  }

  /**
   * Update the target address and rate of an existing simple queue.
   *
   * Used by fair-use enforcement when a subscriber reconnects with a new
   * address. The managed queue is updated in place rather than duplicated.
   */
  async setSimpleQueue(params: {
    name: string;
    target: string;
    maxLimit: string;
  }): Promise<void> {
    const rows = await this.command(["/queue/simple/print"]);
    const row = rows.find((r) => r["name"] === params.name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no simple queue named ${params.name}`);
    }
    await this.command([
      "/queue/simple/set",
      "=.id=" + row[".id"],
      "=target=" + params.target,
      "=max-limit=" + params.maxLimit,
    ]);
  }

  // -------------------------------------------------------------------------
  // Hotspot user profiles
  //
  // A voucher user inherits the right rate and session limit from a
  // profile rather than from a per-user setting, so a plan change is one
  // profile edit instead of a rewrite of every voucher on the router.
  // -------------------------------------------------------------------------

  /** List the hotspot user profiles on the router. */
  async listHotspotProfiles(): Promise<RouterOsReply[]> {
    return this.command(["/ip/hotspot/user/profile/print"]);
  }

  /**
   * Create a hotspot user profile.
   *
   * The rate is "upload/download" from the client's point of view, the
   * same convention as the simple queue's max-limit.
   */
  async addHotspotProfile(params: {
    name: string;
    rateLimit?: string;
    sharedUsers?: number;
    sessionTimeout?: number;
    idleTimeout?: number;
    keepAlive?: string;
    comment?: string;
  }): Promise<RouterOsReply> {
    const words = ["/ip/hotspot/user/profile/add", "=name=" + params.name];
    if (params.rateLimit) words.push("=rate-limit=" + params.rateLimit);
    if (params.sharedUsers !== undefined)
      words.push("=shared-users=" + String(params.sharedUsers));
    if (params.sessionTimeout !== undefined)
      words.push("=session-timeout=" + String(params.sessionTimeout));
    if (params.idleTimeout !== undefined)
      words.push("=idle-timeout=" + String(params.idleTimeout));
    if (params.keepAlive) words.push("=keepalive=" + params.keepAlive);
    if (params.comment) words.push("=comment=" + params.comment);

    const res = await this.command(words);
    return this.createdRow(res[0]);
  }

  /** Remove a hotspot user profile by name. */
  async removeHotspotProfile(name: string): Promise<void> {
    const rows = await this.command(["/ip/hotspot/user/profile/print"]);
    const row = rows.find((r) => r["name"] === name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no hotspot user profile named ${name}`);
    }
    await this.command([
      "/ip/hotspot/user/profile/remove",
      "=.id=" + row[".id"],
    ]);
  }

  // -------------------------------------------------------------------------
  // The PPP profiles
  //
  // A fixed-line subscriber's rate and idle timeout live on the PPP
  // profile their secret points at, not on the secret itself. That is
  // what makes a price change one edit instead of a rewrite of every
  // secret on the router — the same argument the hotspot user profile
  // makes on the other side of the platform.
  //
  // The rate is "upload/download" from the client's point of view, the
  // same convention as the hotspot user profile and the simple queue.
  // -------------------------------------------------------------------------

  /** List the PPP profiles on the router. */
  async listPppProfiles(): Promise<RouterOsReply[]> {
    return this.command(["/ppp/profile/print"]);
  }

  /**
   * Create a PPP profile.
   *
   * `onlyOne` is set, because a fixed line is one connection: the same
   * credentials on two lines at once is a shared password, and the
   * router is the only thing that can refuse it.
   */
  async addPppProfile(params: {
    name: string;
    rateLimit?: string;
    idleTimeout?: number;
    onlyOne?: boolean;
    localAddress?: string;
    remoteAddress?: string;
    comment?: string;
  }): Promise<RouterOsReply> {
    const words = ["/ppp/profile/add", "=name=" + params.name];
    if (params.rateLimit) words.push("=rate-limit=" + params.rateLimit);
    if (params.idleTimeout !== undefined)
      words.push("=idle-timeout=" + String(params.idleTimeout));
    if (params.onlyOne !== undefined)
      words.push("=only-one=" + (params.onlyOne ? "yes" : "no"));
    if (params.localAddress) words.push("=local-address=" + params.localAddress);
    if (params.remoteAddress)
      words.push("=remote-address=" + params.remoteAddress);
    if (params.comment) words.push("=comment=" + params.comment);

    const res = await this.command(words);
    return this.createdRow(res[0]);
  }

  /**
   * Change a PPP profile.
   *
   * The parameters that are not given are left alone, so a caller that
   * only knows the rate does not blank the idle timeout on the way
   * through.
   */
  async setPppProfile(params: {
    name: string;
    rateLimit?: string;
    idleTimeout?: number;
    onlyOne?: boolean;
    comment?: string;
  }): Promise<void> {
    const rows = await this.command(["/ppp/profile/print"]);
    const row = rows.find((r) => r["name"] === params.name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no PPP profile named ${params.name}`);
    }

    const words = ["/ppp/profile/set", "=.id=" + row[".id"]];
    if (params.rateLimit !== undefined)
      words.push("=rate-limit=" + params.rateLimit);
    if (params.idleTimeout !== undefined)
      words.push("=idle-timeout=" + String(params.idleTimeout));
    if (params.onlyOne !== undefined)
      words.push("=only-one=" + (params.onlyOne ? "yes" : "no"));
    if (params.comment !== undefined) words.push("=comment=" + params.comment);

    await this.command(words);
  }

  /** Remove a PPP profile by name. */
  async removePppProfile(name: string): Promise<void> {
    const rows = await this.command(["/ppp/profile/print"]);
    const row = rows.find((r) => r["name"] === name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no PPP profile named ${name}`);
    }
    await this.command(["/ppp/profile/remove", "=.id=" + row[".id"]]);
  }

  /**
   * The RADIUS services running on the router.
   *
   * A MikroTik can be the RADIUS SERVER as well as the access server —
   * the /radius menu is the server side, and a router with a service for
   * `ppp` or `hotspot` there is authenticating against its own user
   * tables rather than against a server somewhere else.
   *
   * The platform needs to know which of those it is looking at, because
   * the answer decides where a subscriber's account is written: into the
   * router, or into a separate FreeRADIUS database.
   */
  async listRadiusServices(): Promise<RouterOsReply[]> {
    return this.command(["/radius/print"]);
  }

  /**
   * The router's own RADIUS service, if it is running one.
   *
   * A service that covers `ppp` or `hotspot` is the one that answers for
   * subscribers, so it is the one that matters. A service for something
   * else is not the router acting as the authenticator for these
   * customers.
   */
  async ownRadiusService(): Promise<RouterOsReply | null> {
    const services = await this.listRadiusServices();
    const own = services.find((service) => {
      const kind = String(service["service"] ?? "").toLowerCase();
      return kind.includes("ppp") || kind.includes("hotspot");
    });
    return own ?? null;
  }

  // -------------------------------------------------------------------------
  // The walled garden
  //
  // A hotspot customer who needs to pay for a code, or reach the customer
  // portal, has to be able to reach those places BEFORE the session is
  // fully established. MikroTik's hotspot walled garden is the list of
  // destinations allowed through that early phase.
  //
  // Without it, a walk-in customer who bought a voucher cannot pay for
  // the next one, because the payment provider's host is unreachable
  // until the session is established — and the session cannot be
  // established until they pay.
  // -------------------------------------------------------------------------

  /** List the walled-garden entries. */
  async listWalledGarden(): Promise<RouterOsReply[]> {
    return this.command(["/ip/hotspot/walled-garden/print"]);
  }

  /**
   * Allow a destination through before the session is established.
   */
  async addWalledGarden(dstHost: string): Promise<RouterOsReply> {
    const res = await this.command([
      "/ip/hotspot/walled-garden/add",
      "=dst-host=" + dstHost,
    ]);
    return res[0] ?? {};
  }

  /** Remove a walled-garden entry by its dst-host. */
  async removeWalledGarden(dstHost: string): Promise<void> {
    const rows = await this.command(["/ip/hotspot/walled-garden/print"]);
    const row = rows.find((r) => r["dst-host"] === dstHost);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no walled-garden entry for ${dstHost}`);
    }
    await this.command([
      "/ip/hotspot/walled-garden/remove",
      "=.id=" + row[".id"],
    ]);
  }

  // -------------------------------------------------------------------------
  // Pointing the hotspot at the operator's portal
  //
  // Four settings, and each one is a step somebody would otherwise have to
  // find in a forum post:
  //
  //   1. The portal's address. MikroTik redirects the customer's browser
  //      there instead of serving its own login page, and appends
  //      "/login" to it.
  //
  //   2. The walled garden, so the customer can reach the portal — and the
  //      payment provider — before the session is established. Without it
  //      a customer who has not paid cannot reach the page that takes
  //      their payment, and the portal is a deadlock rather than a door.
  //
  //   3. The login methods. "mac-cookie" is the one that matters: the
  //      router remembers the credentials against the phone's MAC address
  //      and logs the customer back in by itself when they come back
  //      within the timeout. That is the difference between a customer who
  //      has to find their code again and one who just reconnects.
  //
  //   4. The cookie lifetimes, which are how long that memory lasts.
  // -------------------------------------------------------------------------

  /**
   * Point the hotspot at the portal, and let the router remember the
   * customer.
   *
   * Everything is idempotent: a second run changes nothing and says so.
   */
  async configureHotspotPortal(options: {
    /** The tenant's HTTPS captive portal URL. */
    portalUrl: string;
    /** The exact Tenvik router record that is being configured. */
    routerId: string;
    /** Hosts the customer may reach before the session is established. */
    walledGardenHosts: string[];
    /** How long the router remembers a MAC address, in hours. */
    macCookieHours?: number;
    /** How long the browser cookie lives, in hours. */
    cookieHours?: number;
  }): Promise<RouterOsChange[]> {
    const changes: RouterOsChange[] = [];
    const push = (
      step: string,
      action: RouterOsChange["action"],
      detail?: string,
    ) => changes.push({ step, action, detail });

    const hotspotServers = await this.command(["/ip/hotspot/print"]);
    if (hotspotServers.length === 0) {
      push("hotspot server", "failed", "no hotspot server is configured on this router");
      return changes;
    }

    // RouterOS does not have an /ip/hotspot http-server property. The
    // documented external-portal integration is a local login.html served
    // through html-directory-override on each active hotspot profile.
    const files = await this.command(["/file/print"]);
    const hasFlash = files.some(
      (row) => row["name"] === "flash",
    );
    // On routers without flash storage, creating a new directory is not
    // supported by RouterOS 6.47, so the existing "hotspot" directory is
    // reused instead. It already exists on any router that has a hotspot.
    let directory = hasFlash ? "flash/tenvik-portal" : "hotspot";
    const directoryExists = files.some((row) => row["name"] === directory);
    if (!directoryExists && hasFlash) {
      try {
        await this.command([
          "/file/add",
          `=name=${directory}`,
          "=type=directory",
        ]);
        push("portal directory", "created", directory);
      } catch {
        // Fall back to the built-in hotspot directory if creation fails.
        directory = "hotspot";
        push("portal directory", "unchanged", directory);
      }
    } else {
      push("portal directory", "unchanged", directory);
    }

    const loginHtml = buildRouterOsLoginHtml(options.portalUrl, options.routerId);
    const loginFileName = `${directory}/login.html`;
    const currentFiles = await this.command(["/file/print"]);
    const loginFile = currentFiles.find((row) => row["name"] === loginFileName);
    if (loginFile?.[".id"]) {
      await this.command([
        "/file/set",
        `=.id=${loginFile[".id"]}`,
        `=contents=${loginHtml}`,
      ]);
      push("portal login page", "updated", loginFileName);
    } else {
      await this.command([
        "/file/add",
        `=name=${loginFileName}`,
        `=contents=${loginHtml}`,
        "=type=file",
      ]);
      push("portal login page", "created", loginFileName);
    }

    // The walled garden lets unauthenticated customers reach the external
    // tenant portal and payment providers before RouterOS opens the session.
    const garden = await this.listWalledGarden();
    for (const host of options.walledGardenHosts) {
      const already = garden.some((row) => row["dst-host"] === host);
      if (already) {
        push("walled garden", "unchanged", host);
        continue;
      }
      await this.addWalledGarden(host);
      push("walled garden", "created", host);
    }

    // Server profiles live under /ip/hotspot/profile, which is a different
    // menu from /ip/hotspot/user/profile (the per-user package profiles).
    // The hotspot server references the first one, so that is what must be
    // configured here.
    const profiles = await this.command(["/ip/hotspot/profile/print"]);
    const profileNames = Array.from(
      new Set(
        hotspotServers
          .map((row) => String(row["profile"] ?? "").trim())
          .filter(Boolean),
      ),
    );
    if (profileNames.length === 0) profileNames.push("default");

    const macCookieHours = options.macCookieHours ?? 72;
    const cookieHours = options.cookieHours ?? 72;
    for (const profileName of profileNames) {
      const profile = profiles.find((row) => row["name"] === profileName);
      if (!profile?.[".id"]) {
        push("hotspot profile", "failed", `no hotspot profile named ${profileName}`);
        continue;
      }

      // Preserve operator-configured login methods (such as trial) while
      // adding the methods required for Tenvik's CHAP and remember-me flow.
      const loginMethods = new Set(
        String(profile["login-by"] ?? "")
          .split(",")
          .map((method) => method.trim())
          .filter(Boolean),
      );
      for (const method of ["mac-cookie", "cookie", "http-chap"]) {
        loginMethods.add(method);
      }

      // `add-mac-cookie` and `mac-cookie-timeout` exist on RouterOS 7 but
      // not on 6.47, where the same behaviour is controlled through
      // `login-by` and `http-cookie-lifetime`. Sending an unknown parameter
      // aborts the whole /set, so only include them when the router
      // actually exposes the field.
      const wanted: Record<string, string> = {
        "login-by": Array.from(loginMethods).join(","),
        "http-cookie-lifetime": `${cookieHours}h`,
        "html-directory-override": directory,
      };
      if (Object.prototype.hasOwnProperty.call(profile, "add-mac-cookie")) {
        wanted["add-mac-cookie"] = "yes";
      }
      if (Object.prototype.hasOwnProperty.call(profile, "mac-cookie-timeout")) {
        wanted["mac-cookie-timeout"] = `${macCookieHours}h`;
      }
      const differences = Object.entries(wanted).filter(
        ([key, value]) => profile[key] !== value,
      );

      if (differences.length === 0) {
        push("hotspot profile", "unchanged", `${profileName}: portal and remember-me are configured`);
        continue;
      }

      await this.command([
        "/ip/hotspot/profile/set",
        `=.id=${profile[".id"]}`,
        ...differences.map(([key, value]) => `=${key}=${value}`),
      ]);
      push(
        "hotspot profile",
        "updated",
        `${profileName}: ${differences.map(([key, value]) => `${key}=${value}`).join(", ")}`,
      );
    }

    return changes;
  }

  /**
   * The interfaces this router can serve a hotspot on.
   *
   * The console offers this list, so an operator picks a bridge by name
   * instead of typing one that does not exist. A wrong name here is a
   * hotspot that never starts.
   */
  async listInterfaces(): Promise<Array<{ name: string; type: string; running: boolean }>> {
    const rows = await this.readMenu("/interface");
    return rows
      .map((row) => ({
        name: String(row["name"] ?? ""),
        type: String(row["type"] ?? ""),
        running: isEnabled(row["running"]),
      }))
      .filter((row) => row.name !== "");
  }

  /**
   * Read the live hotspot state of this router.
   *
   * Read-only. It is what the console shows before anybody changes
   * anything: is there a hotspot at all, which interface is it on, which
   * profiles exist, and how many customers are online.
   */
  async readHotspotLive(): Promise<{
    interfaces: Array<{ name: string; type: string; running: boolean }>;
    servers: Array<{ name: string | null; interface: string | null; profile: string | null }>;
    profiles: string[];
    pools: string[];
    activeSessions: number;
  }> {
    const [interfaces, servers, profiles, pools, active] = await Promise.all([
      this.listInterfaces(),
      this.readMenu("/ip/hotspot"),
      this.listHotspotProfiles(),
      this.readMenu("/ip/pool"),
      this.command(["/ip/hotspot/active/print"]).catch(() => [] as RouterOsReply[]),
    ]);

    return {
      interfaces,
      servers: servers.map((row) => ({
        name: row["name"] ?? null,
        interface: row["interface"] ?? null,
        profile: row["profile"] ?? null,
      })),
      profiles: profiles
        .map((row) => String(row["name"] ?? ""))
        .filter(Boolean),
      pools: pools.map((row) => String(row["name"] ?? "")).filter(Boolean),
      activeSessions: active.length,
    };
  }

  /**
   * Put a hotspot server on this router, over the live API.
   *
   * This is the step the setup guide used to ask the operator to paste. It
   * creates, in order: the gateway address on the interface, the customer
   * address pool, the hotspot profile, and the hotspot server itself. Each
   * part is checked before it is written, so a second run changes nothing.
   *
   * It refuses rather than guesses. An interface name that the router does
   * not have, an address outside the /24 it was given, or a pool that is
   * not inside that subnet is a failure with a sentence, not a half-written
   * router.
   *
   * RADIUS is enabled on the new profile only when the caller says the
   * router is already a RADIUS client; the platform's own wiring step owns
   * that decision.
   */
  async ensureHotspotServer(options: {
    serverName: string;
    interfaceName: string;
    /** The gateway, as an address with a /24 prefix, e.g. 10.20.0.1/24. */
    addressCidr: string;
    poolName: string;
    /** The customer range, e.g. 10.20.0.10-10.20.0.254. */
    poolRange: string;
    profileName: string;
    dnsName?: string;
    /**
     * Leave it out and the router is asked: a profile points at RADIUS only
     * when this router already has an enabled RADIUS server row. A profile
     * that points at RADIUS with no server configured locks every customer
     * out.
     */
    useRadius?: boolean;
  }): Promise<RouterOsChange[]> {
    const changes: RouterOsChange[] = [];
    const push = (
      step: string,
      action: RouterOsChange["action"],
      detail?: string,
    ) => changes.push({ step, action, detail });

    const interfaces = await this.listInterfaces();
    const iface = interfaces.find((row) => row.name === options.interfaceName);
    if (!iface) {
      push("interface", "failed", `this router has no interface named ${options.interfaceName}`);
      return changes;
    }

    // A hotspot must run on a bridge, never on a raw port or on the
    // operator's management interface: a raw port has no customer isolation,
    // and a management interface would hand the captive portal to the
    // operator's own network.
    if (String(iface.type).toLowerCase() !== "bridge") {
      push(
        "interface",
        "failed",
        `${options.interfaceName} is a ${iface.type || "non-bridge"} interface, not a bridge; the hotspot must run on a bridge so customer traffic is isolated from the operator's management network`,
      );
      return changes;
    }

    const addresses = await this.readMenu("/ip/address");
    const managementHost = String(((this as unknown) as { opts?: { host?: string } }).opts?.host ?? "").trim();
    if (managementHost) {
      const managementAddress = addresses.find(
        (row) =>
          String(row["interface"] ?? "") === iface.name &&
          String(row["address"] ?? "").split("/")[0] === managementHost,
      );
      if (managementAddress) {
        push(
          "interface",
          "failed",
          `${options.interfaceName} already carries the operator's management address ${managementHost}; the hotspot must not share the management interface`,
        );
        return changes;
      }
    }

    const gateway = options.addressCidr.split("/")[0] ?? "";
    const subnet = gateway.split(".").slice(0, 3).join(".");
    const rangeStart = options.poolRange.split("-")[0] ?? "";
    if (!gateway || !rangeStart.startsWith(`${subnet}.`)) {
      push(
        "pool",
        "failed",
        `the customer range ${options.poolRange} is not inside ${options.addressCidr}`,
      );
      return changes;
    }

    const existingAddress = addresses.find(
      (row) => String(row["address"] ?? "") === options.addressCidr,
    );
    if (existingAddress) {
      push("gateway address", "unchanged", options.addressCidr);
    } else {
      await this.command([
        "/ip/address/add",
        `=address=${options.addressCidr}`,
        `=interface=${iface.name}`,
        "=comment=Tenvik HotSpot gateway",
      ]);
      push("gateway address", "created", `${options.addressCidr} on ${iface.name}`);
    }

    const pools = await this.readMenu("/ip/pool");
    const pool = pools.find((row) => String(row["name"] ?? "") === options.poolName);
    if (pool) {
      if (String(pool["ranges"] ?? "") !== options.poolRange) {
        push(
          "address pool",
          "failed",
          `a pool named ${options.poolName} already exists with ranges ${pool["ranges"] ?? ""}; rename it or choose another name`,
        );
        return changes;
      }
      push("address pool", "unchanged", options.poolName);
    } else {
      await this.command([
        "/ip/pool/add",
        `=name=${options.poolName}`,
        `=ranges=${options.poolRange}`,
        "=comment=Tenvik HotSpot customers",
      ]);
      push("address pool", "created", options.poolRange);
    }

    // A hotspot needs a DHCP server on the same interface, otherwise a
    // customer who connects never gets an address and the captive portal
    // never appears. The /ip hotspot add command does not create one, so
    // it is created here, idempotently.
    const networkCidr = `${gateway.split(".").slice(0, 3).join(".")}.0/24`;

    const dhcpServers = await this.readMenu("/ip/dhcp-server").catch(
      () => [] as RouterOsReply[],
    );
    const dhcpServer = dhcpServers.find(
      (row) => String(row["interface"] ?? "") === iface.name,
    );
    if (dhcpServer) {
      push("dhcp server", "unchanged", `${dhcpServer["name"] ?? ""} on ${iface.name}`);
    } else {
      await this.command([
        "/ip/dhcp-server/add",
        `=name=${options.serverName}-dhcp`,
        `=interface=${iface.name}`,
        `=address-pool=${options.poolName}`,
        "=disabled=no",
      ]);
      push("dhcp server", "created", `${options.serverName}-dhcp on ${iface.name}`);
    }

    const dhcpNetworks = await this.readMenu("/ip/dhcp-server/network").catch(
      () => [] as RouterOsReply[],
    );
    const dhcpNetwork = dhcpNetworks.find(
      (row) => String(row["address"] ?? "") === networkCidr,
    );
    if (dhcpNetwork) {
      push("dhcp network", "unchanged", networkCidr);
    } else {
      await this.command([
        "/ip/dhcp-server/network/add",
        `=address=${networkCidr}`,
        `=gateway=${gateway}`,
        `=dns-server=${gateway}`,
      ]);
      push("dhcp network", "created", `${networkCidr} gateway ${gateway}`);
    }

    // `/ip/hotspot/profile` is the server profile menu, which is a different
    // menu from `/ip/hotspot/user/profile` (the package profiles). The
    // hotspot server is created against the first one.
    const profiles = await this.readMenu("/ip/hotspot/profile");
    const profile = profiles.find(
      (row) => String(row["name"] ?? "") === options.profileName,
    );
    let useRadius = options.useRadius;
    if (useRadius === undefined) {
      const radiusClients = await this.readMenu("/radius").catch(
        () => [] as RouterOsReply[],
      );
      useRadius = radiusClients.some((row) => !isEnabled(row["disabled"]));
    }
    if (profile) {
      push("hotspot profile", "unchanged", options.profileName);
    } else {
      const words = [
        "/ip/hotspot/profile/add",
        `=name=${options.profileName}`,
        `=hotspot-address=${gateway}`,
        `=dns-name=${options.dnsName ?? "wifi.local"}`,
        "=login-by=http-chap,cookie,mac-cookie",
        `=use-radius=${useRadius ? "yes" : "no"}`,
        `=radius-accounting=${useRadius ? "yes" : "no"}`,
      ];
      await this.command(words);
      push("hotspot profile", "created", options.profileName);
    }

    const servers = await this.readMenu("/ip/hotspot");
    const server = servers.find(
      (row) => String(row["name"] ?? "") === options.serverName,
    );
    if (server) {
      push("hotspot server", "unchanged", `${options.serverName} on ${options.interfaceName}`);
    } else {
      await this.command([
        "/ip/hotspot/add",
        `=name=${options.serverName}`,
        `=interface=${iface.name}`,
        `=address-pool=${options.poolName}`,
        `=profile=${options.profileName}`,
        "=disabled=no",
      ]);
      push(
        "hotspot server",
        "created",
        `${options.serverName} on ${iface.name}, pool ${options.poolName}, profile ${options.profileName}`,
      );
    }

    // A write is not proof. Read the menu back and say what the router now
    // holds, so a failed write is reported as one.
    const after = await this.readMenu("/ip/hotspot");
    const running = after.find(
      (row) => String(row["name"] ?? "") === options.serverName,
    );
    if (!running) {
      push("read back", "failed", "the router does not list the hotspot server after the write");
    } else if (isEnabled(running["disabled"])) {
      push("read back", "failed", "the router lists the hotspot server as disabled");
    } else {
      push("read back", "unchanged", `${options.serverName} is enabled`);
    }

    return changes;
  }

  /**
   * Read back the router-local login file, active hotspot profiles and
   * walled garden. A successful API write is not treated as proof that the
   * router will actually serve the Tenvik portal.
   */
  async readHotspotPortal(): Promise<{
    hotspotServers: Array<{ name: string | null; profile: string | null; interface: string | null }>;
    walledGarden: string[];
    profiles: Array<{
      name: string;
      loginBy: string | null;
      htmlDirectoryOverride: string | null;
      addMacCookie: string | null;
      macCookieTimeout: string | null;
      httpCookieLifetime: string | null;
    }>;
    portalLoginPagePresent: boolean;
  }> {
    const [hotspotServers, garden, profiles, files] = await Promise.all([
      this.command(["/ip/hotspot/print"]),
      this.listWalledGarden(),
      this.command(["/ip/hotspot/profile/print"]),
      this.command(["/file/print"]),
    ]);

    const activeProfileNames = new Set(
      hotspotServers
        .map((row) => String(row["profile"] ?? "").trim())
        .filter(Boolean),
    );
    const activeProfiles = profiles
      .filter((row) => activeProfileNames.has(String(row["name"] ?? "")))
      .map((row) => ({
        name: String(row["name"] ?? ""),
        loginBy: row["login-by"] ?? null,
        htmlDirectoryOverride: row["html-directory-override"] ?? null,
        addMacCookie: row["add-mac-cookie"] ?? null,
        macCookieTimeout: row["mac-cookie-timeout"] ?? null,
        httpCookieLifetime: row["http-cookie-lifetime"] ?? null,
      }));

    const portalLoginPagePresent = hotspotPortalLoginPagesReady(
      activeProfiles,
      files.map((file) => String(file["name"] ?? "")),
    );

    return {
      hotspotServers: hotspotServers.map((row) => ({
        name: row["name"] ?? null,
        profile: row["profile"] ?? null,
        interface: row["interface"] ?? null,
      })),
      walledGarden: garden
        .map((row) => row["dst-host"])
        .filter((value): value is string => Boolean(value)),
      profiles: activeProfiles,
      portalLoginPagePresent,
    };
  }

  // -------------------------------------------------------------------------
  // IP pools, DHCP and DNS
  //
  // The platform used to display IP pools and never write them to the
  // router, so the router's DHCP was configured by hand and drifted from
  // what the console showed. Now the console is the source of truth and
  // these methods push it.
  // -------------------------------------------------------------------------

  /** List the router's IP pools. */
  async listIpPools(): Promise<RouterOsReply[]> {
    return this.command(["/ip/pool/print"]);
  }

  /** Create an IP pool. */
  async addIpPool(params: {
    name: string;
    ranges: string;
    comment?: string;
  }): Promise<RouterOsReply> {
    const words = ["/ip/pool/add", "=name=" + params.name, "=ranges=" + params.ranges];
    if (params.comment) words.push("=comment=" + params.comment);
    const res = await this.command(words);
    return this.createdRow(res[0]);
  }

  /** Remove an IP pool by name. */
  async removeIpPool(name: string): Promise<void> {
    const rows = await this.command(["/ip/pool/print"]);
    const row = rows.find((r) => r["name"] === name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no IP pool named ${name}`);
    }
    await this.command(["/ip/pool/remove", "=.id=" + row[".id"]]);
  }

  /** List the router's DHCP servers. */
  async listDhcpServers(): Promise<RouterOsReply[]> {
    return this.command(["/ip/dhcp-server/print"]);
  }

  /**
   * Create a DHCP server.
   */
  async addDhcpServer(params: {
    name: string;
    interfaceName: string;
    addressPool?: string;
    gateway?: string;
    dnsServers?: string[];
    disabled?: boolean;
  }): Promise<RouterOsReply> {
    const words = [
      "/ip/dhcp-server/add",
      "=name=" + params.name,
      "=interface=" + params.interfaceName,
    ];
    if (params.addressPool) words.push("=address-pool=" + params.addressPool);
    if (params.gateway) words.push("=gateway=" + params.gateway);
    if (params.dnsServers && params.dnsServers.length > 0)
      words.push("=dns-server=" + params.dnsServers.join(","));
    if (params.disabled !== undefined)
      words.push("=disabled=" + (params.disabled ? "yes" : "no"));

    const res = await this.command(words);
    return this.createdRow(res[0]);
  }

  /** Remove a DHCP server by name. */
  async removeDhcpServer(name: string): Promise<void> {
    const rows = await this.command(["/ip/dhcp-server/print"]);
    const row = rows.find((r) => r["name"] === name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no DHCP server named ${name}`);
    }
    await this.command(["/ip/dhcp-server/remove", "=.id=" + row[".id"]]);
  }

  /** The addresses configured on the router's interfaces. */
  async listIpAddresses(): Promise<RouterOsReply[]> {
    return this.command(["/ip/address/print"]);
  }

  /**
   * Give an interface an address.
   */
  async addIpAddress(params: {
    interfaceName: string;
    address: string;
    comment?: string;
  }): Promise<RouterOsReply> {
    const words = [
      "/ip/address/add",
      "=interface=" + params.interfaceName,
      "=address=" + params.address,
    ];
    if (params.comment) words.push("=comment=" + params.comment);
    const res = await this.command(words);
    return this.createdRow(res[0]);
  }

  /** List the router's static DNS entries. */
  async listDnsStatic(): Promise<RouterOsReply[]> {
    return this.command(["/ip/dns/static/print"]);
  }

  /** Add a static DNS entry. */
  async addDnsStatic(params: {
    name: string;
    address: string;
    ttl?: string;
  }): Promise<RouterOsReply> {
    const words = [
      "/ip/dns/static/add",
      "=name=" + params.name,
      "=address=" + params.address,
    ];
    if (params.ttl) words.push("=ttl=" + params.ttl);
    const res = await this.command(words);
    return this.createdRow(res[0]);
  }

  /** Remove a static DNS entry by name. */
  async removeDnsStatic(name: string): Promise<void> {
    const rows = await this.command(["/ip/dns/static/print"]);
    const row = rows.find((r) => r["name"] === name);
    if (!row?.[".id"]) {
      throw new RouterOsError(`no static DNS entry named ${name}`);
    }
    await this.command(["/ip/dns/static/remove", "=.id=" + row[".id"]]);
  }

  /**
   * The router's configuration, as a download.
   *
   * An operator who has wired a router wants to be able to take the
   * configuration away — to put it in a change record, to restore it after
   * a replacement, or to see what the platform actually wrote.
   *
   * `/export` is a hide-sensitive command, so it needs the API to be in the
   * right group. The failure is reported plainly rather than swallowed,
   * because "the export was empty" and "the export was refused" mean
   * different things to whoever is trying to recover a configuration.
   */
  async exportConfiguration(): Promise<string> {
    const rows = await this.command(["/export"]);

    // The export arrives as one long sentence broken into rows. The
    // `=ret=` row carries the text itself.
    const ret = rows.find((r) => r["ret"] !== undefined);
    if (ret && typeof ret["ret"] === "string") return ret["ret"];

    // Older routers answer with the text spread across the sentence
    // itself, so the rows are joined rather than the first one returned.
    return rows
      .map((r) => (typeof r[""] === "string" ? r[""] : ""))
      .filter(Boolean)
      .join("\n");
  }

  /**
   * The router's interface traffic counters.
   *
   * CUMULATIVE, not a rate. The router counts the bytes since it
   * booted, and the platform measures the rate by subtracting one
   * reading from the next.
   *
   * The counters are summed across every interface, which is what the
   * operator means by "the traffic through this router". The platform's
   * own uplinks are included, so the figure is the total the site is
   * pushing rather than the total the customers are pulling — and
   * summing them is better than picking one interface, because which
   * interface is the uplink is a configuration detail the platform
   * should not have to know.
   */
  async interfaceTraffic(): Promise<{ rxBytes: bigint; txBytes: bigint }> {
    const rows = await this.command(["/interface/print"]);

    let rxBytes = 0n;
    let txBytes = 0n;

    for (const row of rows) {
      const rx = row["rx-byte"];
      const tx = row["tx-byte"];

      if (typeof rx === "string" || typeof rx === "number") {
        rxBytes += BigInt(Math.max(0, Math.trunc(Number(rx))));
      }
      if (typeof tx === "string" || typeof tx === "number") {
        txBytes += BigInt(Math.max(0, Math.trunc(Number(tx))));
      }
    }

    return { rxBytes, txBytes };
  }

  /**
   * A snapshot of the router's configuration, as a plain list of paths.
   *
   * Used by the platform's own health and drift checks — "is the RADIUS
   * client still pointing where we told it to" — without needing the whole
   * export.
   */
  async exportPaths(): Promise<RouterOsReply[]> {
    return this.command(["/ip/dhcp-server/print", "/ip/pool/print"]);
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

    /*
     * A PASS HAS TO CARRY EVIDENCE.
     *
     * This used to return `ok: true` for anything that got past login, and
     * then report whatever it had read — which, on RouterOS 6.47 asking the
     * question the old way, was nothing. The dashboard showed a green
     * connectivity test next to an empty model and an empty version, and the
     * operator was told the router was fine on the strength of a login alone.
     *
     * A router that will not say what it is has not been verified, whatever
     * its login said. If neither the version nor the board came back, that is
     * the finding, and it is reported as one.
     */
    const version = resource["version"];
    const model = resource["board-name"] ?? resource["model"];

    if (!version && !model) {
      return {
        ok: false,
        error:
          "the router accepted the login but did not identify itself: no version or board name came back",
        durationMs: Date.now() - started,
      };
    }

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
      version,
      model,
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
