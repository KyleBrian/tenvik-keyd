/**
 * Writing a subscriber's account onto a MikroTik.
 *
 * THE OTHER HALF OF THE PROVISIONING STORY
 *
 * A subscriber's account has to exist in the place that actually answers
 * the login. That place is not always a FreeRADIUS database:
 *
 *   * Some operators run FreeRADIUS on their own box. The platform writes
 *     rows into its database.
 *   * Some operators run the RADIUS server INSIDE the MikroTik. RouterOS
 *     has carried a RADIUS server since v6, and the service menu on a
 *     router shows it plainly — a service named after the operator,
 *     serving `ppp hotspot`, listening on the router's own address. That
 *     router authenticates against its OWN user tables: `/ppp secret` for
 *     the fixed side, `/ip hotspot user` for the hotspot side.
 *
 * In the second case there is no FreeRADIUS database to write to, and an
 * operator who says "I connect to my MikroTik and the RADIUS is in there"
 * is describing a real and supported deployment. Writing only to a
 * FreeRADIUS database would leave that operator with accounts that exist
 * in the platform and cannot dial in.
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
      if (account.kind === "hotspot") {
        const [up, down] = (account.rateLimit ?? "/").split("/");
        await client.addHotspotUser({
          name: account.username,
          password: account.password ?? "",
          profile: account.profile || undefined,
          limitUp: up || undefined,
          limitDown: down || undefined,
        });
      } else {
        const words = [`${path}/add`, `=name=${account.username}`];
        if (account.password) words.push(`=password=${account.password}`);
        if (account.profile) words.push(`=profile=${account.profile}`);
        if (account.secret) words.push(`=secret=${account.secret}`);
        await client.command(words);
      }

      return { ok: true, detail: "the account was created", reason: null };
    }

    const words = [`${path}/set`, `=.id=${existing[".id"]}`];
    if (account.password) words.push(`=password=${account.password}`);
    if (account.profile) words.push(`=profile=${account.profile}`);
    if (account.secret) words.push(`=secret=${account.secret}`);
    if (account.kind === "hotspot" && account.rateLimit) {
      const [up, down] = account.rateLimit.split("/");
      if (up) words.push(`=limit-up=${up}`);
      if (down) words.push(`=limit-down=${down}`);
    }
    await client.command(words);

    return { ok: true, detail: "the account was updated", reason: null };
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
