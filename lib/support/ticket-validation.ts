export const TICKET_STATUSES = [
  "open",
  "in_progress",
  "waiting_customer",
  "resolved",
  "closed",
] as const;

export const TICKET_PRIORITIES = [
  "low",
  "normal",
  "high",
  "urgent",
] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export function isTicketStatus(value: string): value is TicketStatus {
  return (TICKET_STATUSES as readonly string[]).includes(value);
}

export function isTicketPriority(value: string): value is TicketPriority {
  return (TICKET_PRIORITIES as readonly string[]).includes(value);
}

export function ticketResolutionTimestamp(
  status: TicketStatus,
  now: Date,
): Date | null {
  return status === "resolved" || status === "closed" ? now : null;
}
