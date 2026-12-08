"use client";

/**
 * The setup guide, following the operator.
 *
 * A new organisation lands on a dashboard that is mostly zeros and does
 * not say what to do about them. The full guide lives at /dashboard/setup,
 * but a page nobody opens is a page that does not exist, so the same
 * four steps float in the corner until they are done or dismissed.
 *
 * It collapses to one pill, remembers being dismissed, and asks for its
 * state after the page has painted — the guide is not worth delaying a
 * page for.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SetupState } from "@/lib/console/setup-state";

const STORAGE_KEY = "tenvik.setupDock";

export function SetupDock() {
  const pathname = usePathname();
  const [hidden, setHidden] = useState(true);
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<SetupState | null>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === "dismissed") return;
    } catch {
      // Private browsing can throw on read; the dock is not worth a crash.
    }
    setHidden(false);

    let cancelled = false;
    fetch("/api/setup/state", { headers: { accept: "application/json" } })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: SetupState | null) => {
        if (cancelled || !body) return;
        setProgress(body);
        // A brand-new organisation gets the guide open, not a closed pill.
        // Once they have done anything, it collapses and waits to be asked.
        if (body.done === 0 && body.act === "router") setOpen(true);
      })
      .catch(() => {
        // No dock if the count cannot be read.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  function dismiss() {
    setHidden(true);
    try {
      window.localStorage.setItem(STORAGE_KEY, "dismissed");
    } catch {
      // The dock still closes for this page.
    }
  }

  // The full guide is already on screen there.
  if (hidden || !progress || pathname === "/dashboard/setup") return null;
  if (progress.act === "done" || progress.completedAt) return null;

  const pct = Math.round((progress.done / Math.max(progress.total, 1)) * 100);

  return (
    <div className="fixed bottom-4 left-4 z-30 print:hidden">
      {open ? (
        <section
          aria-label="Setup guide"
          className="w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900 shadow-console"
        >
          <header className="flex items-start justify-between gap-3 border-b border-zinc-800 px-4 py-3">
            <div>
              <p className="text-[13px] font-semibold text-zinc-100">
                Finish setting up
              </p>
              <p className="mt-0.5 text-[12px] text-zinc-500">
                {progress.done} of {progress.total} done
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Collapse setup guide"
                className="rounded-panel p-1.5 text-zinc-500 transition-colors hover:bg-zinc-800 hover:text-zinc-200"
              >
                <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden>
                  <path
                    d="M2.5 2.5l7 7m0-7l-7 7"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
              <button
                type="button"
                onClick={dismiss}
                aria-label="Hide setup guide"
                className="rounded-panel px-1.5 py-1 text-[11px] text-zinc-600 transition-colors hover:text-zinc-300"
              >
                Hide
              </button>
            </div>
          </header>

          <ol className="divide-y divide-zinc-800/70">
            {progress.steps.map((step) => (
              <li key={step.key}>
                <Link
                  href={step.href}
                  className="flex items-start gap-3 px-4 py-2.5 transition-colors hover:bg-zinc-800/40"
                >
                  <span
                    aria-hidden
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[9px] ${
                      step.done
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                        : "border-zinc-700 text-zinc-600"
                    }`}
                  >
                    {step.done ? "✓" : ""}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-[12.5px] ${
                        step.done ? "text-zinc-500" : "text-zinc-200"
                      }`}
                    >
                      {step.title}
                      {step.optional ? (
                        <span className="ml-1.5 text-[11px] text-zinc-600">
                          optional
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-[11.5px] text-zinc-500">
                      {step.detail}
                    </span>
                  </span>
                  <span aria-hidden className="mt-0.5 text-[11px] text-zinc-600">
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ol>

          <footer className="flex items-center justify-between gap-3 border-t border-zinc-800 px-4 py-2.5">
            <Link
              href="/dashboard/network/guide"
              className="text-[12px] font-medium text-emerald-400 transition-colors hover:text-emerald-300"
            >
              Router setup guide
            </Link>
            <Link
              href="/dashboard/setup"
              className="text-[12px] text-zinc-500 transition-colors hover:text-zinc-300"
            >
              Full guide
            </Link>
          </footer>
        </section>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          className="flex items-center gap-2.5 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-2 shadow-console transition-colors hover:border-emerald-500/40"
        >
          <span
            aria-hidden
            className="grid h-5 w-5 place-items-center rounded-full"
            style={{
              backgroundImage: `conic-gradient(rgb(var(--c-emerald-400)) ${pct}%, transparent ${pct}%)`,
            }}
          >
            <span className="h-3 w-3 rounded-full bg-zinc-900" />
          </span>
          <span className="text-[12px] text-zinc-300">Setup</span>
          <span className="font-mono text-[11px] text-zinc-500 tabular">
            {progress.done}/{progress.total}
          </span>
        </button>
      )}
    </div>
  );
}
