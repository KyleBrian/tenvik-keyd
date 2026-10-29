/**
 * Why the database is not answering, said in words somebody can act on.
 *
 * A Prisma error on a deployed server is usually one of six things, and the
 * raw message says which — but it says it in a form that is useless at 2am:
 *
 *   PrismaClientInitializationError: error: Environment variable not found:
 *   DIRECT_URL.
 *
 * That tells you what threw. It does not tell you which env var to set, in
 * which deployment, or whether the password in it is the one you rotated last
 * Tuesday. This module turns the error into a category, a one-line summary and
 * a concrete instruction, and it never includes the connection string, the
 * password or the host in anything that leaves the server.
 *
 * The rule for everything in here: a category is safe to publish, a value is
 * not. "The database rejected the credentials" is safe. "avnadmin@pg-3d31bc6a
 * ... was rejected" is not, because it hands an attacker a host and a
 * username.
 */

/** The categories a database failure can fall into. */
export type DatabaseFailureKind =
  /** The connection string is not in the environment at all. */
  | "not_configured"
  /** The connection string is there but is not a usable URL. */
  | "malformed_url"
  /** The host did not answer. */
  | "unreachable"
  /** The server answered and refused the credentials. */
  | "credentials_rejected"
  /** The database named in the connection string is not there. */
  | "database_missing"
  /** The TLS handshake did not verify. */
  | "tls_failed"
  /** The server refused the connection for a reason we did not recognise. */
  | "connection_refused"
  /** Too many connections; the pool or the provider ran out. */
  | "pool_exhausted"
  /** The database is there, but the tables are not what the code expects. */
  | "schema_out_of_date"
  /** Something else. The raw message is in the server log. */
  | "unknown";

export interface DatabaseFailure {
  kind: DatabaseFailureKind;
  /** The Prisma error code, when there was one. P1000 and friends. */
  code: string | null;
  /** One line. No host, no username, no password, no connection string. */
  message: string;
  /** What to change. */
  hint: string;
}

const MESSAGES: Record<DatabaseFailureKind, string> = {
  not_configured:
    "The database connection string is not set in this deployment's environment.",
  malformed_url:
    "The database connection string is present but is not a usable URL.",
  unreachable: "The database host did not answer.",
  credentials_rejected: "The database rejected the credentials.",
  database_missing: "The database named in the connection string does not exist.",
  tls_failed:
    "The TLS handshake with the database did not verify against the CA certificate.",
  connection_refused:
    "The database refused the connection.",
  pool_exhausted: "The connection pool is exhausted.",
  schema_out_of_date:
    "The database is reachable but its schema does not match the code.",
  unknown: "The database could not be reached.",
};

const HINTS: Record<DatabaseFailureKind, string> = {
  not_configured:
    "Set POSTGRES_PRISMA_URL in the deployment environment. It must be the literal URL — a reference such as $POSTGRES_PRISMA_URL is not expanded and will fail.",
  malformed_url:
    "Check POSTGRES_PRISMA_URL begins with postgresql:// and that the password's special characters are percent-encoded.",
  unreachable:
    "Confirm the host and port are correct and that the provider allows connections from outside its network.",
  credentials_rejected:
    "The password in POSTGRES_PRISMA_URL is wrong, was rotated without the deployment being updated, or contains characters that were not percent-encoded. A # or a @ in a password truncates the URL.",
  database_missing:
    "Create the database, or point POSTGRES_PRISMA_URL at the one that exists. Check the name after the slash in the connection string.",
  tls_failed:
    "Check the sslmode and sslrootcert parameters, and that the CA certificate is present in the deployment.",
  connection_refused:
    "Check the host and port. A managed database on a non-default port needs that port in the URL.",
  pool_exhausted:
    "Lower the connection limit or use a pooled connection string. Every serverless instance opens its own pool.",
  schema_out_of_date:
    "Apply the migrations to the deployment database: prisma migrate deploy.",
  unknown: "Read the server log for the full error.",
};

/** Pull a code out of whatever Prisma or pg threw. */
function errorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const candidate = error as { code?: unknown; errorCode?: unknown };
  if (typeof candidate.code === "string") return candidate.code;
  if (typeof candidate.errorCode === "string") return candidate.errorCode;
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return String(error);
}

/**
 * Turn a thrown database error into a category and an instruction.
 *
 * The order of the checks matters. "Environment variable not found" is checked
 * first because it is the one that produces the most confusing raw message,
 * and it is checked before anything that looks at the host, because an
 * unconfigured deployment has no host to talk about.
 */
export function classifyDatabaseFailure(error: unknown): DatabaseFailure {
  const code = errorCode(error);
  const message = errorMessage(error);
  const text = message.toLowerCase();

  const build = (kind: DatabaseFailureKind): DatabaseFailure => ({
    kind,
    code,
    message: MESSAGES[kind],
    hint: HINTS[kind],
  });

  if (text.includes("environment variable not found")) {
    const match = /environment variable not found:\s*([A-Z0-9_]+)/i.exec(message);
    const which = match?.[1] ?? "a required variable";
    return {
      kind: "not_configured",
      code,
      message: `${which} is not set in this deployment's environment.`,
      hint: `Set ${which} in the deployment environment. The connection string must be the literal URL — a reference such as $POSTGRES_PRISMA_URL is not expanded and will fail.`,
    };
  }

  // The datasource itself failed to validate, so the client never got as far
  // as opening a connection. Two shapes: the variable is there but empty, or
  // the value is not a URL.
  if (text.includes("validating datasource")) {
    if (text.includes("nonempty url") || text.includes("non-empty url")) {
      return {
        kind: "not_configured",
        code,
        message:
          "The database connection string is set but empty in this deployment's environment.",
        hint: "Set POSTGRES_PRISMA_URL in the deployment environment to the literal connection string.",
      };
    }
    return build("malformed_url");
  }

  if (code === "P1013" || text.includes("scheme is not recognized")) {
    return build("malformed_url");
  }

  if (
    code === "P1000" ||
    text.includes("authentication failed") ||
    text.includes("password authentication")
  ) {
    return build("credentials_rejected");
  }

  if (
    text.includes("certificate") ||
    text.includes("ssl") ||
    text.includes("self-signed") ||
    text.includes("unable to verify")
  ) {
    return build("tls_failed");
  }

  // "Database `x` does not exist" is a different problem from "the table
  // does not exist". The first is the connection string pointing at nothing;
  // the second is a database that is there but not migrated.
  if (code === "P1003" || /database\s+`[^`]+`\s+does not exist/.test(text)) {
    return build("database_missing");
  }

  if (
    code === "P2021" ||
    text.includes("the table") ||
    text.includes("has not been applied") ||
    (text.includes("does not exist") && text.includes("column"))
  ) {
    return build("schema_out_of_date");
  }

  if (
    code === "P2024" ||
    text.includes("timed out") ||
    text.includes("timeout") ||
    text.includes("too many clients") ||
    text.includes("too many connections")
  ) {
    return build("pool_exhausted");
  }

  if (
    code === "P1001" ||
    text.includes("can't reach database") ||
    text.includes("econnrefused") ||
    text.includes("enotfound") ||
    text.includes("connection terminated") ||
    text.includes("no route to host")
  ) {
    return build("unreachable");
  }

  if (text.includes("connection refused") || text.includes("econnrefused")) {
    return build("connection_refused");
  }

  return build("unknown");
}

/**
 * The shape of the configured connection, with the password removed.
 *
 * Used by the diagnostic endpoint so somebody can check "is the deployment
 * pointing at the database I think it is?" without printing a credential into
 * a terminal. The password is dropped before this leaves the function, and
 * the host is only ever included when the caller has proved they control the
 * deployment.
 */
export interface ConnectionShape {
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  sslmode: string | null;
  hasPassword: boolean;
  hasSslRootCert: boolean;
  schema: string | null;
}

export function describeConnection(raw: string | undefined): ConnectionShape {
  const empty: ConnectionShape = {
    host: null,
    port: null,
    database: null,
    username: null,
    sslmode: null,
    hasPassword: false,
    hasSslRootCert: false,
    schema: null,
  };

  if (!raw) return empty;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return empty;
  }

  const sslmode = url.searchParams.get("sslmode");
  const sslrootcert = url.searchParams.get("sslrootcert");

  return {
    host: url.hostname || null,
    port: url.port ? Number(url.port) : null,
    database: url.pathname.replace(/^\//, "") || null,
    username: url.username ? decodeURIComponent(url.username) : null,
    sslmode,
    hasPassword: url.password.length > 0,
    hasSslRootCert: Boolean(sslrootcert),
    schema: url.searchParams.get("schema"),
  };
}
