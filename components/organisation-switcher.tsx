"use client";

/**
 * The organisation switcher.
 *
 * WHY IT IS IN THE SHELL RATHER THAN ON A PAGE
 *
 * Because the question "am I in the right organisation?" comes up
 * everywhere. A person who runs two ISPs is looking at Westlands and
 * thinks they are looking at Kisingi, and the number is wrong. The
 * switcher has to be visible from every console page, so it lives in
 * the shell.
 *
 * WHY THE LIST IS FETCHED RATHER THAN PASSED IN
 *
 * The shell is a Server Component's child, and the list changes when
 * the person's memberships change. Fetching it keeps one source of
 * truth — the API — and means the shell does not have to be
 * re-rendered to show a new organisation.
 *
 * WHY A SWITCH RELOADS THE PAGE
 *
 * Because the session carries the organisation, and the whole console is
 * scoped to it. A client-side navigation would keep the old page's
 * data on screen while the new organisation's shell was around, which is
 * exactly the mistake this switcher exists to prevent.
 *
 * THE SWITCHER IS NOT THE ONLY WAY TO SEE YOUR ORGANISATIONS
 *
 * There is a page for that: /organisations. The switcher is a
 * convenience for the person already inside a console; the page is the
 * place you go when you want to see all of them, create another one, or
 * accept an invitation into one. Both are needed: a person with no
 * organisation has no switcher to look at, and a person with five has
 * more than a dropdown should carry.
 */

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

interface Organisation {
  tenantId: string;
  name: string;
  slug: string;
  role: string;
  lastUsedAt: string | null;
  current: boolean;
}

export function OrganisationSwitcher({
  currentName,
  currentRole,
}: {
  currentName: string;
  currentRole: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [organisations, setOrganisations] = useState<Organisation[]>([]);
  const [switching, setSwitching] = useState<string | null>(null);
  const container = useRef<HTMLDivElement>(null);

  // The list is only fetched when there is a reason to believe there is
  // more than one organisation. A person with a single organisation
  // gets a label, not a control that opens onto a list of one.
  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const response = await fetch("/api/auth/organisations", {
          credentials: "same-origin",
        });
        if (!response.ok) return;
        const data = (await response.json()) as {
          organisations?: Organisation[];
        };
        if (cancelled) return;
        setOrganisations(data.organisations ?? []);
      } catch {
        // The switcher is a convenience. A failure to load the list
        // must not break the console.
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  // The list closes when the operator clicks away from it.
  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: MouseEvent) {
      if (
        container.current &&
        !container.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (organisations.length <= 1) {
    // One organisation, or none. The label is enough for the CURRENT one,
    // but the person still needs a way to the list and to creating
    // another — so the dropdown stays, with fewer rows in it.
    return (
      <div className="relative min-w-0" ref={container}>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="flex w-full items-center justify-between gap-2 text-left"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-zinc-50">
              {currentName}
            </span>
            <span className="block text-[12px] text-zinc-500">
              {organisations.length === 1
                ? `${organisations[0]!.role.replace(/_/g, " ")} · 1 organisation`
                : "No organisation yet"}
            </span>
          </span>
          <span className="shrink-0 text-[10px] text-zinc-500">
            {open ? "▲" : "▼"}
          </span>
        </button>

        {open ? (
          <div
            role="listbox"
            className="absolute left-0 top-full z-30 mt-2 w-60 overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/60"
          >
            {organisations.map((organisation) => (
              <div
                key={organisation.tenantId}
                role="option"
                aria-selected
                className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left"
              >
                <span className="min-w-0">
                  <span className="block truncate text-[13px] text-zinc-100">
                    {organisation.name}
                  </span>
                  <span className="block truncate text-[12px] text-zinc-500">
                    {organisation.role.replace(/_/g, " ")}
                  </span>
                </span>
                <span className="shrink-0 text-[11px] text-emerald-400">
                  current
                </span>
              </div>
            ))}

            <div className="border-t border-zinc-800 bg-zinc-900">
              <Link
                href="/organisations"
                className="block px-3 py-2.5 text-[12.5px] text-zinc-300 transition-colors hover:bg-zinc-800/70 hover:text-zinc-50"
              >
                All my organisations
              </Link>
              <Link
                href="/organisations#create"
                className="block border-t border-zinc-800 px-3 py-2.5 text-[12.5px] text-zinc-300 transition-colors hover:bg-zinc-800/70 hover:text-zinc-50"
              >
                Create organisation
              </Link>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  async function switchTo(tenantId: string) {
    setSwitching(tenantId);
    try {
      const response = await fetch("/api/auth/switch-organisation", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId }),
      });

      if (!response.ok) {
        setSwitching(null);
        return;
      }

      // A full reload, because the session AND every cached page in the
      // browser belong to the organisation being left.
      router.refresh();
      window.location.reload();
    } catch {
      setSwitching(null);
    }
  }

  const current =
    organisations.find((organisation) => organisation.current) ??
    organisations[0]!;

  return (
    <div className="relative min-w-0" ref={container}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-zinc-50">
            {current.name}
          </span>
          <span className="block text-[12px] text-zinc-500">
            {organisations.length} organisation
            {organisations.length === 1 ? "" : "s"} ·{" "}
            {(current.role ?? currentRole).replace(/_/g, " ")}
          </span>
        </span>
        <span className="shrink-0 text-[10px] text-zinc-500">
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open ? (
        <div
          role="listbox"
          className="absolute left-0 top-full z-30 mt-2 w-60 overflow-hidden rounded-panel border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/60"
        >
          {organisations.map((organisation) => (
            <button
              key={organisation.tenantId}
              type="button"
              role="option"
              aria-selected={organisation.current}
              disabled={switching !== null}
              onClick={() => {
                if (organisation.current) {
                  setOpen(false);
                  return;
                }
                void switchTo(organisation.tenantId);
              }}
              className={`flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-zinc-800/70 disabled:opacity-50 ${
                organisation.current ? "bg-zinc-800/40" : ""
              }`}
            >
              <span className="min-w-0">
                <span className="block truncate text-[13px] text-zinc-100">
                  {organisation.name}
                </span>
                <span className="block truncate text-[12px] text-zinc-500">
                  {organisation.role.replace(/_/g, " ")}
                  {/* The date is written with an explicit locale AND an
                      explicit timezone, because this component is rendered on
                      the server as well as in the browser. Without them the
                      server writes the date in the server's locale and
                      timezone and the browser rewrites it in the reader's —
                      "11/16/2026" against "16 Nov 2026", or the same date on
                      two different days when the two are on opposite sides
                      of midnight. React then finds that the server's HTML
                      and the client's disagree, and throws the server's
                      copy away and rebuilds the tree. */}
                  {organisation.lastUsedAt
                    ? ` · used ${new Date(
                        organisation.lastUsedAt,
                      ).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        timeZone: "UTC",
                      })}`
                    : ""}
                </span>
              </span>

              {switching === organisation.tenantId ? (
                <span className="shrink-0 text-[11px] text-zinc-400">
                  switching…
                </span>
              ) : organisation.current ? (
                <span className="shrink-0 text-[11px] text-emerald-400">
                  current
                </span>
              ) : null}
            </button>
          ))}

          {/* The two ways out of the dropdown. */}
          <div className="border-t border-zinc-800 bg-zinc-900">
            <Link
              href="/organisations"
              className="block px-3 py-2.5 text-[12.5px] text-zinc-300 transition-colors hover:bg-zinc-800/70 hover:text-zinc-50"
            >
              All my organisations
            </Link>
            <Link
              href="/organisations#create"
              className="block border-t border-zinc-800 px-3 py-2.5 text-[12.5px] text-zinc-300 transition-colors hover:bg-zinc-800/70 hover:text-zinc-50"
            >
              Create organisation
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
