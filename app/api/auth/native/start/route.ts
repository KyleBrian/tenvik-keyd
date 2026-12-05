import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  validNativeState,
  validPkceChallenge,
} from "@/lib/native-auth";

export const dynamic = "force-dynamic";

const INTENT_COOKIE = "tenvik_native_login";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const platform = url.searchParams.get("platform");
  const challenge = url.searchParams.get("challenge") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const screenHint = url.searchParams.get("screen_hint");

  if (
    (platform !== "desktop" && platform !== "android") ||
    !validPkceChallenge(challenge) ||
    !validNativeState(state) ||
    (screenHint !== null && screenHint !== "signup")
  ) {
    return NextResponse.json({ error: "invalid_native_login_request" }, { status: 400 });
  }

  // Bind the native intent to this exact Auth0 callback destination. A stale
  // cookie cannot turn a later ordinary browser sign-in into an app handoff.
  const nonce = randomBytes(32).toString("base64url");
  const intent = Buffer.from(
    JSON.stringify({ platform, challenge, state, nonce }),
  ).toString("base64url");

  const bridgeReturnTo = new URL("/api/auth/bridge", url);
  bridgeReturnTo.searchParams.set("native_intent", nonce);
  const loginUrl = new URL("/auth/login", url);
  loginUrl.searchParams.set("returnTo", `${bridgeReturnTo.pathname}${bridgeReturnTo.search}`);
  if (screenHint === "signup") loginUrl.searchParams.set("screen_hint", "signup");

  const response = NextResponse.redirect(loginUrl, 303);
  response.cookies.set(INTENT_COOKIE, intent, {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/api/auth/bridge",
    maxAge: 10 * 60,
  });

  return response;
}
