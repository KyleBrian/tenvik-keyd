import { NextResponse } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { z } from "zod";
import { getPrisma } from "@/lib/db";
import { normalisePhone } from "@/lib/phone";
import { sendMail } from "@/lib/mailer";
import { bootstrapTenant } from "@/lib/tenant/bootstrap";
import { slugifyOrganisation } from "@/lib/auth/register";

const Body = z.object({
  organisation: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(9).max(40),
});

class IdentityConflict extends Error {}

export async function POST(req: Request) {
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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter your organisation name and a phone number." },
      { status: 400 },
    );
  }

  const primaryEmail = user.primaryEmailAddress;
  const email = primaryEmail?.emailAddress.trim().toLowerCase();
  if (!primaryEmail || !email) {
    return NextResponse.json(
      { error: "Add a primary email address to your Clerk account before continuing." },
      { status: 400 },
    );
  }
  if (primaryEmail.verification?.status !== "verified") {
    return NextResponse.json(
      { error: "Verify your primary email address in Clerk before setting up your organisation." },
      { status: 400 },
    );
  }

  const prisma = getPrisma();
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ") || email;
  const phone = normalisePhone(parsed.data.phone);
  const base = slugifyOrganisation(parsed.data.organisation);
  let slug: string | null = null;

  for (let attempt = 1; attempt <= 50; attempt++) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`;
    const existing = await prisma.tenant.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!existing) {
      slug = candidate;
      break;
    }
  }
  if (!slug) {
    return NextResponse.json(
      { error: "We could not reserve an organisation name. Please try again." },
      { status: 409 },
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const legacyStaff = await tx.staffUser.findUnique({
        where: { clerkUserId: userId! },
        select: { id: true, tenantId: true, email: true, fullName: true, role: true, status: true, identityId: true },
      });
      const identityByClerk = await tx.identity.findFirst({
        where: { clerkUserId: userId! },
        select: { id: true, email: true, fullName: true, phone: true, clerkUserId: true },
      });
      const identityByEmail = await tx.identity.findUnique({
        where: { email },
        select: { id: true, email: true, fullName: true, phone: true, clerkUserId: true },
      });

      let identity = identityByClerk ?? identityByEmail;
      if (legacyStaff?.identityId) {
        const staffIdentity = await tx.identity.findUnique({
          where: { id: legacyStaff.identityId },
          select: { id: true, email: true, fullName: true, phone: true, clerkUserId: true },
        });
        if (staffIdentity) {
          if (identityByClerk && identityByClerk.id !== staffIdentity.id) {
            throw new IdentityConflict("This Clerk account is linked to a different operator identity.");
          }
          identity = staffIdentity;
        }
      }
      if (identity?.clerkUserId && identity.clerkUserId !== userId) {
        throw new IdentityConflict("This email is linked to another Clerk account.");
      }

      if (!identity) {
        identity = await tx.identity.create({
          data: { email, fullName, phone, clerkUserId: userId! },
          select: { id: true, email: true, fullName: true, phone: true, clerkUserId: true },
        });
      } else if (!identity.clerkUserId || !identity.phone) {
        identity = await tx.identity.update({
          where: { id: identity.id },
          data: {
            clerkUserId: userId!,
            ...(identity.phone ? {} : { phone }),
          },
          select: { id: true, email: true, fullName: true, phone: true, clerkUserId: true },
        });
      }

      if (legacyStaff) {
        if (legacyStaff.status !== "active") {
          throw new IdentityConflict("This operator account is disabled.");
        }
        await tx.$queryRaw`SELECT set_config('app.tenant_id', ${legacyStaff.tenantId}, true)`;
        const staff = await tx.staffUser.update({
          where: { id: legacyStaff.id },
          data: { identityId: identity.id, clerkUserId: null },
          select: { id: true, tenantId: true },
        });
        await tx.tenantMembership.upsert({
          where: { identityId_tenantId: { identityId: identity.id, tenantId: staff.tenantId } },
          update: { role: legacyStaff.role, status: "active", lastUsedAt: new Date() },
          create: {
            identityId: identity.id,
            tenantId: staff.tenantId,
            role: legacyStaff.role,
            status: "active",
            lastUsedAt: new Date(),
          },
        });
        return { staffUserId: staff.id, tenantId: staff.tenantId, shouldSendWelcome: true };
      }

      const existingStaff = await tx.staffUser.findFirst({
        where: { identityId: identity.id, status: "active" },
        select: { id: true, tenantId: true },
      });
      if (existingStaff) {
        return { staffUserId: existingStaff.id, tenantId: existingStaff.tenantId, shouldSendWelcome: false };
      }

      const tenant = await tx.tenant.create({
        data: { name: parsed.data.organisation, slug, mpesaEnvironment: "sandbox" },
        select: { id: true },
      });
      await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenant.id}, true)`;

      const staff = await tx.staffUser.create({
        data: {
          tenantId: tenant.id,
          identityId: identity.id,
          email,
          passwordHash: null,
          fullName,
          role: "admin",
          status: "active",
          phone,
        },
        select: { id: true },
      });
      await tx.tenantMembership.create({
        data: {
          identityId: identity.id,
          tenantId: tenant.id,
          role: "admin",
          status: "active",
          lastUsedAt: new Date(),
        },
      });
      await bootstrapTenant(tx as never, tenant.id, { mode: "create" });
      return { staffUserId: staff.id, tenantId: tenant.id, shouldSendWelcome: true };
    });

    if (!result.shouldSendWelcome) {
      return NextResponse.json({ ok: true, redirect: "/dashboard" });
    }

    let emailSent = false;
    try {
      const delivery = await sendMail({
        to: email,
        subject: `${parsed.data.organisation} is ready on Tenvik`,
        text: `Hello ${fullName},\n\nYour organisation ${parsed.data.organisation} is ready. Sign in to the Tenvik operator console to continue.\n\n— Tenvik support`,
      });
      emailSent = delivery.status === "sent";
    } catch (error) {
      console.error("[operator/onboarding] account email could not be delivered", error);
    }

    return NextResponse.json({
      ok: true,
      staffUserId: result.staffUserId,
      emailSent,
      redirect: emailSent ? "/dashboard?welcome=1" : null,
    });
  } catch (error) {
    if (error instanceof IdentityConflict) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("[operator/onboarding] account setup failed", error);
    return NextResponse.json(
      { error: "We could not finish setting up your organisation. Please try again." },
      { status: 500 },
    );
  }
}
