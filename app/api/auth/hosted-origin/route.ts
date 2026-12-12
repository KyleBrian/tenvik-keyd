import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Where the hosted sign-in page lives.
 *
 * The desktop window holds the sign-in page itself instead of sending the
 * operator to the system browser. To do that it has to know which origin that
 * is, and it must be told by the platform rather than guessed from the link,
 * so the window allows exactly one extra origin and nothing else.
 *
 * It is not a secret: the same host is in every sign-in redirect.
 */
export async function GET() {
  const raw = process.env.AUTH0_DOMAIN?.trim();
  if (!raw) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  let origin: string;
  try {
    origin = new URL(raw.includes("://") ? raw : `https://${raw}`).origin;
  } catch {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  if (!origin.startsWith("https://")) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  return NextResponse.json(
    { origin },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
