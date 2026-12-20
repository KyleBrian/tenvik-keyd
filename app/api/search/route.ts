import { NextRequest, NextResponse } from "next/server";
import { apiStaff } from "@/lib/auth";
import { withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";

type Result = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  href: string;
};

export async function GET(request: NextRequest) {
  const session = await apiStaff();
  if (!session) return NextResponse.json({ error: "unauthorised" }, { status: 401 });

  const query = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 80);
  if (query.length < 2) return NextResponse.json({ results: [] });

  const contains = { contains: query, mode: "insensitive" as const };

  try {
    const results = await withTenant(session.tenantId, async (tx) => {
      const [
        customers,
        subscribers,
        plans,
        sites,
        staff,
        invoices,
        payments,
        tickets,
        jobs,
        routers,
        equipment,
        vouchers,
      ] = await Promise.all([
        tx.customer.findMany({
          where: {
            tenantId: session.tenantId,
            OR: [
              { fullName: contains },
              { firstName: contains },
              { lastName: contains },
              { accountNumber: contains },
              { phone: contains },
              { email: contains },
              { location: contains },
            ],
          },
          take: 5,
          orderBy: { fullName: "asc" },
          select: { id: true, fullName: true, accountNumber: true, phone: true },
        }),
        tx.subscription.findMany({
          where: {
            tenantId: session.tenantId,
            OR: [
              { radiusUsername: contains },
              { macAddress: contains },
              { customer: { is: { fullName: contains } } },
              { customer: { is: { accountNumber: contains } } },
              { customer: { is: { phone: contains } } },
            ],
          },
          take: 6,
          orderBy: { updatedAt: "desc" },
          select: {
            id: true,
            radiusUsername: true,
            accessType: true,
            status: true,
            macAddress: true,
            customer: { select: { fullName: true, accountNumber: true } },
            plan: { select: { name: true } },
          },
        }),
        tx.plan.findMany({
          where: { tenantId: session.tenantId, OR: [{ name: contains }, { slug: contains }, { description: contains }] },
          take: 4,
          orderBy: { name: "asc" },
          select: { id: true, name: true, slug: true },
        }),
        tx.site.findMany({
          where: { tenantId: session.tenantId, OR: [{ name: contains }, { code: contains }, { address: contains }, { region: contains }] },
          take: 4,
          orderBy: { name: "asc" },
          select: { id: true, name: true, code: true, region: true },
        }),
        tx.staffUser.findMany({
          where: { tenantId: session.tenantId, OR: [{ fullName: contains }, { email: contains }, { phone: contains }] },
          take: 4,
          orderBy: { fullName: "asc" },
          select: { id: true, fullName: true, email: true, role: true },
        }),
        tx.invoice.findMany({
          where: { tenantId: session.tenantId, number: contains },
          take: 4,
          orderBy: { issuedAt: "desc" },
          select: { id: true, number: true, status: true, customer: { select: { fullName: true } } },
        }),
        tx.paymentIntent.findMany({
          where: {
            tenantId: session.tenantId,
            OR: [
              { mpesaReceiptNumber: contains },
              { checkoutRequestId: contains },
              { merchantRequestId: contains },
              { phone: contains },
            ],
          },
          take: 4,
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            mpesaReceiptNumber: true,
            checkoutRequestId: true,
            status: true,
            customer: { select: { fullName: true } },
          },
        }),
        tx.ticket.findMany({
          where: { tenantId: session.tenantId, OR: [{ reference: contains }, { subject: contains }, { description: contains }] },
          take: 4,
          orderBy: { updatedAt: "desc" },
          select: { id: true, reference: true, subject: true, status: true },
        }),
        tx.technicianJob.findMany({
          where: { tenantId: session.tenantId, OR: [{ reference: contains }, { kind: contains }, { notes: contains }] },
          take: 4,
          orderBy: { createdAt: "desc" },
          select: { id: true, reference: true, kind: true, status: true, customer: { select: { fullName: true } } },
        }),
        tx.nasDevice.findMany({
          where: {
            tenantId: session.tenantId,
            OR: [
              { name: contains },
              { nasName: contains },
              { shortName: contains },
              { ipAddress: contains },
              { macAddress: contains },
              { serialNumber: contains },
              { model: contains },
              { routerIdentity: contains },
            ],
          },
          take: 4,
          orderBy: { name: "asc" },
          select: { id: true, name: true, ipAddress: true, healthStatus: true },
        }),
        tx.equipment.findMany({
          where: { tenantId: session.tenantId, OR: [{ name: contains }, { serialNumber: contains }, { vendor: contains }, { model: contains }, { ipAddress: contains }] },
          take: 4,
          orderBy: { name: "asc" },
          select: { id: true, name: true, category: true, status: true },
        }),
        tx.voucher.findMany({
          where: { tenantId: session.tenantId, OR: [{ code: contains }, { radiusUsername: contains }] },
          take: 4,
          orderBy: { createdAt: "desc" },
          select: { id: true, code: true, radiusUsername: true, status: true, accessType: true },
        }),
      ]);

      const mapped: Result[] = [
        ...subscribers.map((row) => ({
          id: row.id,
          kind: row.accessType === "hotspot" ? "Hotspot user" : "PPPoE user",
          title: row.customer.fullName,
          detail: [row.customer.accountNumber, row.radiusUsername, row.plan.name, row.status, row.macAddress].filter(Boolean).join(" · "),
          href: "/dashboard/subscribers/" + row.id,
        })),
        ...customers.map((row) => ({
          id: row.id,
          kind: "Customer",
          title: row.fullName,
          detail: [row.accountNumber, row.phone].filter(Boolean).join(" · "),
          href: "/dashboard/customers?customer=" + row.id,
        })),
        ...plans.map((row) => ({ id: row.id, kind: "Plan", title: row.name, detail: row.slug, href: "/dashboard/plans" })),
        ...sites.map((row) => ({ id: row.id, kind: "Site", title: row.name, detail: [row.code, row.region].filter(Boolean).join(" · "), href: "/dashboard/sites" })),
        ...staff.map((row) => ({ id: row.id, kind: "Team", title: row.fullName, detail: [row.email, row.role].filter(Boolean).join(" · "), href: "/workspaces" })),
        ...invoices.map((row) => ({ id: row.id, kind: "Invoice", title: row.number, detail: [row.customer.fullName, row.status].join(" · "), href: "/dashboard/billing" })),
        ...payments.map((row) => ({
          id: row.id,
          kind: "Payment",
          title: row.mpesaReceiptNumber ?? row.checkoutRequestId ?? "Payment",
          detail: [row.customer.fullName, row.status].join(" · "),
          href: "/dashboard/billing",
        })),
        ...tickets.map((row) => ({ id: row.id, kind: "Ticket", title: row.reference + " · " + row.subject, detail: row.status, href: "/dashboard/tickets" })),
        ...jobs.map((row) => ({ id: row.id, kind: "Work order", title: row.reference + " · " + row.kind, detail: [row.customer?.fullName, row.status].filter(Boolean).join(" · "), href: "/dashboard/work-orders" })),
        ...routers.map((row) => ({ id: row.id, kind: "Router", title: row.name, detail: [row.ipAddress, row.healthStatus].filter(Boolean).join(" · "), href: "/dashboard/network" })),
        ...equipment.map((row) => ({ id: row.id, kind: "Equipment", title: row.name, detail: [row.category, row.status].join(" · "), href: "/dashboard/equipment" })),
        ...vouchers.map((row) => ({ id: row.id, kind: "Voucher", title: row.code, detail: [row.radiusUsername, row.accessType, row.status].join(" · "), href: "/dashboard/vouchers" })),
      ];
      return mapped.slice(0, 30);
    });

    return NextResponse.json({ results });
  } catch {
    return NextResponse.json(
      { error: "search_unavailable", message: "Workspace search is temporarily unavailable." },
      { status: 500 },
    );
  }
}
