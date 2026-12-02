import { cookies } from "next/headers";
import { revokeSession, SESSION_COOKIE_NAME, getSession } from "@/lib/auth";
import { seeOther } from "@/lib/http";

export async function POST(req: Request) {
  const session = await getSession();
  if (session) {
    await revokeSession(session.sessionId);
  }

  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);

  return seeOther(new URL("/auth/logout", req.url));
}
