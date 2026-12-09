"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui";

/**
 * The router setup guide.
 *
 * A lesson path, not a manual. One step on screen at a time, the thing to
 * do on the MikroTik, the exact command to type, and a tick when it is
 * done. The two steps the platform can see for itself (a registered
 * router, a reporting connector) are ticked by observation, not by a tap,
 * so the path never claims more than the platform knows.
 *
 * Progress is kept per organisation in local storage, so closing the tab
 * does not reset the lesson.
 */

interface Step {
  id: string;
  title: string;
  body: string;
  commands?: string[];
  note?: string;
  href?: string;
  hrefLabel?: string;
  /** The whole step as one block: copy it once and paste it into the terminal. */
  bulk?: { label: string; lines: string[] };
}

const STEPS: Step[] = [
  {
    id: "lan",
    title: "Put the router on the network",
    body: "Connect the MikroTik to your switch and give your computer a cable or Wi-Fi link to the same network. Note the router's address — the default is 192.168.88.1.",
  },
  {
    id: "secure",
    title: "Lock the router down",
    body: "A new MikroTik has default services open and a blank or printed password. Close the doors you do not use, and set a real admin password before the box meets the internet.",
    commands: [
      '/user set admin password="choose-a-long-password"',
      "/ip service disable telnet,ftp,www,api-ssl",
      "/ip service set winbox address=192.168.88.0/24",
      "/ip service set api address=192.168.88.0/24",
      "/ip service print",
    ],
    note: "WinBox and the API are limited to your own LAN. If your LAN is not 192.168.88.0/24, use your own range. Keep SSH on if you use it; it is not in the disable list.",
  },
  {
    id: "api",
    title: "Turn on the API",
    body: "The API is how Tenvik reads and writes the router. It is off on a new device.",
    commands: ["/ip service set api disabled=no", "/ip service print"],
    note: "The site connector reaches the router over your LAN on 8728. The address limit in the step before keeps it off the internet.",
  },
  {
    id: "user",
    title: "Make a Tenvik user",
    body: "Do not hand Tenvik your admin login. Create a dedicated user whose group can use the API and write the settings Tenvik manages.",
    commands: [
      "/user group add name=tenvik policy=api,read,write,test",
      '/user add name=tenvik group=tenvik password="choose-a-strong-password"',
      "/user print",
    ],
    note: "Keep this password with you — you will type it once in Tenvik and it is stored encrypted.",
  },
  {
    id: "adopt",
    title: "Add the router to Tenvik",
    body: "Find the MikroTik on the network page and adopt it into a site. Adoption is the step that gives Tenvik its own record of the box.",
    href: "/dashboard/network",
    hrefLabel: "Find and adopt the router",
  },
  {
    id: "connector",
    title: "Enrol the site connector",
    body: "The Windows connector runs inside your LAN and keeps an outbound HTTPS link, so RouterOS never has to face the internet. Enrol it with the one-time code on the network page.",
    href: "/dashboard/network",
    hrefLabel: "Create a setup code",
  },
  {
    id: "profiles",
    title: "Create the profiles, and lock them",
    body: "A profile is one row that every customer on a package points at, so a price or speed change is one edit. Tenvik writes a PPP profile and a HotSpot user profile for every plan when you press Apply. If you would rather do it yourself first, this is the same shape, on a 10 Mbps package for one day:",
    bulk: {
      label: "Copy the profile block",
      lines: [
        '# 10 Mbps package, one device, one day',
        '/ppp profile add name="10Mbps-1D" rate-limit=10M/10M only-one=yes comment="Tenvik 10Mbps 1 day"',
        '/ip hotspot user profile add name="10Mbps-1D" rate-limit=10M/10M shared-users=1 session-timeout=1d comment="Tenvik 10Mbps 1 day"',
        '# lock it down: one login per profile, and a 4 hour idle timeout',
        '/ppp profile set [find name="10Mbps-1D"] only-one=yes idle-timeout=4h',
        '/ip hotspot user profile set [find name="10Mbps-1D"] shared-users=1',
        '# read both back',
        '/ppp profile print where name="10Mbps-1D"',
        '/ip hotspot user profile print where name="10Mbps-1D"',
      ],
    },
    note: "The rate is upload/download in kbps or M for megabits, from the customer's side. shared-users=1 stops one code from feeding a whole building. session-timeout is how long one login lasts; Tenvik sets it from the package validity.",
  },
  {
    id: "bridge",
    title: "Isolate customer traffic on its own bridge",
    body: "Customer traffic must never share the bridge that carries your management address. Put ports 2, 3 and 4 into a dedicated bridge for customers, and leave port 1 on the management bridge. Then both PPPoE and HotSpot run on the customer bridge, so any customer port works for either service.",
    bulk: {
      label: "Copy bridge isolation",
      lines: [
        '# Create a bridge for customer traffic',
        '/interface bridge add name=bridge-hotspot',
        '# Move customer ports out of the management bridge',
        '/interface bridge port remove [find interface=ether2]',
        '/interface bridge port remove [find interface=ether3]',
        '/interface bridge port remove [find interface=ether4]',
        '# Add them to the customer bridge',
        '/interface bridge port add bridge=bridge-hotspot interface=ether2',
        '/interface bridge port add bridge=bridge-hotspot interface=ether3',
        '/interface bridge port add bridge=bridge-hotspot interface=ether4',
        '# Confirm the result',
        '/interface bridge port print',
      ],
    },
    note: "Port 1 stays on bridgeLocal (or your management bridge) for your own access. Ports 2, 3 and 4 all carry both PPPoE and HotSpot once they are on bridge-hotspot. Do not put a customer port back on the management bridge.",
  },
  {
    id: "modes",
    title: "Turn on PPPoE, HotSpot, or both",
    body: "One router can serve cable customers on PPPoE and walk-in customers on HotSpot at the same time, on the same customer bridge. Any port on bridge-hotspot carries both services. Run the block for each one you sell.",
    bulk: {
      label: "Copy PPPoE + HotSpot setup",
      lines: [
        '# PPPoE server for fixed-line customers (on the customer bridge)',
        '/ip pool add name=pppoe-pool ranges=10.10.0.10-10.10.0.254',
        '/ppp profile add name=pppoe-default local-address=10.10.0.1 remote-address=pppoe-pool dns-server=1.1.1.1,8.8.8.8',
        '/interface pppoe-server server add service-name=tenvik interface=bridge-hotspot default-profile=pppoe-default authentication=pap,chap,mschap2 disabled=no',
        '# HotSpot server for walk-in customers (on the same customer bridge)',
        '/ip address add address=10.20.0.1/24 interface=bridge-hotspot',
        '/ip pool add name=hotspot-pool ranges=10.20.0.10-10.20.0.254',
        '/ip dhcp-server add name=tenvik-hotspot-dhcp interface=bridge-hotspot address-pool=hotspot-pool disabled=no',
        '/ip dhcp-server network add address=10.20.0.0/24 gateway=10.20.0.1 dns-server=10.20.0.1',
        '/ip hotspot profile add name=tenvik-hotspot hotspot-address=10.20.0.1 dns-name=wifi.local',
        '/ip hotspot add name=tenvik-hotspot interface=bridge-hotspot address-pool=hotspot-pool profile=tenvik-hotspot disabled=no',
        '# point the HotSpot at your Tenvik portal',
        '/ip hotspot walled-garden add dst-host=<your-tenvik-host>',
      ],
    },
    note: "The DHCP server is required: the /ip hotspot add command does not create one, and without it a customer never gets an address and the captive portal never appears. Use your own ranges and the customer bridge. The last line is the walled garden: it lets a customer who is not signed in reach the portal, and nothing else. The Hotspot portal page in the console writes this for you on Apply.",
  },
  {
    id: "wifi",
    title: "Disable the MikroTik Wi-Fi radio (for low-RAM routers)",
    body: "On routers with 32 MB of RAM, running the Wi-Fi access point and the hotspot at the same time can crash the router. Disable the radio and let the connected access points broadcast the hotspot instead. This step is optional on routers with more RAM.",
    commands: [
      '/interface wireless set wlan1 disabled=yes',
      '/caps-man manager set enabled=no',
      '/interface wireless print',
    ],
    note: "Connected access points and TP-Link devices in bridge mode will broadcast the hotspot on the customer bridge. The MikroTik itself should not broadcast anything.",
  },
  {
    id: "firewall",
    title: "Set up the firewall and NAT",
    body: "A fresh MikroTik lets everything through. Close the doors you do not need and add NAT so customer traffic can reach the internet.",
    bulk: {
      label: "Copy firewall and NAT",
      lines: [
        "# Allow established connections",
        "/ip firewall filter add chain=forward action=accept connection-state=established,related comment=\"allow established\"",
        "# Drop invalid connections",
        "/ip firewall filter add chain=forward action=drop connection-state=invalid comment=\"drop invalid\"",
        "# Allow customer traffic to the internet",
        "/ip firewall filter add chain=forward action=accept in-interface=bridge-hotspot comment=\"customer to internet\"",
        "# Drop everything else from customers",
        "/ip firewall filter add chain=forward action=drop in-interface=bridge-hotspot comment=\"drop customer other\"",
        "# NAT for customer traffic",
        "/ip firewall nat add chain=srcnat action=masquerade out-interface=ether1 comment=\"customer NAT\"",
        "# Confirm",
        "/ip firewall filter print",
        "/ip firewall nat print",
      ],
    },
    note: "Change ether1 to your uplink interface if you use a different port or SFP. The masquerade rule sends customer traffic out through your internet link.",
  },
  {
    id: "monitoring",
    title: "Set up monitoring",
    body: "Confirm the router is reporting. Check that the connector is online and that traffic counters are moving.",
    commands: [
      "/system resource print",
      "/interface monitor-traffic interface=bridge-hotspot once",
      "/ip hotspot active print",
      "/ppp active print",
    ],
    note: "These commands show CPU, memory, traffic on the customer bridge, active hotspot users and active PPPoE sessions. Use them to confirm the setup is working.",
  },
  {
    id: "wire",
    title: "Let Tenvik finish the wiring",
    body: "Once the router is adopted and the connector is reporting, press Apply. Tenvik writes the RADIUS client, the PPPoE and hotspot profiles, the CoA listener and the fair-use queues, then reads each one back and tells you what took.",
    href: "/dashboard/network",
    hrefLabel: "Apply and verify",
  },
  {
    id: "accounts",
    title: "Create accounts and manage users",
    body: "Everything after this happens here. Add subscribers and Tenvik writes their PPPoE secret or hotspot user onto the router before the form closes. Change a plan, suspend someone, or redial their session and the router follows.",
    href: "/dashboard/subscribers/new",
    hrefLabel: "Add your first subscriber",
  },
];

/** Steps the platform can observe for itself, rather than trust a tap. */
const OBSERVED: Record<string, "router" | "connector"> = {
  adopt: "router",
  connector: "connector",
};

/** Read the saved lesson progress. Anything that is not a string array is dropped. */
function savedSteps(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

export function RouterSetupGuide({
  storageKey,
  routerCount,
  connectorOnline,
}: {
  storageKey: string;
  routerCount: number;
  connectorOnline: boolean;
}) {
  const [completed, setCompleted] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [current, setCurrent] = useState(0);
  const [copied, setCopied] = useState<string | null>(null);

  const observedIds = useMemo(() => {
    const ids: string[] = [];
    if (routerCount > 0) ids.push("adopt");
    if (connectorOnline) ids.push("connector");
    return new Set(ids);
  }, [routerCount, connectorOnline]);

  const doneIds = useMemo(
    () => new Set([...completed, ...observedIds]),
    [completed, observedIds],
  );

  useEffect(() => {
    const saved = savedSteps(storageKey);
    setCompleted(saved);
    const done = new Set([...saved, ...observedIds]);
    const firstOpen =
      STEPS.findIndex((step) => !done.has(step.id));
    if (firstOpen !== -1) setCurrent(firstOpen);
    setLoaded(true);
    // Run once per storage key; a change of observation must not jump the
    // reader out of the step they are on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  function persist(next: string[]) {
    setCompleted(next);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Progress just will not survive a reload.
    }
  }

  function markDone(step: Step, done: boolean) {
    const next = done
      ? [...new Set([...completed, step.id])]
      : completed.filter((id) => id !== step.id);
    persist(next);
    if (!done) return;
    // Use the state we just wrote, not the render's stale copy.
    const doneAfter = new Set([...next, ...observedIds]);
    const index = STEPS.findIndex((item) => item.id === step.id);
    const nextOpen = STEPS.findIndex(
      (item, i) => i > index && !doneAfter.has(item.id),
    );
    if (nextOpen !== -1) setCurrent(nextOpen);
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // Clipboard may be blocked; the text is still selectable.
    }
  }

  const doneCount = STEPS.filter((step) => doneIds.has(step.id)).length;
  const allDone = doneCount === STEPS.length;

  if (!loaded) {
    return <p className="text-xs text-zinc-500">Loading the guide…</p>;
  }

  return (
    <div className="mx-auto max-w-2xl">
      {/* Progress. One bar, the count in words, and the lesson path below. */}
      <div className="mb-6">
        <div className="flex items-baseline justify-between">
          <p className="text-[13px] text-zinc-400">
            {allDone ? "Setup complete" : `Step ${current + 1} of ${STEPS.length}`}
          </p>
          <p className="font-mono text-[12px] text-zinc-500">
            {doneCount}/{STEPS.length} done
          </p>
        </div>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={0}
          aria-valuemax={STEPS.length}
          aria-valuenow={doneCount}
          className="mt-2 flex gap-1"
        >
          {STEPS.map((item, index) => (
            <span
              key={item.id}
              aria-hidden
              className={`h-1.5 flex-1 rounded-full transition-colors ${
                doneIds.has(item.id)
                  ? "bg-emerald-500"
                  : index === current
                    ? "bg-amber-400"
                    : "bg-zinc-800"
              }`}
            />
          ))}
        </div>
      </div>

      {/* The path: a node per step, the current one open. */}
      <div className="relative">
        <span
          aria-hidden
          className="absolute bottom-5 left-[15px] top-5 w-px bg-zinc-800"
        />
        <ol className="relative space-y-1">
          {STEPS.map((item, index) => {
            const done = doneIds.has(item.id);
            const open = index === current;
            const observed = OBSERVED[item.id];
            return (
              <li key={item.id}>
                <div
                  className={`flex items-start gap-3 rounded-panel border p-4 transition-colors ${
                    open ? "border-emerald-500/30 bg-zinc-900" : "border-transparent"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setCurrent(index)}
                    aria-label={`Step ${index + 1}: ${item.title}${done ? " (done)" : ""}`}
                    className={`relative z-10 mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border font-mono text-[12px] transition-colors ${
                      done
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                        : open
                          ? "border-amber-400/60 bg-zinc-950 text-amber-400"
                          : "border-zinc-700 bg-zinc-950 text-zinc-600"
                    }`}
                  >
                    {done ? "✓" : index + 1}
                  </button>

                  <button
                    type="button"
                    onClick={() => setCurrent(index)}
                    aria-current={open ? "step" : undefined}
                    aria-expanded={open}
                    aria-controls={`step-${item.id}-body`}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span
                      className={`block text-[15px] font-semibold ${
                        open ? "text-zinc-100" : "text-zinc-400"
                      }`}
                    >
                      {item.title}
                    </span>
                    {!open && (
                      <span className="mt-0.5 block truncate text-[12px] text-zinc-600">
                        {done ? "done" : "not yet"}
                      </span>
                    )}
                  </button>
                </div>

                {open && (
                  <div
                    id={`step-${item.id}-body`}
                    className="pb-3 pl-[3.25rem] pr-1"
                  >
                    <p className="text-[13px] leading-6 text-zinc-400">{item.body}</p>

                    {item.bulk ? (
                      <Terminal
                        lines={item.bulk.lines}
                        copyLabel={item.bulk.label}
                        copied={copied}
                        onCopy={copy}
                      />
                    ) : null}

                    {item.commands?.length ? (
                      <Terminal
                        lines={item.commands}
                        copied={copied}
                        onCopy={copy}
                      />
                    ) : null}

                    {item.note && (
                      <p className="mt-3 text-[12px] leading-5 text-zinc-500">
                        {item.note}
                      </p>
                    )}

                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      {item.href && (
                        <Link
                          href={item.href}
                          className="text-[13px] font-medium text-emerald-400 hover:text-emerald-300"
                        >
                          {item.hrefLabel ?? "Open"} →
                        </Link>
                      )}
                      {observed && done ? (
                        <span className="text-[12.5px] text-emerald-400">
                          Detected automatically
                        </span>
                      ) : done ? (
                        <button
                          type="button"
                          onClick={() => markDone(item, false)}
                          className="text-[12.5px] text-zinc-500 hover:text-zinc-300"
                        >
                          Mark not done
                        </button>
                      ) : (
                        <Button
                          variant="secondary"
                          onClick={() => markDone(item, true)}
                        >
                          Mark done
                        </Button>
                      )}
                      {index < STEPS.length - 1 && (
                        <button
                          type="button"
                          onClick={() => setCurrent(index + 1)}
                          className="text-[12.5px] text-zinc-500 hover:text-zinc-300"
                        >
                          Next step →
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {allDone && (
        <div className="mt-6 rounded-panel border border-emerald-500/30 bg-emerald-500/5 p-4">
          <p className="text-[15px] font-semibold text-emerald-300">
            That is the setup done.
          </p>
          <p className="mt-1 text-[13px] leading-6 text-zinc-400">
            Tenvik now reads the router and writes accounts to it. Manage everything from the
            console: subscribers, plans, suspensions and redials.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <Link
              href="/dashboard/subscribers/new"
              className="rounded-panel bg-emerald-500 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-emerald-600"
            >
              Add a subscriber
            </Link>
            <Link
              href="/dashboard/access"
              className="text-[13px] text-zinc-400 hover:text-emerald-400"
            >
              Router accounts →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.6" stroke="currentColor" strokeWidth="1.3" />
      <path d="M10.5 3.6A1.6 1.6 0 0 0 9 2.5H4.1A1.6 1.6 0 0 0 2.5 4.1V9c0 .6.5 1.1 1.1 1.1" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

/**
 * A command block that looks like the thing it is copied into.
 *
 * A list of grey rows reads as prose. A terminal panel with a title bar and
 * a prompt reads as "paste this here", which is the whole job of the step.
 * Each line has its copy control at the end of the prompt, and a block that
 * is meant to be pasted whole has one button for all of it.
 */
function Terminal({
  lines,
  copied,
  onCopy,
  copyLabel = "Copy all",
}: {
  lines: string[];
  copied: string | null;
  onCopy: (text: string) => void | Promise<void>;
  copyLabel?: string;
}) {
  const all = lines.join("\n");
  const [allCopied, setAllCopied] = useState(false);

  return (
    <div className="mt-3 overflow-hidden rounded-panel border border-zinc-800 bg-zinc-950 shadow-console">
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
        <div className="flex items-center gap-1.5">
          <span aria-hidden className="h-2 w-2 rounded-full bg-rose-500/70" />
          <span aria-hidden className="h-2 w-2 rounded-full bg-amber-500/70" />
          <span aria-hidden className="h-2 w-2 rounded-full bg-emerald-500/70" />
          <span className="ml-2 font-mono text-[10.5px] uppercase tracking-[.14em] text-zinc-500">
            RouterOS terminal
          </span>
        </div>
        {lines.length > 1 && (
          <button
            type="button"
            onClick={() => {
              void onCopy(all);
              setAllCopied(true);
              window.setTimeout(() => setAllCopied(false), 1600);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-emerald-500/50 hover:text-emerald-400"
          >
            <CopyIcon />
            {allCopied || copied === all ? "Copied" : copyLabel}
          </button>
        )}
      </div>

      <ul className="divide-y divide-white/[.04]">
        {lines.map((line, index) => {
          if (line.trim().startsWith("#")) {
            return (
              <li key={`${index}-${line}`} className="px-3 py-1.5 font-mono text-[11.5px] text-zinc-600">
                {line}
              </li>
            );
          }
          return (
            <li key={`${index}-${line}`} className="group flex items-center gap-2 px-3 py-2">
              <span aria-hidden className="shrink-0 select-none font-mono text-[11.5px] text-zinc-600">$</span>
              <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-[11.5px] leading-relaxed text-emerald-400">
                {line}
              </pre>
              <button
                type="button"
                onClick={() => void onCopy(line)}
                aria-label={`Copy command: ${line}`}
                title={copied === line ? "Copied" : "Copy"}
                className="shrink-0 rounded-md p-1.5 text-zinc-600 opacity-70 transition hover:bg-zinc-800 hover:text-emerald-400 group-hover:opacity-100"
              >
                {copied === line ? <span className="text-[10px]">✓</span> : <CopyIcon />}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
