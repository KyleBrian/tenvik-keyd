import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";
import { seeOther } from "@/lib/http";

export const dynamic = "force-dynamic";

const Body = z.object({
  customerId: z.string().uuid(),
  body: z.string().min(1).max(4000),
});

export async function POST(req: Request) {
  const session = await requireStaff("/dashboard/messages");

  const form = await req.formData();
  const parsed = Body.safeParse({
    customerId: form.get("customerId"),
    body: form.get("body"),
  });

  const back = (params: Record<string, string>) => {
    const url = new URL("/dashboard/messages", req.url);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value);
    }
    return seeOther(url);
  };

  if (!parsed.success) {
    return back({ error: "Please write a reply." });
  }

  // Verify the customer belongs to this tenant before replying.
  const customer = await withTenant(session.tenantId, (tx) =>
    tx.customer.findFirst({
      where: { tenantId: session.tenantId, id: parsed.data.customerId },
      select: { id: true },
    }),
  );

  if (!customer) {
    return back({ error: "Customer not found." });
  }

  await withTenant(session.tenantId, (tx) =>
    tx.portalMessage.create({
      data: {
        tenantId: session.tenantId,
        customerId: parsed.data.customerId,
        sender: "operator",
        body: parsed.data.body.trim(),
      },
    }),
  );

  return back({ sent: "1" });
}