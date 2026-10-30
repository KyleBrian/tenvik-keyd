/**
 * Writing a subscriber into FreeRADIUS.
 *
 * WHY THIS EXISTS
 *
 * The platform could project a plan into RADIUS attributes, and it could
 * read accounting rows back out of FreeRADIUS's database. But nothing ever
 * wrote a SUBSCRIBER into that database. `radcheck` appeared in the
 * codebase only inside error messages.
 *
 * The consequence is that a perfectly wired MikroTik still rejected every
 * subscriber: the platform's users existed, the router pointed at the
 * RADIUS server, the RADIUS server was asked about "acc0001", and there
 * was no row for "acc0001". The chain broke at the last link, and it
 * looked like a network problem.
 *
 * WHICH DATABASE
 *
 * The platform does not embed FreeRADIUS — an ISP runs its own. So the
 * subscriber rows have to go into that ISP's FreeRADIUS database, not the
 * platform's. The database is per tenant, and a tenant without one shares
 * the deployment-wide RADIUS_DB_URL. See lib/radius/username.ts.
 *
 * WHICH TABLE FOR WHICH THING
 *
 * This is the part that is easy to get wrong, so it is worth stating:
 *
 *   radcheck        CHECK attributes. The conditions a user must satisfy to
 *                   be accepted. The password is here, and it is here as
 *                   Cleartext-Password because that is what MikroTik's PPPoE
 *                   server and the stock FreeRADIUS schema expect.
 *
 *   radreply        REPLY attributes. The values sent back to the NAS in an
 *                   Access-Accept. The plan's rate limit lives here, NOT in
 *                   radcheck — a rate limit in radcheck is a condition that
 *                   has to be satisfied, not a limit that is applied.
 *
 *   radusergroup   Which group a user belongs to. The group is where an
 *                   operator's own policy goes — session caps, timeouts,
 *                   anything they have configured in FreeRADIUS itself.
 *
 * The plan's attributes are written per SUBSCRIBER rather than per group,
 * because two plans in one operator can share a group name while having
 * different speeds, and a group-level attribute would then flip-flop
 * between them as subscribers were written.
 *
 * WHAT IS AND IS NOT ENCRYPTED
 *
 * The password is encrypted in the PLATFORM's database. It has to be
 * decrypted to be written here, because FreeRADIUS has to be able to
 * compare it against what the subscriber types. So the plaintext exists in
 * the FreeRADIUS database, and that database's own protection is what
 * stands between a stolen dump and every subscriber's PPPoE access.
 *
 * This module does not pretend otherwise. It does not write a hash the
 * platform could not have produced, and it does not claim a protection it
 * does not provide.
 */

import { PrismaClient } from "@prisma/client";
import type { RadiusAttribute } from "./provisioner";

/** The attribute name FreeRADIUS expects a password under. */
export const PASSWORD_ATTRIBUTE = "Cleartext-Password";

/** A subscriber, as it is to be written into FreeRADIUS. */
export interface RadiusSubscriberRow {
  /** The username inside FreeRADIUS. Namespaced when the database is shared. */
  username: string;
  /** The PPPoE password, in the clear. */
  password: string;
  /** The group the subscriber belongs to. */
  groupName: string;
  /** The plan's reply attributes. */
  attributes: RadiusAttribute[];
}

/** What the writer can do. An interface so a test can drive a fake. */
export interface RadiusSubscriberWriter {
  /** Create or update a subscriber so they can authenticate. */
  writeSubscriber(subscriber: RadiusSubscriberRow): Promise<void>;
  /** Stop the subscriber authenticating, leaving the record in place. */
  suspendSubscriber(username: string): Promise<void>;
  /** Remove the subscriber entirely. */
  removeSubscriber(username: string): Promise<void>;
  /** Is there a row for this subscriber? */
  hasSubscriber(username: string): Promise<boolean>;
}

/**
 * The writer, against a real FreeRADIUS database.
 */
export class PostgresRadiusSubscriberWriter implements RadiusSubscriberWriter {
  constructor(private readonly client: PrismaClient) {}

  /**
   * A writer for a FreeRADIUS database URL.
   *
   * The client is cached per URL, for the same reason the accounting
   * reader's is: Next.js reloads modules in development, and a new pool per
   * reload exhausts the server's connection limit.
   */
  static forUrl(url: string): PostgresRadiusSubscriberWriter {
    const cache = globalThis as unknown as {
      __radiusWriterClients?: Map<string, PrismaClient>;
    };
    if (!cache.__radiusWriterClients) cache.__radiusWriterClients = new Map();

    let client = cache.__radiusWriterClients.get(url);
    if (!client) {
      client = new PrismaClient({
        datasourceUrl: url,
        log:
          process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
      });
      cache.__radiusWriterClients.set(url, client);
    }

    return new PostgresRadiusSubscriberWriter(client);
  }

  /**
   * Create or update a subscriber.
   *
   * Every step is idempotent. Writing the same subscriber twice leaves the
   * same rows, so a retried job does not accumulate duplicates, and a
   * subscriber whose plan changed gets the new attributes rather than both
   * the old ones and the new ones.
   *
   * It all happens in one transaction. That matters more than it looks:
   * the reply attributes are removed before the new ones are written, and a
   * crash in between would leave the subscriber authenticating with NO rate
   * limit at all — faster service than they pay for, on every connection
   * until the next write. A group deleted without its replacement is the
   * same problem. The statements are cheap and the transaction is short, so
   * the cost is nothing next to the failure it removes.
   */
  async writeSubscriber(subscriber: RadiusSubscriberRow): Promise<void> {
    const { username, password, groupName, attributes } = subscriber;

    if (!username || username.trim().length === 0) {
      throw new Error("A subscriber needs a username before it can be written.");
    }
    if (!password || password.length === 0) {
      throw new Error(
        `Subscriber ${username} has no password, so it cannot authenticate. ` +
          "Set one before provisioning.",
      );
    }

    await this.client.$transaction(async (tx) => {
      // 1. The password. Update if the row is there, insert if it is not.
      const updated = await tx.$executeRaw`
        UPDATE radcheck
           SET op = '=', value = ${password}
         WHERE username = ${username} AND attribute = ${PASSWORD_ATTRIBUTE}
      `;

      if (updated === 0) {
        await tx.$executeRaw`
          INSERT INTO radcheck (username, attribute, op, value)
          VALUES (${username}, ${PASSWORD_ATTRIBUTE}, '=', ${password})
        `;
      }

      // 2. The group. The subscriber's memberships are replaced wholesale,
      //    not just this one group.
      //
      //    A subscriber belongs to exactly one group in this platform's
      //    model, so leaving the previous one behind is not tidiness — it
      //    is a billing bug. FreeRADIUS merges the reply attributes of
      //    every group a user is in, so a subscriber left in both
      //    "plan-5m" and "plan-10m" after a plan change gets the faster of
      //    the two. The only way to be sure of the speed a subscriber is on
      //    is for there to be exactly one group.
      await tx.$executeRaw`
        DELETE FROM radusergroup WHERE username = ${username}
      `;
      await tx.$executeRaw`
        INSERT INTO radusergroup (username, groupname, priority)
        VALUES (${username}, ${groupName}, 0)
      `;

      // 3. The plan's reply attributes. The subscriber's existing set is
      //    replaced wholesale, because the set is fully derived from the
      //    plan: a plan change must not leave the old rate limit behind.
      await tx.$executeRaw`
        DELETE FROM radreply WHERE username = ${username}
      `;

      for (const attribute of attributes) {
        await tx.$executeRaw`
          INSERT INTO radreply (username, attribute, op, value)
          VALUES (${username}, ${attribute.attribute}, '=', ${attribute.value})
        `;
      }
    });
  }

  /**
   * Stop a subscriber authenticating.
   *
   * The password row goes; the reply attributes and the group stay. The
   * subscriber is still known to FreeRADIUS, so their accounting still
   * arrives and the operator can see what happened — but they cannot
   * authenticate.
   *
   * Removing the row is what makes this work: with no password to check
   * against, FreeRADIUS rejects the request. Writing a wrong password
   * instead would leave a credential in the database that nobody has.
   */
  async suspendSubscriber(username: string): Promise<void> {
    await this.client.$executeRaw`
      DELETE FROM radcheck WHERE username = ${username} AND attribute = ${PASSWORD_ATTRIBUTE}
    `;
  }

  /**
   * Remove a subscriber entirely.
   */
  async removeSubscriber(username: string): Promise<void> {
    await this.client.$executeRaw`
      DELETE FROM radcheck WHERE username = ${username}
    `;
    await this.client.$executeRaw`
      DELETE FROM radreply WHERE username = ${username}
    `;
    await this.client.$executeRaw`
      DELETE FROM radusergroup WHERE username = ${username}
    `;
  }

  /**
   * Is there a row for this subscriber?
   *
   * This is the check that answers "can they actually dial in?", which is
   * a different question from "is the subscription active in the
   * platform?". A subscriber can be active here and still have no row in
   * FreeRADIUS.
   */
  async hasSubscriber(username: string): Promise<boolean> {
    const rows = await this.client.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count
        FROM radcheck
       WHERE username = ${username} AND attribute = ${PASSWORD_ATTRIBUTE}
    `;
    return Number(rows[0]?.count ?? 0n) > 0;
  }
}
