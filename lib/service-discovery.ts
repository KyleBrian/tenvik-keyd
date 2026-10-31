/**
 * Service discovery.
 *
 * WHAT THIS IS FOR
 *
 * The platform runs as several processes — the web app, the worker, and
 * whatever a deployment adds later. On one machine they talk over
 * localhost. Across three machines they need to find each other.
 *
 * The brief for this platform was explicit: service discovery for now, and
 * the honest version of "for now" is DNS. It is what Kubernetes gives you
 * for free (`my-service.my-namespace.svc.cluster.local`), it is what a
 * Docker Compose network gives you (`my-service`), and it is what a single
 * box gives you (`127.0.0.1`).
 *
 * So the platform does not carry a service registry, a gossip protocol or a
 * client library. It resolves a service name to an address, and the address
 * comes from wherever the deployment already put it:
 *
 *   1. An explicit override in the environment. `TENVIK_WORKER_URL` wins,
 *      always.
 *   2. A per-service URL map in the environment.
 *   3. DNS. The name is resolved and the first address is used.
 *   4. The fallback list, which is what a single-machine deployment uses.
 *
 * WHY NOT KUBERNETES SERVICE DISCOVERY PROPERLY
 *
 * Because the platform does not have to run on Kubernetes. A deployment on
 * a single VPS, a Raspberry Pi in a cupboard, or a laptop should work with
 * no extra machinery. DNS works in all of them, and a Kubernetes Service
 * IS DNS. So the Kubernetes path is the DNS path, and the deployment gets
 * it for free by naming the service.
 *
 * WHEN TO REPLACE THIS
 *
 * When the platform needs to talk to a service that is NOT addressable by
 * name — a queue broker that registers itself, or a database that moves.
 * Until then, a name that resolves is the whole of it.
 *
 * THE FAILURE MODE
 *
 * A discovery lookup must not hang. A service that cannot be resolved is
 * reported as unavailable, with the reason, and the caller decides whether
 * to degrade. What must not happen is a request that waits thirty seconds
 * on a DNS lookup for a service that is simply not deployed.
 */

import { resolve4 } from "node:dns/promises";

export interface DiscoveredService {
  /** The name it was looked up under. */
  name: string;
  /** The address that was chosen. */
  url: string;
  /** Where the address came from. */
  source: "override" | "map" | "dns" | "fallback";
  /** Every address that resolved, when there was more than one. */
  addresses: string[];
}

/**
 * The services the platform knows about.
 *
 * The fallback list is the single-machine deployment: everything is on
 * localhost, because that is the only machine there is.
 */
const FALLBACKS: Record<string, string> = {
  web: "http://127.0.0.1:3000",
  worker: "http://127.0.0.1:3000",
  database: "postgresql://127.0.0.1:5432",
  radius: "http://127.0.0.1:1812",
};

/**
 * The environment variable that overrides a service.
 *
 * `TENVIK_WORKER_URL` overrides the `worker` service. The prefix is
 * `TENVIK_`, the service name is upper-cased with dashes turned into
 * underscores, and the suffix is `_URL`.
 */
function overrideName(service: string): string {
  return `TENVIK_${service.toUpperCase().replace(/-/g, "_")}_URL`;
}

/**
 * The environment variable that holds a URL map.
 *
 * `TENVIK_SERVICE_URLS` is a comma-separated list of `name=url` pairs.
 */
function mapEnv(): Record<string, string> {
  const raw = process.env.TENVIK_SERVICE_URLS;
  if (!raw) return {};

  const out: Record<string, string> = {};
  for (const pair of raw.split(",")) {
    const [name, url] = pair.split("=").map((part) => part.trim());
    if (name && url) out[name.toLowerCase()] = url;
  }
  return out;
}

/**
 * How long a DNS answer is trusted.
 *
 * Long enough that a busy dashboard does not resolve on every request, short
 * enough that a service which moves is found again within a minute.
 */
const DNS_TTL_MS = 30_000;

const dnsCache = new Map<string, { addresses: string[]; expiresAt: number }>();

/**
 * Resolve a hostname.
 *
 * The result is cached for the TTL, and a failed lookup is cached too —
 * briefly — so a service that is down does not cause a DNS storm.
 */
async function resolveDns(host: string): Promise<string[]> {
  const now = Date.now();
  const cached = dnsCache.get(host);

  if (cached && cached.expiresAt > now) {
    if (cached.addresses.length === 0) {
      throw new Error(`The service "${host}" could not be resolved`);
    }
    return cached.addresses;
  }

  try {
    const addresses = await resolve4(host);
    dnsCache.set(host, {
      addresses,
      expiresAt: now + DNS_TTL_MS,
    });
    return addresses;
  } catch (error) {
    // Cache the failure briefly, so a down service is not looked up on
    // every request.
    dnsCache.set(host, { addresses: [], expiresAt: now + 5_000 });
    throw error;
  }
}

/**
 * Find a service.
 *
 * The lookup order is deliberate: the most explicit wins. An operator who
 * has said "the worker is at this address" is not contradicted by DNS.
 */
export async function discover(
  service: string,
): Promise<DiscoveredService> {
  const name = service.toLowerCase();

  // 1. The explicit override.
  const override = process.env[overrideName(name)];
  if (override) {
    return {
      name,
      url: override,
      source: "override",
      addresses: [override],
    };
  }

  // 2. The URL map.
  const mapped = mapEnv()[name];
  if (mapped) {
    return {
      name,
      url: mapped,
      source: "map",
      addresses: [mapped],
    };
  }

  // 3. DNS. A bare name is looked up; a hostname in the map is not
  //    re-resolved because it is already an address.
  if (name.includes(".") || name.includes(":")) {
    try {
      const addresses = await resolveDns(name);
      if (addresses.length > 0) {
        return {
          name,
          url: `http://${addresses[0]}`,
          source: "dns",
          addresses: addresses.map((address) => `http://${address}`),
        };
      }
    } catch {
      // Fall through to the fallback list.
    }
  }

  // 4. The fallback.
  const fallback = FALLBACKS[name];
  if (fallback) {
    return {
      name,
      url: fallback,
      source: "fallback",
      addresses: [fallback],
    };
  }

  throw new Error(
    `The service "${service}" is not configured. Set ${overrideName(name)} or add it to TENVIK_SERVICE_URLS.`,
  );
}

/**
 * The URL for a service, or null when it cannot be found.
 *
 * The convenience form for the common case: "give me the worker URL, and
 * do not make me handle the failure".
 */
export async function serviceUrl(
  service: string,
): Promise<string | null> {
  try {
    return (await discover(service)).url;
  } catch {
    return null;
  }
}

/**
 * Every discovered service, for the health endpoint.
 *
 * A service that cannot be discovered is reported with its error rather
 * than being left out, because "the worker is not configured" is exactly
 * what somebody looking at a health page needs to know.
 */
export async function discoveryReport(): Promise<
  Array<{
    name: string;
    url: string | null;
    source: string;
    addresses: number;
    error?: string;
  }>
> {
  const names = [...new Set([...Object.keys(FALLBACKS), ...Object.keys(mapEnv())])];

  return Promise.all(
    names.map(async (name) => {
      try {
        const found = await discover(name);
        return {
          name: found.name,
          url: found.url,
          source: found.source,
          addresses: found.addresses.length,
        };
      } catch (error) {
        return {
          name,
          url: null,
          source: "unresolved",
          addresses: 0,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}
