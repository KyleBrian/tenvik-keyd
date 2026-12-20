import type { ReactNode } from "react";

const ICONS: Record<string, ReactNode> = {
  "/dashboard": <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
  "/dashboard/reports": <><path d="M4 19.5V12m5 7.5V5m5 14.5v-9m5 9V8" /><path d="m3 8 5-3 5 4 7-5" /></>,
  "/dashboard/analytics": <><path d="M3.5 19.5h17" /><path d="m5 15 4-4 3 2 6-7" /><path d="M18 6h-4m4 0v4" /></>,
  "/dashboard/subscribers": <><path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20" /><circle cx="9.5" cy="7.5" r="3.5" /><path d="M17 11a3.5 3.5 0 0 0 0-7m4 16v-1.5a4 4 0 0 0-3-3.87" /></>,
  "/dashboard/plans": <><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z" /><path d="m4.5 7.8 7.5 4.3 7.5-4.3M12 12v9" /></>,
  "/dashboard/billing": <><path d="M6 3.5h12a1.5 1.5 0 0 1 1.5 1.5v15L16 17.5l-4 2.5-4-2.5-3.5 2.5V5A1.5 1.5 0 0 1 6 3.5Z" /><path d="M8 8h8m-8 4h8" /></>,
  "/dashboard/network-operations": <><circle cx="12" cy="5" r="2.5" /><circle cx="5" cy="18" r="2.5" /><circle cx="19" cy="18" r="2.5" /><path d="m10.8 7.2-4.6 8.6m7-8.6 4.6 8.6M7.5 18h9" /></>,
  "/dashboard/network": <><rect x="3.5" y="5" width="17" height="13.5" rx="2" /><path d="M7 9h.01M10.5 9h.01M14 9h.01M7 14h10" /></>,
  "/dashboard/hotspot": <><path d="M5 9a10 10 0 0 1 14 0M8 12a6 6 0 0 1 8 0m-5 3a2 2 0 0 1 2 0" /><circle cx="12" cy="18" r=".8" /></>,
  "/dashboard/usage": <><path d="M4 19.5h16" /><path d="M6 16v-4m4 4V7m4 9v-6m4 6V4" /></>,
  "/dashboard/equipment": <><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z" /><path d="m4.5 7.8 7.5 4.3 7.5-4.3M12 12v9" /></>,
  "/dashboard/customers": <><circle cx="9" cy="8" r="3.2" /><path d="M3 20v-1.5a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V20m1-11a3 3 0 0 0 0-6m3 17v-1.5a4 4 0 0 0-2.5-3.7" /></>,
  "/dashboard/work-orders": <><rect x="5" y="4.5" width="14" height="16" rx="2" /><path d="M9 4.5v-1h6v1M8.5 10h7m-7 4h7m-7 4h4" /></>,
  "/dashboard/sites": <><path d="M4 20V6.5L12 3l8 3.5V20" /><path d="M8 9h.01M12 9h.01M16 9h.01M8 13h.01M12 13h.01M16 13h.01M10 20v-3h4v3" /></>,
  "/dashboard/tickets": <><path d="M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z" /><path d="M12 7.5v2m0 3v2m0 2v.01" /></>,
  "/dashboard/messages": <><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-9.5A7.5 7.5 0 0 1 10.5 4H12a8 8 0 0 1 8 7.5Z" /><path d="M7.5 11h9m-9 3h6" /></>,
  "/dashboard/vouchers": <><path d="M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4z" /><path d="m9 14 6-6m-5 .5h.01M14 13.5h.01" /></>,
  "/dashboard/integrations": <><path d="M8 8V5.5a2.5 2.5 0 0 1 5 0V8m3 8h2.5a2.5 2.5 0 0 0 0-5H16" /><path d="M8 16v2.5a2.5 2.5 0 0 0 5 0V16m-5 0H5.5a2.5 2.5 0 0 1 0-5H8" /><rect x="8" y="8" width="8" height="8" rx="2" /></>,
  "/dashboard/settings": <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.2 1-1.5 2.6-1.5-.6a8 8 0 0 1-1.7 1l-.2 1.6h-3l-.2-1.6a8 8 0 0 1-1.7-1l-1.5.6-1.5-2.6 1.2-1a7 7 0 0 1 0-2l-1.2-1 1.5-2.6 1.5.6a8 8 0 0 1 1.7-1l.2-1.6h3l.2 1.6a8 8 0 0 1 1.7 1l1.5-.6 1.5 2.6-1.2 1a7 7 0 0 1 0 2Z" /></>,
  "/dashboard/setup": <><circle cx="12" cy="12" r="8.5" /><path d="m8.5 12 2.3 2.3 4.8-5" /></>,
};

export function NavIcon({ path, className = "" }: { path: string; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {ICONS[path] ?? <><circle cx="12" cy="12" r="8.5" /><path d="M12 8v8m-4-4h8" /></>}
    </svg>
  );
}
