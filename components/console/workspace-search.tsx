"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

type SearchResult = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  href: string;
};

export function WorkspaceSearch() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
      if (event.key === "Escape") {
        setOpen(false);
        inputRef.current?.blur();
      }
    };
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      setSelectedIndex(-1);
      setLoading(false);
      setError(null);
      setSearched(false);
      return;
    }
    if (query.trim().length < 2) {
      setResults([]);
      setSelectedIndex(-1);
      setLoading(false);
      setError(null);
      setSearched(false);
      return;
    }

    setResults([]);
    setSelectedIndex(-1);
    setSearched(false);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setSelectedIndex(-1);
      setError(null);
      setSearched(false);
      try {
        const response = await fetch("/api/search?q=" + encodeURIComponent(query.trim()), {
          credentials: "same-origin",
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
        const data = (await response.json()) as { results?: SearchResult[]; message?: string; error?: string };
        if (!response.ok) {
          throw new Error(data.message ?? (response.status === 401 ? "Your session has expired. Sign in again." : "Search is temporarily unavailable."));
        }
        setResults(data.results ?? []);
        setSelectedIndex(data.results?.length ? 0 : -1);
        setSearched(true);
      } catch (cause) {
        if (!(cause instanceof DOMException && cause.name === "AbortError")) {
          setResults([]);
          setError(cause instanceof Error ? cause.message : "Search is temporarily unavailable.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = results[selectedIndex] ?? results[0];
    if (result) window.location.assign(result.href);
  }

  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!results.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((index) => (index + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((index) => (index <= 0 ? results.length - 1 : index - 1));
    }
  }

  return (
    <div ref={rootRef} className="relative w-full max-w-[560px]">
      <form onSubmit={onSubmit} role="search" className="relative">
        <svg aria-hidden viewBox="0 0 20 20" className="pointer-events-none absolute left-3 top-1/2 h-[16px] w-[16px] -translate-y-1/2 text-zinc-500" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <circle cx="8.8" cy="8.8" r="5.7" />
          <path d="m13 13 4 4" />
        </svg>
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onInputKeyDown}
          role="combobox"
          aria-label="Search this workspace"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-controls="workspace-search-results"
          aria-activedescendant={open && selectedIndex >= 0 ? `workspace-search-option-${selectedIndex}` : undefined}
          aria-expanded={open && Boolean(query.trim())}
          placeholder="Search anything in this workspace…"
          className="h-8 w-full rounded-md border border-zinc-800/80 bg-zinc-900/55 pl-9 pr-14 text-[12px] text-zinc-100 outline-none transition placeholder:text-zinc-500 hover:border-zinc-700 focus:border-zinc-600 focus:bg-zinc-900 focus:ring-2 focus:ring-emerald-400/10"
        />
        <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-zinc-700/80 px-1.5 py-0.5 text-[9px] font-medium text-zinc-500">⌘ K</kbd>
      </form>

      {open && query.trim() ? (
        <div id="workspace-search-results" role="listbox" aria-label="Workspace search results" className="absolute left-0 right-0 top-full z-[60] mt-2 max-h-[min(70vh,480px)] overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-950 p-1.5 shadow-[0_20px_60px_rgba(0,0,0,.55)]">
          {query.trim().length < 2 ? (
            <p className="px-3 py-4 text-center text-[12px] text-zinc-500">Type at least 2 characters to search.</p>
          ) : loading ? (
            <p className="px-3 py-4 text-center text-[12px] text-zinc-500">Searching this workspace…</p>
          ) : error ? (
            <p role="alert" className="px-3 py-4 text-center text-[12px] text-rose-400">{error}</p>
          ) : results.length ? (
            <div className="space-y-0.5">
              {results.map((result, index) => (
                <Link
                  key={result.kind + ":" + result.id}
                  href={result.href}
                  id={`workspace-search-option-${index}`}
                  role="option"
                  aria-selected={selectedIndex === index}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => { setOpen(false); setQuery(""); }}
                  className={`flex items-center gap-3 rounded-md px-3 py-2 text-left transition hover:bg-zinc-900 focus:bg-zinc-900 focus:outline-none ${selectedIndex === index ? "bg-zinc-900" : ""}`}
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-zinc-900 text-[9px] font-semibold uppercase tracking-wide text-zinc-400">{result.kind.slice(0, 2)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-medium text-zinc-100">{result.title}</span>
                    <span className="block truncate text-[10px] text-zinc-500">{result.detail}</span>
                  </span>
                  <span className="shrink-0 text-[9px] uppercase tracking-wide text-zinc-600">{result.kind}</span>
                </Link>
              ))}
            </div>
          ) : searched ? (
            <p className="px-3 py-4 text-center text-[12px] text-zinc-500">No matches found for “{query.trim()}”.</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
