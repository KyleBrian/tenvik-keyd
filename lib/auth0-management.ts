/**
 * Server-only Auth0 Management API client.
 *
 * Auth0 Universal Login remains responsible for interactive authentication
 * and signup. This client is for trusted server-side lifecycle operations:
 * resolving a linked user, synchronising a verified email change, and
 * deleting an Auth0 identity when the Tenvik account is deleted.
 *
 * Never import this module into a Client Component and never return its
 * access token to a browser.
 */

type ManagementToken = {
  value: string;
  expiresAt: number;
};

type Auth0User = {
  user_id: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  blocked?: boolean;
};

type TokenResponse = {
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

let cachedToken: ManagementToken | null = null;
let tokenRequest: Promise<string> | null = null;

function configuration() {
  const rawDomain = process.env.AUTH0_DOMAIN?.trim();
  const clientId = process.env.AUTH0_MGMT_CLIENT_ID?.trim();
  const clientSecret = process.env.AUTH0_MGMT_CLIENT_SECRET;

  if (!rawDomain || !clientId || !clientSecret) {
    throw new Error(
      "Auth0 Management API is not configured. Set AUTH0_DOMAIN, AUTH0_MGMT_CLIENT_ID and AUTH0_MGMT_CLIENT_SECRET.",
    );
  }

  const domain = rawDomain.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!/^[a-zA-Z0-9.-]+$/.test(domain)) {
    throw new Error("AUTH0_DOMAIN must be a hostname without a path.");
  }

  const audience =
    process.env.AUTH0_MGMT_AUDIENCE?.trim() ||
    `https://${domain}/api/v2/`;

  return { domain, clientId, clientSecret, audience };
}

async function managementToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }

  if (tokenRequest) return tokenRequest;

  tokenRequest = (async () => {
    const { domain, clientId, clientSecret, audience } = configuration();
    const response = await fetch(`https://${domain}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "client_credentials",
        client_id: clientId,
        client_secret: clientSecret,
        audience,
        scope: "read:users update:users delete:users",
      }),
      cache: "no-store",
    });

    const payload = (await response.json().catch(() => ({}))) as TokenResponse;
    if (!response.ok || !payload.access_token) {
      throw new Error(
        `Auth0 Management API token request failed (HTTP ${response.status}): ${payload.error ?? "invalid_token_response"}`,
      );
    }

    const expiresIn = Math.max(0, Number(payload.expires_in ?? 0));
    cachedToken = {
      value: payload.access_token,
      expiresAt: Date.now() + expiresIn * 1000,
    };
    return payload.access_token;
  })();

  try {
    return await tokenRequest;
  } finally {
    tokenRequest = null;
  }
}

async function managementRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const { domain } = configuration();
  const token = await managementToken();
  const response = await fetch(`https://${domain}/api/v2/${path.replace(/^\//, "")}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...init.headers,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    // Do not include Auth0 response bodies: they may contain personal data.
    throw new Error(
      `Auth0 Management API request failed (HTTP ${response.status}).`,
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Resolve an Auth0 account by its immutable provider subject. */
export async function getAuth0User(userId: string): Promise<Auth0User> {
  return managementRequest<Auth0User>(`users/${encodeURIComponent(userId)}`);
}

/**
 * Synchronise an email after Tenvik has verified control of both the old and
 * new mailboxes. Auth0's verified state is set only after that proof succeeds.
 */
export async function updateAuth0UserEmail(
  userId: string,
  email: string,
): Promise<void> {
  await managementRequest<Auth0User>(`users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify({ email, email_verified: true }),
  });
}

/** Temporarily block sign-in while a Tenvik account deletion is committed. */
export async function blockAuth0User(userId: string): Promise<void> {
  await managementRequest<Auth0User>(`users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify({ blocked: true }),
  });
}

/** Roll back the temporary block if the local deletion transaction fails. */
export async function unblockAuth0User(userId: string): Promise<void> {
  await managementRequest<Auth0User>(`users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify({ blocked: false }),
  });
}

/** Remove the Auth0 credential after Tenvik's account deletion is approved. */
export async function deleteAuth0User(userId: string): Promise<void> {
  await managementRequest<void>(`users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}
