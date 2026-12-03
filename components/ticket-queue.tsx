"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type TicketRow = {
  id: string;
  reference: string;
  subject: string;
  description: string | null;
  customerName: string | null;
  priority: string;
  status: string;
  assignedToId: string | null;
  createdAt: string;
};

type Agent = { id: string; fullName: string; email: string };

const statuses = [
  ["open", "Open"],
  ["in_progress", "In progress"],
  ["waiting_customer", "Waiting on customer"],
  ["resolved", "Resolved"],
  ["closed", "Closed"],
] as const;

const priorities = [
  ["low", "Low"],
  ["normal", "Normal"],
  ["high", "High"],
  ["urgent", "Urgent"],
] as const;

export function TicketQueue({
  tickets,
  agents,
}: {
  tickets: TicketRow[];
  agents: Agent[];
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function updateTicket(id: string, patch: Record<string, string | null>) {
    setBusyId(id);
    setError("");
    try {
      const response = await fetch("/api/network/resources", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resource: "tickets", action: "update", ticketId: id, ...patch }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(payload.message || payload.error || "Ticket update failed.");
        return;
      }
      router.refresh();
    } catch {
      setError("Could not reach the ticket service. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  if (tickets.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-800 px-6 py-12 text-center text-sm text-zinc-500">
        No tickets yet. Customer requests will appear here.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="rounded-lg border border-rose-900/60 bg-rose-950/30 px-3 py-2 text-sm text-rose-300">
          {error}
        </p>
      )}
      {tickets.map((ticket) => (
        <article key={ticket.id} className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                <span className="font-mono text-zinc-300">{ticket.reference}</span>
                <span>·</span>
                <span>{ticket.customerName || "No linked customer"}</span>
                <span>·</span>
                <time dateTime={ticket.createdAt}>{new Date(ticket.createdAt).toLocaleDateString()}</time>
              </div>
              <h3 className="mt-1 font-medium text-zinc-100">{ticket.subject}</h3>
              {ticket.description && (
                <p className="mt-1 max-w-3xl whitespace-pre-wrap text-sm text-zinc-400">
                  {ticket.description}
                </p>
              )}
            </div>
            {busyId === ticket.id && (
              <span className="text-xs text-amber-400" role="status">Saving…</span>
            )}
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="text-xs text-zinc-500">
              Status
              <select
                aria-label={`Status for ${ticket.reference}`}
                value={ticket.status}
                disabled={busyId === ticket.id}
                onChange={(event) => void updateTicket(ticket.id, { status: event.target.value })}
                className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 disabled:opacity-50"
              >
                {statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="text-xs text-zinc-500">
              Priority
              <select
                aria-label={`Priority for ${ticket.reference}`}
                value={ticket.priority}
                disabled={busyId === ticket.id}
                onChange={(event) => void updateTicket(ticket.id, { priority: event.target.value })}
                className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 disabled:opacity-50"
              >
                {priorities.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="text-xs text-zinc-500">
              Assigned agent
              <select
                aria-label={`Assignee for ${ticket.reference}`}
                value={ticket.assignedToId ?? ""}
                disabled={busyId === ticket.id}
                onChange={(event) => void updateTicket(ticket.id, { assignedToId: event.target.value || null })}
                className="mt-1 block w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-200 disabled:opacity-50"
              >
                <option value="">Unassigned</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>{agent.fullName || agent.email}</option>
                ))}
              </select>
            </label>
          </div>
        </article>
      ))}
    </div>
  );
}
