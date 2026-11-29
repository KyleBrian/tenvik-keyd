"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button } from "@/components/ui";

/**
 * The member list.
 *
 * It shows who is in the organisation, what role they have, and the
 * invitations that are still outstanding.
 *
 * The last administrator cannot be demoted or removed. The API refuses
 * it, and this component says so as well — but the API's refusal is
 * the one that matters, because this one can be worked around by
 * somebody who opens the console's own endpoints directly.
 */

interface Member {
  identityId: string;
  email: string;
  fullName: string;
  role: string;
  status: string;
  lastUsedAt: string | null;
  joinedAt: string;
}

interface Invitation {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string;
  createdAt: string;
}

const ROLES = ["viewer", "technician", "accountant", "manager", "admin"];

export function MemberList({
  slug,
  canManage,
  yourIdentityId,
  members,
  invitations,
}: {
  slug: string;
  canManage: boolean;
  yourIdentityId: string;
  members: Member[];
  invitations: Invitation[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(
    identityId: string,
    method: "PATCH" | "DELETE",
    body?: Record<string, unknown>,
  ) {
    setBusy(identityId);
    setError(null);

    try {
      const response = await fetch(
        `/api/organisations/${slug}/members/${identityId}`,
        {
          method,
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        },
      );

      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };

      if (!response.ok) {
        setError(data.message ?? "That change could not be made.");
        setBusy(null);
        return;
      }

      setBusy(null);
      router.refresh();
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(null);
    }
  }

  /**
   * Revoking an invitation is not the same operation as removing a
   * member: nothing was granted yet, so there is nothing to undo. The
   * only thing that changes is that the link stops working — which is
   * the whole reason an invitation is revocable at all.
   */
  async function revokeInvitation(invitationId: string) {
    setBusy(invitationId);
    setError(null);

    try {
      const response = await fetch(
        `/api/organisations/${slug}/invites/${invitationId}`,
        {
          method: "DELETE",
          credentials: "same-origin",
        },
      );

      const data = (await response.json().catch(() => ({}))) as {
        message?: string;
      };

      if (!response.ok) {
        setError(data.message ?? "That invitation could not be revoked.");
        setBusy(null);
        return;
      }

      setBusy(null);
      router.refresh();
    } catch {
      setError("We could not reach the server. Please try again.");
      setBusy(null);
    }
  }

  const administrators = members.filter(
    (member) => member.role === "admin" && member.status === "active",
  ).length;

  return (
    <div className="space-y-6">
      {error ? (
        <p className="rounded-panel border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-[13px] text-rose-300">
          {error}
        </p>
      ) : null}

      <section className="overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900">
        <table className="w-full text-left text-[13px]">
          <thead className="border-b border-zinc-800 text-[11.5px] uppercase tracking-[0.08em] text-zinc-500">
            <tr>
              <th className="px-5 py-3 font-medium">Person</th>
              <th className="px-5 py-3 font-medium">Role</th>
              <th className="px-5 py-3 font-medium">Status</th>
              <th className="px-5 py-3 font-medium">Last used</th>
              {canManage ? <th className="px-5 py-3 font-medium" /> : null}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr
                key={member.identityId}
                className="border-b border-zinc-800/60 last:border-0"
              >
                <td className="px-5 py-3.5">
                  <div className="font-medium text-zinc-100">
                    {member.fullName}
                    {member.identityId === yourIdentityId ? (
                      <span className="ml-2 text-[11.5px] text-zinc-500">
                        (you)
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[12px] text-zinc-500">{member.email}</div>
                </td>
                <td className="px-5 py-3.5">
                  {canManage ? (
                    <select
                      value={member.role}
                      disabled={busy === member.identityId}
                      onChange={(event) =>
                        void act(member.identityId, "PATCH", {
                          role: event.target.value,
                        })
                      }
                      aria-label={`Role for ${member.fullName}`}
                      className="rounded-panel border border-zinc-800 bg-zinc-950 px-2 py-1 text-[12.5px] text-zinc-100 focus-ring-console"
                    >
                      {ROLES.map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-zinc-300">
                      {member.role.replace(/_/g, " ")}
                    </span>
                  )}
                </td>
                <td className="px-5 py-3.5">
                  <Badge value={member.status}>{member.status}</Badge>
                </td>
                <td className="px-5 py-3.5 text-zinc-500">
                  {member.lastUsedAt
                    ? new Date(member.lastUsedAt).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        timeZone: "UTC",
                      })
                    : "Never"}
                </td>
                {canManage ? (
                  <td className="px-5 py-3.5 text-right">
                    <Button
                      type="button"
                      variant="danger"
                      disabled={busy === member.identityId}
                      onClick={() => void act(member.identityId, "DELETE")}
                      title={
                        member.role === "admin" && administrators <= 1
                          ? "They are the only administrator"
                          : "Remove from this organisation"
                      }
                    >
                      Remove
                    </Button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {canManage && invitations.length > 0 ? (
        <section className="overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900">
          <div className="border-b border-zinc-800 px-5 py-4">
            <h2 className="text-[15px] font-semibold text-zinc-50">
              Outstanding invitations
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-zinc-500">
              An invitation is a link, and the link is the secret. It works
              once and expires.
            </p>
          </div>
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-zinc-800 text-[11.5px] uppercase tracking-[0.08em] text-zinc-500">
              <tr>
                <th className="px-5 py-3 font-medium">Invited</th>
                <th className="px-5 py-3 font-medium">Role</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Expires</th>
                <th className="px-5 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {invitations.map((invitation) => (
                <tr
                  key={invitation.id}
                  className="border-b border-zinc-800/60 last:border-0"
                >
                  <td className="px-5 py-3.5 text-zinc-100">
                    {invitation.email}
                  </td>
                  <td className="px-5 py-3.5 text-zinc-300">{invitation.role}</td>
                  <td className="px-5 py-3.5">
                    <Badge value={invitation.status}>{invitation.status}</Badge>
                  </td>
                  <td className="px-5 py-3.5 text-zinc-500">
                    {new Date(invitation.expiresAt).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      timeZone: "UTC",
                    })}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <Button
                      type="button"
                      variant="danger"
                      disabled={busy === invitation.id}
                      onClick={() => void revokeInvitation(invitation.id)}
                      title="Stop this invitation link from working"
                    >
                      Revoke
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}
