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

  if (
    (platform !== "desktop" && platform !== "android") ||
    !validPkceChallenge(challenge) ||
    !validNativeState(state)
  ) {
    return NextResponse.json({ error: "invalid_native_login_request" }, { status: 400 });
  }

  // The callback is fixed to our registered application scheme. No caller-
  // supplied redirect URL is accepted, preventing open-redirect handoffs.
  const intent = Buffer.from(
    JSON.stringify({ platform, challenge, state }),
  ).toString("base64url");

  const loginUrl = new URL("/auth/login", url);
  loginUrl.searchParams.set("returnTo", "/api/auth/bridge");

  const response = NextResponse.redirect(loginUrl, 303);
  response.cookies.set(INTENT_COOKIE, intent, {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/api/auth",
    maxAge: 10 * 60,
  });

  return response;
}
