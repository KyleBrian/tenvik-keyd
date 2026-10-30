import { describe, it, expect } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  isEncryptedSecret,
  secretContext,
  SecretCryptoError,
} from "./crypto";

/**
 * A 32-byte hex key, which is what the diagnostic endpoint tells an operator
 * to generate. The tests use it so the fast path is the one under test.
 */
const HEX_KEY = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0";
const env = { APP_ENCRYPTION_KEY: HEX_KEY };

describe("secret encryption", () => {
  it("round-trips a secret", () => {
    const stored = encryptSecret("admin-password", { env });
    expect(decryptSecret(stored, { env })).toBe("admin-password");
  });

  it("round-trips a secret containing characters that break naive encodings", () => {
    const awkward = "p@ss:w0rd/with=signs+and spaces\nand a newline";
    const stored = encryptSecret(awkward, { env });
    expect(decryptSecret(stored, { env })).toBe(awkward);
  });

  it("round-trips an empty string", () => {
    const stored = encryptSecret("", { env });
    expect(decryptSecret(stored, { env })).toBe("");
  });

  it("does not store the plaintext", () => {
    const stored = encryptSecret("admin-password", { env });
    expect(stored).not.toContain("admin-password");
    expect(stored).not.toContain(Buffer.from("admin-password").toString("base64"));
  });

  it("produces a different ciphertext every time", () => {
    const first = encryptSecret("same", { env });
    const second = encryptSecret("same", { env });
    expect(first).not.toBe(second);
    expect(decryptSecret(first, { env })).toBe("same");
    expect(decryptSecret(second, { env })).toBe("same");
  });

  it("recognises its own format", () => {
    expect(isEncryptedSecret(encryptSecret("x", { env }))).toBe(true);
    expect(isEncryptedSecret("admin-password")).toBe(false);
    expect(isEncryptedSecret("enc:v9:whatever")).toBe(false);
    expect(isEncryptedSecret(null)).toBe(false);
  });

  it("refuses to decrypt a value it did not produce", () => {
    expect(() => decryptSecret("admin-password", { env })).toThrow(
      SecretCryptoError,
    );
  });

  it("refuses a value that was moved to another row", () => {
    // The ciphertext is bound to the tenant and the column. Moving it to
    // another tenant's row has to fail, not return the wrong secret.
    const stored = encryptSecret("admin-password", {
      env,
      context: secretContext("tenant-1", "router_password"),
    });

    expect(() =>
      decryptSecret(stored, {
        env,
        context: secretContext("tenant-2", "router_password"),
      }),
    ).toThrow(SecretCryptoError);

    expect(() =>
      decryptSecret(stored, {
        env,
        context: secretContext("tenant-1", "radius_secret"),
      }),
    ).toThrow(SecretCryptoError);
  });

  it("refuses a value that was tampered with", () => {
    const stored = encryptSecret("admin-password", { env });
    const parts = stored.split(":");
    // Flip a character in the ciphertext.
    const ciphertext = parts[5]!;
    const flipped =
      (ciphertext[0] === "A" ? "B" : "A") + ciphertext.slice(1);
    parts[5] = flipped;

    expect(() => decryptSecret(parts.join(":"), { env })).toThrow(
      SecretCryptoError,
    );
  });

  it("refuses a different key", () => {
    const stored = encryptSecret("admin-password", { env });
    const other = {
      APP_ENCRYPTION_KEY:
        "1f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
    };
    expect(() => decryptSecret(stored, { env: other })).toThrow(
      SecretCryptoError,
    );
  });

  it("says so when the key is not set", () => {
    expect(() => encryptSecret("x", { env: {} })).toThrow(
      /APP_ENCRYPTION_KEY is not set/,
    );
  });

  it("stretches a passphrase key with scrypt, and the same passphrase still decrypts", () => {
    const passphraseEnv = { APP_ENCRYPTION_KEY: "a memorable passphrase" };
    const stored = encryptSecret("admin-password", { env: passphraseEnv });
    expect(decryptSecret(stored, { env: passphraseEnv })).toBe("admin-password");
    // The salt is per-value, so two ciphertexts of the same plaintext differ.
    expect(encryptSecret("admin-password", { env: passphraseEnv })).not.toBe(
      stored,
    );
  });
});
