/**
 * Throw real Prisma errors at the classifier and see what comes back.
 *
 * Each case is a real connection attempt, so the error is the one the
 * deployment would actually produce — not a hand-written approximation.
 */
import { PrismaClient } from "@prisma/client";
import { classifyDatabaseFailure } from "../src/lib/db/diagnostics.ts";

const CASES = [
  {
    name: "DATABASE_URL is not set at all",
    url: "",
  },
  {
    name: "the password was rotated and the deployment still has the old one",
    url: "postgresql://postgres:wrongpassword@127.0.0.1:5433/isp",
  },
  {
    name: "the host is unreachable",
    url: "postgresql://postgres@127.0.0.1:59999/isp",
  },
  {
    name: "the connection string is a reference instead of a literal URL",
    url: "$DATABASE_URL",
  },
  {
    name: "the database does not exist yet",
    url: "postgresql://postgres:correcthorse@127.0.0.1:5433/no_such_database",
  },
];

for (const testCase of CASES) {
  const prisma = new PrismaClient({
    datasources: { db: { url: testCase.url } },
  });
  let failure;
  let raw = "";

  try {
    await prisma.$queryRaw`SELECT 1`;
    failure = { kind: "REACHED THE DATABASE", message: "", hint: "" };
  } catch (error) {
    raw = error instanceof Error ? error.message : String(error);
    failure = classifyDatabaseFailure(error);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }

  console.log("───────────────────────────────────────────────────────");
  console.log("CASE:", testCase.name);
  console.log("  kind  :", failure.kind);
  console.log("  says  :", failure.message);
  console.log("  fix   :", failure.hint);
  console.log("  code  :", failure.code ?? "(none)");
  console.log("  raw   :", JSON.stringify(raw.slice(0, 300)));
  console.log();
}
