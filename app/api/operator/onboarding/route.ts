import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { z } from "zod";
import { getPrisma } from "@/lib/db";
import { bootstrapTenant } from "@/lib/tenant/bootstrap";
import { slugifyOrganisation } from "@/lib/auth/register";

const Body = z.object({
  organisation: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(9).max(40),
});

export async function POST(req: Request) {
  // Clerk's auth() THROWS when clerkMiddleware() is not installed in the
  // middleware, and it throws whether or not Clerk is configured. This
  // platform's middleware deliberately does not install it — the operator
  // console has its own sign-in — so the call is guarded, and a Clerk
  // failure is answered with a 401 rather than a 500.
  //
  // Without Clerk this route cannot work at all: it creates the tenant
  // from the Clerk user's email. That is the point of it.
  let userId: string | null = null;
  let user: Awaited<ReturnType<typeof currentUser>> = null;
  try {
    ({ userId } = await auth());
    user = await currentUser();
  } catch {
    return NextResponse.json(
      { error: "Account sign-in is not available on this deployment." },
      { status: 401 },
    );
  }
  if (!userId || !user) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter your organisation name and a phone number." },
      { status: 400 },
    );
  }

  const prisma = getPrisma();
  const existing = await prisma.staffUser.findUnique({ where: { clerkUserId: userId } });
  if (existing) return NextResponse.json({ ok: true, redirect: "/dashboard" });

  const email = user.emailAddresses[0]?.emailAddress?.toLowerCase();
  if (!email) return NextResponse.json({ error: "Your Clerk account needs an email address." }, { status: 400 });
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ") || email;
  const base = slugifyOrganisation(parsed.data.organisation);
  let slug = base;
  for (let attempt = 2; await prisma.tenant.findUnique({ where: { slug }, select: { id: true } }); attempt++) slug = `${base}-${attempt}`;

  const created = await prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({ data: { name: parsed.data.organisation, slug, mpesaEnvironment: "sandbox" }, select: { id: true } });
    const staff = await tx.staffUser.create({ data: { tenantId: tenant.id, clerkUserId: userId, email, passwordHash: null, fullName, role: "admin", status: "active", phone: parsed.data.phone || null }, select: { id: true } });
    await bootstrapTenant(tx as never, tenant.id, { mode: "create" });
    return staff;
  });
  return NextResponse.json({ ok: true, staffUserId: created.id, redirect: "/dashboard?welcome=1" });
}
