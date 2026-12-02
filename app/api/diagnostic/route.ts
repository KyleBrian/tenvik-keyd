import { NextResponse } from "next/server";
import { getPrisma, probeDatabase } from "@/lib/db";
import {
  classifyDatabaseFailure,
  describeConnection,
} from "@/lib/db/diagnostics";
import { hasDiagnosticAccess } from "@/lib/diagnostics";

export const dynamic = "force-dynamic";

/**
 * Deployment diagnostics.
 *
 * The problem this exists to solve: a deployed server whose database is not
 * reachable answers every request that needs the database with a 500 and an
 * empty body. The operator sees "Internal Server Error" in the browser and
 * has no idea whether the connection string is missing, whether the password
 * was rotated, or whether the host is simply blocked. All three look
 * identical from the outside, and the fix is in the deployment environment
 * rather than in the code.
 *
 * So this endpoint reports the whole picture, once, in one response:
 *
 *   - which environment variables the code reads are set, and which are not
 *   - the shape of the connection string, with the password removed
 *   - the exact error the database client threw
 *   - whether the schema in the database matches the code
 *
 * It is protected by DIAGNOSTIC_TOKEN, because the connection shape names a
 * host and a user. Without the right token it returns 404, not 403 — an
 * endpoint that answers "forbidden" is an endpoint that is known to exist.
 *
 * Usage:
 *   curl -s https://<host>/api/diagnostic -H "x-diagnostic-token: $DIAGNOSTIC_TOKEN"
 *
 * In a non-production build the token is not required, so a developer can run
 * it locally without setting anything up.
 */

/**
 * Environment variables the application reads. Names only — never values.
 *
 * This list is deliberately SHORT. A long list of secret names is a target
 * list, and this endpoint, however well it is protected, is still a place
 * where one could be published by accident. It reports on the variables that
 * decide whether the platform can do its job — the database, the
 * application key, the public URL, outbound mail — and nothing else. The full
 * list lives in .env.example, which is a repository file and is not served.
 */
const REQUIRED_ENV = [
  "POSTGRES_PRISMA_URL",
  "APP_ENCRYPTION_KEY",
  "APP_URL",
  "NEXT_PUBLIC_SITE_URL",
] as const;

/**
 * The variables whose absence breaks a visible feature, so the operator
 * needs to know they are unset. Still a short, deliberate list.
 */
const FEATURE_ENV = [
  "RESEND_API_KEY",
  "MAIL_FROM",
  "CRON_SECRET",
  "MOBILESASA_API_TOKEN",
  "MOBILESASA_SENDER_ID",
  "MOBILESASA_OTP_SENDER_ID",
  "MOBILESASA_DLR_CALLBACK_URL",
  "MOBILESASA_WEBHOOK_SECRET",
  "AFRICASTALKING_USERNAME",
  "AFRICASTALKING_API_KEY",
  "ROUTEROS_PASSWORD",
] as const;

function envPresence(name: string): boolean {
  const value = process.env[name];
  return typeof value === "string" && value.trim().length > 0;
}

/** Does the database have the tables this code expects? */
async function checkSchema(): Promise<{
  ok: boolean;
  detail: string;
}> {
  try {
    // The table is `tenants`, not `tenant` — the Prisma model is Tenant and
    // the physical table it maps to is the plural form.
    await getPrisma().$queryRaw`SELECT 1 FROM "tenants" LIMIT 1`;
    return { ok: true, detail: "the expected tables are present" };
  } catch (error) {
    const failure = classifyDatabaseFailure(error);
    return { ok: false, detail: failure.message };
  }
}

function authorized(request: Request): boolean {
  return hasDiagnosticAccess(request);
}

export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const probe = await probeDatabase();

  const missing = REQUIRED_ENV.filter((name) => !envPresence(name));
  const unset = FEATURE_ENV.filter((name) => !envPresence(name));

  const body = {
    ok: probe.ok,
    checkedAt: new Date().toISOString(),
    runtime: {
      node: process.version,
      platform: process.env.VERCEL_REGION ? "vercel" : process.platform,
      region: process.env.VERCEL_REGION ?? null,
      environment: process.env.NODE_ENV ?? null,
    },
    environment: {
      required: Object.fromEntries(
        REQUIRED_ENV.map((name) => [name, envPresence(name)]),
      ),
      requiredMissing: missing,
      featureNotSet: unset,
    },
    database: {
      reachable: probe.ok,
      // The shape, never the value. The password is dropped inside
      // describeConnection, before this object is built.
      connection: describeConnection(process.env.POSTGRES_PRISMA_URL),
      directUrlConfigured: envPresence("POSTGRES_URL_NON_POOLING"),
      failure: probe.failure,
      rawError: null as string | null,
      schema: await checkSchema(),
    },
  };

  // The raw message is the thing that names the Prisma error code, and it is
  // the difference between "something is wrong" and "P1000". It is safe here
  // because this endpoint is behind a token, and it is trimmed of anything
  // that could carry a credential.
  if (!probe.ok) {
    try {
      await getPrisma().$queryRaw`SELECT 1`;
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      body.database.rawError = raw
        .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "postgresql://[redacted]")
        .slice(0, 2000);
    }
  }

  return NextResponse.json(body, { status: probe.ok ? 200 : 503 });
}
