import { NextResponse } from "next/server";
import { clientAddress } from "@/lib/rate-limit";
import { exchangeNativeHandoff } from "@/lib/native-auth";
import { landingFor } from "@/lib/landing";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(req.url).origin) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }

  let body: { code?: unknown; verifier?: unknown; state?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  if (
    typeof body.code !== "string" ||
    typeof body.verifier !== "string" ||
    typeof body.state !== "string"
  ) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const result = await exchangeNativeHandoff({
    code: body.code,
    verifier: body.verifier,
    state: body.state,
    userAgent: req.headers.get("user-agent"),
    ipAddress: clientAddress(req),
  });

  if (!result) {
    return NextResponse.json(
      { error: "handoff_expired_or_invalid" },
      { status: 401 },
    );
  }

  const redirectTo = result.tenantId
    ? await landingFor(result.tenantId)
    : "/organisations";

  return NextResponse.json({
    token: result.token,
    expiresAt: result.expiresAt.toISOString(),
    redirectTo,
  });
}
