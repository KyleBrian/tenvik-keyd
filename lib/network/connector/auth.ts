/**
 * Authentication for the private RouterOS management connector.
 *
 * Connector credentials are independent from discovery-collector tokens.
 * The database lookup is made under app.token_hash; after the connector is
 * identified, the same transaction adopts its tenant context before any
 * tenant-owned record can be read or changed.
 */
import { createHash } from "node:crypto";
import { setTenantContext, withToken, type TenantClient } from "@/lib/db";

const CONNECTOR_TOKEN_PATTERN = /^tnv_conn_[A-Za-z0-9_-]{43}$/;

export interface AuthenticatedNetworkConnector {
  id: string;
  tenantId: string;
  name: string;
  status: string;
  tokenExpiresAt: Date;
  revokedAt: Date | null;
}

export function hashNetworkConnectorToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function readNetworkConnectorBearer(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header || !/^Bearer\s+/i.test(header)) return null;
  const token = header.replace(/^Bearer\s+/i, "").trim();
  return CONNECTOR_TOKEN_PATTERN.test(token) ? token : null;
}

/**
 * Authenticate and run the callback in one transaction.
 *
 * The token hash is the only credential placed in database context. The
 * connector row is checked for expiry/revocation before its tenant context
 * is installed. This prevents a lookup/update race across separate requests.
 */
export async function withNetworkConnector<T>(
  token: string,
  callback: (tx: TenantClient, connector: AuthenticatedNetworkConnector) => Promise<T>,
): Promise<T | null> {
  if (!CONNECTOR_TOKEN_PATTERN.test(token)) return null;

  const tokenHash = hashNetworkConnectorToken(token);
  return withToken(tokenHash, async (tx) => {
    const connector = await tx.networkConnector.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        tenantId: true,
        name: true,
        status: true,
        tokenExpiresAt: true,
        revokedAt: true,
      },
    });

    const now = new Date();
    if (
      !connector ||
      connector.status === "revoked" ||
      connector.revokedAt !== null ||
      connector.tokenExpiresAt <= now
    ) {
      return null;
    }

    await setTenantContext(tx, connector.tenantId);
    return callback(tx, connector);
  });
}
