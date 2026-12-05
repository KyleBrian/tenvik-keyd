import { cookies } from "next/headers";
import {
  revokeSession,
  SESSION_COOKIE_NAME,
  ORGANISATION_COOKIE_NAME,
  getSession,
} from "@/lib/auth";
import { seeOther } from "@/lib/http";

export async function POST(req: Request) {
  // Sign out of Tenvik locally. Provider-wide logout is a separate action:
  // this route must never send an installed client out to the system browser.
  const session = await getSession();
  if (session) {
    await revokeSession(session.sessionId);
  }

  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);
  // The last organisation is a convenience, not an identity credential.
  // Never carry the previous account’s tenant preference into the next login.
  store.delete(ORGANISATION_COOKIE_NAME);

  const response = seeOther(new URL("/login?signed_out=1", req.url));
  response.headers.set("cache-control", "no-store");
  return response;
}
