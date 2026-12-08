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
}

const STEPS: Step[] = [
  {
    id: "lan",
    title: "Put the router on the network",
    body: "Connect the MikroTik to your switch and give your computer a cable or Wi-Fi link to the same network. Note the router's address — the default is 192.168.88.1.",
  },
  {
    id: "api",
    title: "Turn on the API",
    body: "Open WinBox, log in, and enable api under IP → Services (port 8728).",
    commands: ["/ip/service/set api disabled=no", "/ip/service/print"],
    note: "The site connector reaches the router over your LAN on 8728. Keep the port closed to the internet.",
  },
  {
    id: "user",
    title: "Make a Tenvik user",
    body: "Do not hand Tenvik your admin login. Create a dedicated user whose group can use the API and write the settings Tenvik manages.",
    commands: [
      "/user/group/add name=tenvik policy=api,read,write,test",
      '/user/add name=tenvik group=tenvik password="choose-a-strong-password"',
      "/user/print",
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

                    {item.commands?.length ? (
                      <div className="mt-3 space-y-2">
                        {item.commands.map((command) => (
                          <div
                            key={command}
                            className="flex items-center justify-between gap-2 overflow-hidden rounded-panel border border-zinc-800 bg-zinc-950"
                          >
                            <pre className="overflow-x-auto px-3 py-2 font-mono text-[11.5px] text-emerald-400">
                              {command}
                            </pre>
                            <button
                              type="button"
                              onClick={() => void copy(command)}
                              aria-label={`Copy command: ${command}`}
                              className="mr-2 shrink-0 rounded px-2 py-1 text-[11px] text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                            >
                              {copied === command ? "Copied" : "Copy"}
                            </button>
                          </div>
                        ))}
                      </div>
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
