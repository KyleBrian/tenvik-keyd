"use client";

/**
 * The theme toggle.
 *
 * WHY THERE IS A TOGGLE AT ALL
 *
 * The console was dark, and the reason it was dark was that a NOC tool at
 * 2am should not be a lamp pointed at the wall. That reason is real — but
 * it is not everybody's day. The people who run an ISP are mostly people,
 * in an office, in daylight, showing the screen to somebody else. A dark
 * screen in a bright room, with text the size of a footnote, is a strained
 * face and a bad showing.
 *
 * So light is the default, and dark is one click away for the night shift.
 *
 * WHY THE CHOICE IS STORED
 *
 * Because the console is a place somebody works in all day. Flipping the
 * theme back and forth is a punishment.
 *
 * WHY IT IS A BUTTON AND NOT A `<select>`
 *
 * A theme picker is a control the operator uses when they first arrive and
 * then never again. It belongs on the edge of the frame, not in the
 * navigation, where it would take up a slot next to real work.
 */

import { useEffect, useState } from "react";

const STORAGE_KEY = "tenvik-theme";

/** What the operator has chosen, or "light" when they have chosen nothing. */
export type Theme = "light" | "dark";

/**
 * Apply a theme to the document.
 *
 * The class goes on the document element rather than on the console's own
 * wrapper, so the choice survives a navigation between the console and the
 * marketing site — and the marketing site, which is light on purpose,
 * keeps its own colours either way.
 */
function apply(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  // The colour scheme is NOT set inline here.
  //
  // The stylesheet already says it — `:root` is light and `.dark` is dark —
  // so writing `style.colorScheme` only duplicated what CSS had already
  // decided. And it did it in the one place that must not be touched: the
  // `<html>` element, which React had already rendered on the server. A
  // mutation there is a changed document, and React reads a changed
  // document as a hydration mismatch — on the pages that hydrate slowest.
  //
  // The class is the whole of the theme now.
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("light");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    const initial: Theme = stored === "dark" ? "dark" : "light";
    setTheme(initial);
    apply(initial);
    setReady(true);
  }, []);

  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    apply(next);
    window.localStorage.setItem(STORAGE_KEY, next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={
        theme === "dark" ? "Use the light theme" : "Use the dark theme"
      }
      title={theme === "dark" ? "Light theme" : "Dark theme"}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-panel border border-zinc-800 bg-zinc-900 text-zinc-400 transition-colors hover:border-emerald-500/60 hover:text-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 ${className}`}
    >
      {/* The sun is what you get, the moon is what you switch to. The icon
          shows the choice, not the current state, so it never has to be
          decoded. */}
      {ready && theme === "dark" ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className="h-4 w-4"
          fill="currentColor"
        >
          <path d="M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 1.6a5.4 5.4 0 1 1 0 10.8 5.4 5.4 0 0 1 0-10.8Z" />
          <path d="M9 1h2v3H9V1Zm0 15h2v3H9v-3ZM1 9h3v2H1V9Zm15 0h3v2h-3V9ZM3.5 4.9l1.4-1.4 2.1 2.1-1.4 1.4-2.1-2.1Zm9.5 9.5 1.4-1.4 2.1 2.1-1.4 1.4-2.1-2.1Zm2.1-10.9 1.4 1.4-2.1 2.1-1.4-1.4 2.1-2.1ZM13 15.4l1.4-1.4 2.1 2.1-1.4 1.4L13 15.4Z" />
        </svg>
      ) : (
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className="h-4 w-4"
          fill="currentColor"
        >
          <path d="M16.3 12.8A6.8 6.8 0 0 1 7.2 3.7a6.9 6.9 0 1 0 9.1 9.1Z" />
        </svg>
      )}
    </button>
  );
}

/**
 * The script that runs before the first paint.
 *
 * Without it, a dark-theme operator sees a white flash on every page load —
 * the page is painted light, and only then does React notice the stored
 * preference and flip it. One line of JavaScript in the document head fixes
 * that, and it is the reason this is a script and not only a React effect.
 */
export const themeScript = `(function(){try{var t=localStorage.getItem("${STORAGE_KEY}");if(t==="dark"){var r=document.documentElement;r.classList.add("dark");}}catch(e){}})();`;
