import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { auth0 } from "@/lib/auth0";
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
  const prompt = url.searchParams.get("prompt");

  if (
    (platform !== "desktop" && platform !== "android") ||
    !validPkceChallenge(challenge) ||
    !validNativeState(state) ||
    (screenHint !== null && screenHint !== "signup") ||
    (prompt !== null && prompt !== "login") ||
    (screenHint === "signup" && prompt === "login")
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
  const authorizationParameters: Record<string, string | number> = {};
  if (screenHint === "signup") authorizationParameters.screen_hint = "signup";
  if (prompt === "login") {
    authorizationParameters.prompt = "login";
    authorizationParameters.max_age = 0;
  }

  const response = await auth0.startInteractiveLogin(
    {
      returnTo: `${bridgeReturnTo.pathname}${bridgeReturnTo.search}`,
      authorizationParameters,
    },
    req,
  );
  response.cookies.set(INTENT_COOKIE, intent, {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/api/auth/bridge",
    maxAge: 10 * 60,
  });

  return response;
}
