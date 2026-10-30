/**
 * Where does Prisma resolve a relative sslrootcert?
 *
 * The connection string in the example environment file points the CA
 * certificate at `certs/aiven-ca.crt` — a path relative to the repository
 * root. Prisma resolves relative file paths against the directory of the
 * schema, and the schema lives in prisma/. So the path it actually opens is
 * prisma/certs/aiven-ca.crt, and the certificate that is committed is at
 * certs/aiven-ca.crt.
 *
 * TLS is negotiated before the password is checked, so this can be tested
 * without a working password: a certificate error and an authentication
 * error are two different failures, and which one comes first says exactly
 * where the problem is.
 */
import { PrismaClient } from "@prisma/client";

const HOST = "pg-3d31bc6a-kylaxia-905.k.aivencloud.com:26086";

const CASES = [
  {
    name: "relative CA path, as written in .env.example",
    url: `postgresql://avnadmin:whatever@${HOST}/defaultdb?sslmode=verify-full&sslrootcert=certs/aiven-ca.crt`,
  },
  {
    name: "absolute CA path",
    url: `postgresql://avnadmin:whatever@${HOST}/defaultdb?sslmode=verify-full&sslrootcert=/workspace/work/certs/aiven-ca.crt`,
  },
  {
    name: "no CA file at all (sslmode=require)",
    url: `postgresql://avnadmin:whatever@${HOST}/defaultdb?sslmode=require`,
  },
];

for (const testCase of CASES) {
  const prisma = new PrismaClient({
    datasources: { db: { url: testCase.url } },
  });
  let raw = "";
  try {
    await prisma.$queryRaw`SELECT 1`;
    raw = "the query SUCCEEDED";
  } catch (error) {
    raw = error instanceof Error ? error.message : String(error);
  } finally {
    await prisma.$disconnect().catch(() => {});
  }

  const line = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .find((l) => !l.startsWith("Invalid") && !l.startsWith("Please") && !l.startsWith("-->") && !/^\d+ \|/.test(l) && !l.startsWith("|"));

  console.log("───────────────────────────────────────────────────────");
  console.log("CASE:", testCase.name);
  console.log("  ->", (line ?? raw.split("\n")[0]).slice(0, 220));
}
