/**
 * The database failure classifier.
 *
 * Every case here is a real error string, taken from a real Prisma or
 * PostgreSQL failure. The point is not that the messages are recognised —
 * the point is that a person reading the result knows what to change, and
 * that the result never contains a credential.
 */

import { describe, it, expect } from "vitest";
import {
  classifyDatabaseFailure,
  describeConnection,
} from "./diagnostics";

/** A Prisma error as it actually arrives: the message on the instance. */
function prismaError(message: string, code?: string) {
  const error = new Error(message) as Error & { code?: string };
  if (code) error.code = code;
  return error;
}

describe("classifyDatabaseFailure", () => {
  it("names the variable when one is missing entirely", () => {
    const failure = classifyDatabaseFailure(
      prismaError(
        "Invalid `prisma.$queryRaw()` invocation:\n\nerror: Environment variable not found: DIRECT_URL.",
      ),
    );

    expect(failure.kind).toBe("not_configured");
    expect(failure.message).toContain("DIRECT_URL");
    expect(failure.hint).toContain("DIRECT_URL");
  });

  it("treats an empty connection string as not configured", () => {
    const failure = classifyDatabaseFailure(
      prismaError(
        "error: Error validating datasource `db`: You must provide a nonempty URL",
      ),
    );

    expect(failure.kind).toBe("not_configured");
  });

  it("treats a reference instead of a URL as malformed", () => {
    const failure = classifyDatabaseFailure(
      prismaError(
        "error: Error validating datasource `db`: the URL must start with the protocol `postgresql://` or `postgres://`.",
      ),
    );

    expect(failure.kind).toBe("malformed_url");
  });

  it("recognises a rejected password", () => {
    const failure = classifyDatabaseFailure(
      prismaError(
        "Authentication failed against database server, the provided database credentials for `postgres` are not valid.",
      ),
    );

    expect(failure.kind).toBe("credentials_rejected");
  });

  it("recognises an unreachable host", () => {
    const failure = classifyDatabaseFailure(
      prismaError(
        "Can't reach database server at `127.0.0.1:59999`\n\nPlease make sure your database server is running at `127.0.0.1:59999`.",
      ),
    );

    expect(failure.kind).toBe("unreachable");
  });

  it("recognises a database that does not exist", () => {
    const failure = classifyDatabaseFailure(
      prismaError("Database `no_such_database` does not exist"),
    );

    expect(failure.kind).toBe("database_missing");
  });

  it("recognises a TLS failure", () => {
    const failure = classifyDatabaseFailure(
      prismaError(
        "The server certificate is not trusted: self-signed certificate in certificate chain",
      ),
    );

    expect(failure.kind).toBe("tls_failed");
  });

  it("recognises an exhausted pool", () => {
    const failure = classifyDatabaseFailure(
      prismaError("Timed out fetching a new connection from the connection pool", "P2024"),
    );

    expect(failure.kind).toBe("pool_exhausted");
  });

  it("falls back to unknown rather than guessing", () => {
    const failure = classifyDatabaseFailure(prismaError("something odd happened"));

    expect(failure.kind).toBe("unknown");
    expect(failure.message.length).toBeGreaterThan(0);
    expect(failure.hint.length).toBeGreaterThan(0);
  });

  it("never repeats a connection string in the result", () => {
    const failure = classifyDatabaseFailure(
      prismaError(
        "Error validating datasource `db`: the URL must start with the protocol `postgresql://`. Given: postgresql://avnadmin:hunter2@pg.example.com:26086/defaultdb",
      ),
    );

    const rendered = `${failure.message} ${failure.hint}`;
    expect(rendered).not.toContain("hunter2");
    expect(rendered).not.toContain("avnadmin");
    expect(rendered).not.toContain("pg.example.com");
  });

  it("handles a thrown non-Error", () => {
    const failure = classifyDatabaseFailure("a string, not an Error");
    expect(failure.kind).toBe("unknown");
  });
});

describe("describeConnection", () => {
  it("reports the shape of the connection", () => {
    const shape = describeConnection(
      "postgresql://avnadmin:hunter2@pg.example.com:26086/defaultdb?sslmode=verify-full&sslrootcert=certs/aiven-ca.crt&schema=public",
    );

    expect(shape.host).toBe("pg.example.com");
    expect(shape.port).toBe(26086);
    expect(shape.database).toBe("defaultdb");
    expect(shape.username).toBe("avnadmin");
    expect(shape.sslmode).toBe("verify-full");
    expect(shape.hasSslRootCert).toBe(true);
    expect(shape.schema).toBe("public");
    expect(shape.hasPassword).toBe(true);
  });

  it("does not keep the password", () => {
    const shape = describeConnection(
      "postgresql://avnadmin:hunter2@pg.example.com:26086/defaultdb",
    );

    expect(JSON.stringify(shape)).not.toContain("hunter2");
  });

  it("says so when there is no password", () => {
    const shape = describeConnection("postgresql://postgres@localhost:5432/isp");
    expect(shape.hasPassword).toBe(false);
  });

  it("returns an empty shape for a missing or unusable value", () => {
    expect(describeConnection(undefined).host).toBeNull();
    expect(describeConnection("not a url").host).toBeNull();
    expect(describeConnection("").hasPassword).toBe(false);
  });
});
