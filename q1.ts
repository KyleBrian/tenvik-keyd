import { withTenant } from "./lib/db";
async function main() {
  const tenants = await (await import("./lib/db")).getPrisma().tenant.findMany({ select: { id: true, slug: true, name: true } });
  console.log("TENANTS", JSON.stringify(tenants));
  const tenantId = tenants.find((t) => t.slug === "demo-isp")!.id;
  const sites = await withTenant(tenantId, (tx) => tx.site.findMany({ include: { routers: true } }));
  console.log("SITES", JSON.stringify(sites, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
