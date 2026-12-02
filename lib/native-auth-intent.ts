import { validNativeState, validPkceChallenge } from "./native-auth";

export type NativeIntent = {
  platform: "desktop" | "android";
  challenge: string;
  state: string;
  nonce: string;
};

export function parseNativeIntentCookie(
  raw: string | undefined,
  callbackNonce: string | null,
): NativeIntent | null {
  if (!raw || !callbackNonce || !/^[A-Za-z0-9_-]{43}$/.test(callbackNonce)) {
    return null;
  }

  try {
    const value = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8"),
    ) as Partial<NativeIntent>;

    if (
      (value.platform !== "desktop" && value.platform !== "android") ||
      typeof value.challenge !== "string" ||
      !validPkceChallenge(value.challenge) ||
      typeof value.state !== "string" ||
      !validNativeState(value.state) ||
      typeof value.nonce !== "string" ||
      value.nonce !== callbackNonce
    ) {
      return null;
    }

    return value as NativeIntent;
  } catch {
    return null;
  }
}
