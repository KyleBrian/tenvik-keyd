/**
 * Writing a subscriber's account onto a MikroTik.
 *
 * THE OTHER HALF OF THE PROVISIONING STORY
 *
 * A subscriber's account has to exist in the place that actually answers
 * the login. That place is not always a FreeRADIUS database:
 *
 *   * Some operators run FreeRADIUS on their own server. The platform writes
 *     subscriber credentials and reply attributes into its database.
 *   * Some operators use RouterOS local authentication. The platform writes
 *     directly to `/ppp secret` or `/ip hotspot user`; the router checks
 *     those local tables when RADIUS is not enabled for that service.
 *
 *   MikroTik User Manager is a separate RADIUS-server package. RouterOS's
 *   built-in `/radius` configuration makes the router a RADIUS client; it
 *   does not turn the router into a RADIUS server.
 *
 * In the second case there is no FreeRADIUS database to write to. Writing
 * only to a FreeRADIUS database would leave that operator with accounts
 * that exist in the platform and cannot dial in.
 *
 * So the platform writes the account where the login is answered.
 *
 * THE ACCOUNT IS THE SAME ON BOTH SIDES
 *
 * A username, a password, and a profile. The profile carries the speed,
 * because a profile is shared by everybody on the plan — so a price change
 * is one edit on the router rather than a rewrite of every secret.
 */

import { RouterOsClient, RouterOsError } from "@/lib/network/routeros";

/** Which kind of account it is. */
export type AccountKind = "pppoe" | "hotspot";

/** The account to write. */
export interface RouterAccount {
  /** The login name. */
  username: string;
  /** The password. Null on a write that is not changing it. */
  password: string | null;
  kind: AccountKind;
  /**
   * The profile the account points at — the plan's profile on the router.
   * Empty means the router's default, which is not what a paying customer
   * should be on.
   */
  profile: string;
  /**
   * The rate, in the router's own units (bits per second), as
   * "upload/download".
   */
  rateLimit: string | null;
  /** The shared secret the router checks the account against, if any. */
  secret?: string | null;
  /** Suspended subscriptions must be written disabled, never re-enabled. */
  enabled?: boolean;
  /** Cumulative HotSpot connected time across all sessions. */
  limitUptimeSeconds?: number;
  /** Cumulative HotSpot traffic cap, upload plus download. */
  limitBytesTotal?: bigint;
}

/** What a write did. */
export interface RouterAccountResult {
  ok: boolean;
  detail: string;
  reason: string | null;
}

const PATHS: Record<AccountKind, string> = {
  pppoe: "/ppp/secret",
  hotspot: "/ip/hotspot/user",
};

/** Read back the visible account configuration after a successful write. */
async function verifyAccount(
  client: RouterOsClient,
  account: RouterAccount,
): Promise<boolean> {
  const rows = await client.command([`${PATHS[account.kind]}/print`]);
  const row = rows.find((candidate) => candidate.name === account.username);
  if (!row?.[".id"]) return false;
  if (account.profile && row.profile !== account.profile) return false;

  const disabled = ["yes", "true"].includes(String(row.disabled ?? "no").toLowerCase());
  if (disabled !== (account.enabled === false)) return false;

  if (account.kind === "hotspot" && account.limitBytesTotal !== undefined) {
    try {
      if (BigInt(row["limit-bytes-total"] ?? "0") !== account.limitBytesTotal) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

/**
 * Create or update an account on the router.
 *
 * Idempotent: the account is looked up first, and an account that is
 * already there with the same password is left alone. Re-running a
 * provisioning job does not accumulate rows.
 */
export async function writeAccount(
  client: RouterOsClient,
  account: RouterAccount,
): Promise<RouterAccountResult> {
  const path = PATHS[account.kind];

  try {
    const rows = await client.command([`${path}/print`]);
    const existing = rows.find((row) => row["name"] === account.username);

    if (!existing?.[".id"]) {
      const words = [`${path}/add`, `=name=${account.username}`];
      if (account.password) words.push(`=password=${account.password}`);
      if (account.profile) words.push(`=profile=${account.profile}`);
      if (account.secret) words.push(`=secret=${account.secret}`);
      if (account.kind === "hotspot") {
        words.push(
          "=limit-uptime=" +
            (account.limitUptimeSeconds && account.limitUptimeSeconds > 0
              ? Math.floor(account.limitUptimeSeconds) + "s"
              : "0s"),
        );
        words.push(
          "=limit-bytes-total=" +
            (account.limitBytesTotal && account.limitBytesTotal > 0n
              ? account.limitBytesTotal.toString()
              : "0"),
        );
      }
      if (account.enabled === false) words.push("=disabled=yes");
      await client.command(words);

      if (!(await verifyAccount(client, account))) {
        return {
          ok: false,
          detail: "the create command was acknowledged but read-back did not match",
          reason: "RouterOS did not return the expected account configuration after creation.",
        };
      }

      return { ok: true, detail: "the account was created and verified", reason: null };
    }

    const words = [`${path}/set`, `=.id=${existing[".id"]}`];
    if (account.password) words.push(`=password=${account.password}`);
    if (account.profile) words.push(`=profile=${account.profile}`);
    if (account.secret) words.push(`=secret=${account.secret}`);
    // Only an in-service subscription may be enabled. Recreating credentials
    // for a suspended account must not undo its service restriction.
    if (account.kind === "hotspot") {
      words.push(
        "=limit-uptime=" +
          (account.limitUptimeSeconds && account.limitUptimeSeconds > 0
            ? Math.floor(account.limitUptimeSeconds) + "s"
            : "0s"),
      );
      words.push(
        "=limit-bytes-total=" +
          (account.limitBytesTotal && account.limitBytesTotal > 0n
            ? account.limitBytesTotal.toString()
            : "0"),
      );
    }
    words.push(account.enabled === false ? "=disabled=yes" : "=disabled=no");
    await client.command(words);

    if (!(await verifyAccount(client, account))) {
      return {
        ok: false,
        detail: "the update command was acknowledged but read-back did not match",
        reason: "RouterOS did not return the expected account configuration after update.",
      };
    }

    return { ok: true, detail: "the account was updated and verified", reason: null };
  } catch (error) {
    return {
      ok: false,
      detail: "",
      reason:
        error instanceof RouterOsError
          ? error.message
          : error instanceof Error
            ? error.message
            : "The account could not be written to the router.",
    };
  }
}

/**
 * Take an account's access away without deleting it.
 *
 * The account stays on the router, so the router's own record of who has
 * been here survives, and the subscriber is switched off rather than
 * erased. Switching it back on is the same operation with `disabled=no`.
 */
export async function setAccountEnabled(
  client: RouterOsClient,
  username: string,
  kind: AccountKind,
  enabled: boolean,
): Promise<RouterAccountResult> {
  const path = PATHS[kind];

  try {
    const rows = await client.command([`${path}/print`]);
    const row = rows.find((r) => r["name"] === username);

    if (!row?.[".id"]) {
      return {
        ok: true,
        detail: "the router has no such account",
        reason: null,
      };
    }

    await client.command([
      `${path}/set`,
      `=.id=${row[".id"]}`,
      `=disabled=${enabled ? "no" : "yes"}`,
    ]);

    return {
      ok: true,
      detail: enabled ? "the account was switched on" : "the account was switched off",
      reason: null,
    };
  } catch (error) {
    return {
      ok: false,
      detail: "",
      reason:
        error instanceof Error
          ? error.message
          : "The account could not be changed on the router.",
    };
  }
}

/**
 * Remove an account from the router.
 */
export async function removeAccount(
  client: RouterOsClient,
  username: string,
  kind: AccountKind,
): Promise<RouterAccountResult> {
  const path = PATHS[kind];

  try {
    const rows = await client.command([`${path}/print`]);
    const row = rows.find((r) => r["name"] === username);

    if (!row?.[".id"]) {
      return {
        ok: true,
        detail: "the router had no such account",
        reason: null,
      };
    }

    await client.command([`${path}/remove`, `=.id=${row[".id"]}`]);
    return { ok: true, detail: "the account was removed", reason: null };
  } catch (error) {
    return {
      ok: false,
      detail: "",
      reason:
        error instanceof Error
          ? error.message
          : "The account could not be removed from the router.",
    };
  }
}
