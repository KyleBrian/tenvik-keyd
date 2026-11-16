/**
 * The parts of API key handling that do not need a database.
 *
 * WHY THESE MATTER MORE THAN THEY LOOK
 *
 * `parseApiKey` runs before any query, on a public endpoint, for every
 * request — including the ones from strangers. A parser that accepts junk
 * means a stranger can make the deployment open a database connection by
 * sending `Authorization: Bearer x`, which is a free way to measure it. A
 * parser that is too strict rejects a valid key, and the operator is told
 * their integration is unauthorised with no way to find out why.
 *
 * The second is not hypothetical. The first version of this module generated
 * the secret with base64url, which can contain `_` — the same character used
 * to separate the parts of the token. A secret with an underscore in it split
 * into four pieces, was rejected as malformed, and every key the platform had
 * just issued came back "not recognised" while sitting correctly in the
 * database. These tests pin the shape so that cannot happen again silently.
 */
import { describe, it, expect } from "vitest";
import { parseApiKey, hashApiKey, bearerToken } from "./api-keys";

/** A secret in the shape the platform actually issues: lowercase hex. */
const SECRET = "abcdef0123456789".repeat(4);

describe("parsing an API key", () => {
  it("accepts the shape the platform issues", () => {
    const parsed = parseApiKey(`tvk_8f2a1c9e_${SECRET}`);
    expect(parsed).toEqual({ prefix: "8f2a1c9e", secret: SECRET });
  });

  it("refuses anything that is not one", () => {
    expect(parseApiKey(null)).toBeNull();
    expect(parseApiKey("")).toBeNull();
    expect(parseApiKey("nonsense")).toBeNull();

    // The wrong scheme.
    expect(parseApiKey(`bearer_8f2a1c9e_${SECRET}`)).toBeNull();

    // The wrong number of parts.
    expect(parseApiKey(`tvk_8f2a1c9e_${SECRET}_extra`)).toBeNull();
    expect(parseApiKey(`tvk_${SECRET}`)).toBeNull();

    // A prefix of the wrong length, or with characters that are not hex.
    expect(parseApiKey(`tvk_8f2a_${SECRET}`)).toBeNull();
    expect(parseApiKey(`tvk_8f2a1c9Z_${SECRET}`)).toBeNull();

    // A secret too short to be one of ours.
    expect(parseApiKey("tvk_8f2a1c9e_short")).toBeNull();
  });

  /*
   * The regression that cost the most to find.
   *
   * A base64url secret can contain `_` and `-`. If the secret may contain the
   * separator, the token format is ambiguous and a valid key parses as
   * malformed. This asserts the two things that keep it unambiguous: the
   * secret is hex only, and a token whose secret is not hex is rejected
   * outright rather than half-parsed.
   */
  it("refuses a secret that is not hex, including base64url", () => {
    // A realistic base64url secret: it contains `-` and `_`.
    const base64url = "aB3-xY_9qLmN0pQrStUvWxYz0123456789ABCDEFG";
    expect(parseApiKey(`tvk_8f2a1c9e_${base64url}`)).toBeNull();
    // And the specific shape that broke it: an underscore inside the secret.
    expect(parseApiKey("tvk_8f2a1c9e_aaaa_bbbb")).toBeNull();
  });

  it("tolerates surrounding whitespace, because headers arrive with it", () => {
    expect(parseApiKey(`  tvk_8f2a1c9e_${SECRET} \n`)).not.toBeNull();
  });
});

describe("reading the Authorization header", () => {
  const withHeader = (value: string | null) =>
    bearerToken(
      new Request("http://tenvik.test/api/v1/me", {
        headers: value === null ? {} : { authorization: value },
      }),
    );

  it("accepts the Bearer scheme in any case", () => {
    expect(withHeader("Bearer abc123")).toBe("abc123");
    expect(withHeader("bearer abc123")).toBe("abc123");
    expect(withHeader("BEARER   abc123  ")).toBe("abc123");
  });

  it("returns null when there is nothing to read", () => {
    expect(withHeader(null)).toBeNull();
    expect(withHeader("Basic abc123")).toBeNull();
    expect(withHeader("Bearer")).toBeNull();
    expect(withHeader("abc123")).toBeNull();
  });
});

describe("hashing", () => {
  it("is stable and is not the key", () => {
    const token = `tvk_8f2a1c9e_${SECRET}`;
    const hash = hashApiKey(token);

    expect(hash).toBe(hashApiKey(token));
    expect(hash).toHaveLength(64);
    expect(hash).not.toContain("tvk");
    // A stored value must not contain the secret it stands for.
    expect(hash).not.toContain(SECRET);
  });

  it("changes when one character changes", () => {
    const a = hashApiKey(`tvk_8f2a1c9e_${SECRET}`);
    const b = hashApiKey(`tvk_8f2a1c9e_${SECRET.slice(0, -1)}0`);
    expect(a).not.toBe(b);
  });
});
