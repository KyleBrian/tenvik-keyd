import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { z } from "zod";
import { getPrisma } from "@/lib/db";
import { bootstrapTenant } from "@/lib/tenant/bootstrap";
import { slugifyOrganisation } from "@/lib/auth/register";

const Body = z.object({ organisation: z.string().trim().min(2).max(120), phone: z.string().trim().max(40).optional() });

export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Enter your organisation name." }, { status: 400 });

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
