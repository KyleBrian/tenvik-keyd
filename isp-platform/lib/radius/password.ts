/**
 * Generating a subscriber's PPPoE password.
 *
 * WHY THE PLATFORM GENERATES ONE
 *
 * A subscriber needs a password to dial in with. Nothing else in the system
 * can produce one: the account number is the USERNAME, and a password that
 * is derived from the username is a password that anybody who has seen the
 * username can guess.
 *
 * So the platform generates one, at random, from a CSPRNG.
 *
 * THE ALPHABET
 *
 * Characters that look alike are left out: 0 and O, 1 and l and I. A
 * subscriber reading a password off a printed bill and typing it into a
 * router will mistype a 0 for an O about as often as not, and the support
 * call that follows is about a password that was never wrong.
 *
 * The result is 20 characters from a 30-character alphabet, which is about
 * 98 bits of entropy. That is far more than a human picks and far more
 * than a rate-limited PPPoE dial-in can be brute-forced.
 */

import { randomInt } from "node:crypto";

/**
 * The alphabet: lowercase, uppercase and digits, minus the confusable
 * ones.
 */
const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** The default length. */
export const DEFAULT_PASSWORD_LENGTH = 20;

/**
 * A random password.
 */
export function generateRadiusPassword(
  length: number = DEFAULT_PASSWORD_LENGTH,
): string {
  const size = Math.max(12, Math.min(length, 64));
  let out = "";
  for (let i = 0; i < size; i += 1) {
    out += ALPHABET[randomInt(0, ALPHABET.length)];
  }
  return out;
}

/**
 * Is this password strong enough to accept?
 *
 * The operator may type one instead of taking the generated one. This is a
 * floor, not a policy: a four-character password is refused because it is
 * trivially guessed, and anything else is allowed, because the platform
 * does not get to decide what an ISP's subscribers type.
 */
export function isAcceptableRadiusPassword(password: string): boolean {
  if (password.length < 8) return false;
  if (password.length > 128) return false;
  // A password that is one character repeated is not a password.
  return new Set(password.split("")).size > 1;
}
