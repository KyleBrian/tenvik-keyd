/**
 * Portal messaging between a subscriber and their operator.
 *
 * A subscriber can send a message and read the thread. Operators
 * reply from the console. The thread is per customer.
 */

import { z } from "zod";
import { withTenant } from "@/lib/db";
import { portalApiSession } from "@/lib/portal/session";
import { limit, BUDGETS } from "@/lib/rate-limit";
import { seeOther } from "@/lib/http";

export const dynamic = "force-dynamic";

const Body = z.object({
  body: z.string().min(1).max(4000),
});

export async function GET(_req: Request) {
  const session = await portalApiSession();
  if (!session) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }

  const messages = await withTenant(session.tenantId, (tx) =>
    tx.portalMessage.findMany({
      where: {
        tenantId: session.tenantId,
        customerId: session.customerId,
      },
      select: {
        id: true,
        sender: true,
        body: true,
        createdAt: true,
        readAt: true,
      },
      orderBy: { createdAt: "asc" },
      take: 200,
    }),
  );

  // Mark operator messages as read.
  await withTenant(session.tenantId, (tx) =>
    tx.portalMessage.updateMany({
      where: {
        tenantId: session.tenantId,
        customerId: session.customerId,
        sender: "operator",
        readAt: null,
      },
      data: { readAt: new Date() },
    }),
  );

  return new Response(JSON.stringify({ messages }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

export async function POST(req: Request) {
  const session = await portalApiSession();
  if (!session) {
    return seeOther(new URL("/portal/login", req.url));
  }

  const limited = await limit(req, BUDGETS.general, {
    account: session.customerId,
  });
  if (limited) return limited;

  const form = await req.formData();
  const parsed = Body.safeParse({ body: form.get("body") });

  const back = (params: Record<string, string>) => {
    const url = new URL("/portal/messages", req.url);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    return seeOther(url);
  };

  if (!parsed.success) {
    return back({ error: "Please write a message." });
  }

  await withTenant(session.tenantId, (tx) =>
    tx.portalMessage.create({
      data: {
        tenantId: session.tenantId,
        customerId: session.customerId,
        sender: "customer",
        body: parsed.data.body.trim(),
      },
    }),
  );

  return back({ sent: "1" });
}