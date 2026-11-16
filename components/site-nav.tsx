"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SiteAuth } from "./site-auth";

/**
 * The site's navigation, including the one a phone actually gets.
 *
 * WHY THIS FILE EXISTS
 *
 * The header used to render its links in a `<nav className="hidden md:flex">`.
 * On a screen narrower than 768px that is not a compact navigation — it is
 * no navigation. A visitor on a phone could reach the logo, "Sign in" and
 * "Get started", and could not reach Pricing, MikroTik or the Quickstart
 * page at all. The three pages the site is built around were unreachable
 * from the header of the device most of these visitors are holding.
 *
 * That is the single worst mobile bug a marketing site can have: not a
 * layout that looks cramped, but a navigation that does not exist.
 *
 * WHAT THE MOBILE MENU DOES, AND WHY EACH PART IS THERE
 *
 *   * It is a real button with `aria-expanded` and `aria-controls`, so a
 *     screen reader announces "menu, collapsed" rather than an unlabelled
 *     graphic.
 *   * It is 44×44 — the smallest reliable touch target — with the icon
 *     inside it, not the icon as the button.
 *   * Escape closes it, because that is what Escape does to a menu and a
 *     keyboard user will try it first.
 *   * The page behind it does not scroll while it is open. A menu you can
 *     scroll the page behind is a menu you can lose.
 *   * Focus returns to the button when it closes, so the next Tab does not
 *     start again from the top of the document.
 *   * Choosing a link closes it. Next's client-side navigation does not
 *     reload the page, so without this the panel would stay open over the
 *     page you just navigated to.
 *
 * The account controls move into the panel on a phone rather than sitting in
 * the header next to the menu button. Two buttons and a menu button in a
 * 64px bar is three things competing for 360 pixels; one of them wins and
 * the other two get squeezed to unreadable.
 */

export interface NavItem {
  href: string;
  label: string;
}

export function SiteNav({
  clerkEnabled,
  items,
}: {
  clerkEnabled: boolean;
  items: NavItem[];
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Escape closes, and the focus goes back where it came from.
  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // The page behind the panel does not scroll.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  // A tap outside the panel closes it — on the backdrop, or anywhere else.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      const panel = panelRef.current;
      const button = buttonRef.current;
      const target = event.target as Node | null;
      if (!target) return;
      if (panel?.contains(target) || button?.contains(target)) return;
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = () => setOpen(false);

  return (
    <>
      {/* ---- Desktop ------------------------------------------------------ */}
      <div className="hidden items-center gap-6 md:flex">
        <nav aria-label="Main" className="flex items-center gap-1">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-lg px-3 py-1.5 text-sm text-ink-muted transition-colors duration-150 hover:bg-paper hover:text-ink"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <SiteAuth enabled={clerkEnabled} />
        </div>
      </div>

      {/* ---- The phone's menu button -------------------------------------- */}
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="site-mobile-menu"
        aria-label={open ? "Close menu" : "Open menu"}
        className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-lg text-ink transition-colors duration-150 hover:bg-paper md:hidden"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          aria-hidden="true"
        >
          {open ? (
            <>
              <path d="M5 5l10 10" />
              <path d="M15 5L5 15" />
            </>
          ) : (
            <>
              <path d="M3 6h14" />
              <path d="M3 10h14" />
              <path d="M3 14h14" />
            </>
          )}
        </svg>
      </button>

      {/* ---- The panel ---------------------------------------------------- */}
      {open && (
        <div className="md:hidden">
          {/*
            The backdrop. It sits under the header (z-50) and covers the page,
            so a tap anywhere outside the panel dismisses it — which is what
            people do instinctively before they find a close button.
          */}
          <div
            className="fixed inset-0 top-16 z-40 bg-ink/20"
            aria-hidden="true"
          />
          {/* The panel is a SHEET, not a hole in the page.
              It slides down over the content, so it has to read as a sheet
              above the page rather than as the page itself: `paper` over
              `bone`, with a shadow and a hairline to lift it.

              It is deliberately OPAQUE, while the header above it is a
              material. Apple's HIG allows a blurred material behind a
              popover that carries significant text — but it depends on a
              luminosity adjustment that keeps the text legible, and the web
              has no equivalent. At 95% opacity a 62px headline still reads
              straight through the menu. The header carries navigation, not
              paragraphs, so it can stay translucent; this cannot. */}
          <div
            ref={panelRef}
            id="site-mobile-menu"
            className="fixed inset-x-0 top-16 z-40 max-h-[calc(100vh-4rem)] overflow-y-auto border-b border-hair bg-paper shadow-lift"
          >
            <nav aria-label="Main" className="px-6 py-3">
              <ul className="divide-y divide-hair">
                {items.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={close}
                      className="flex min-h-[52px] items-center text-[16px] text-ink transition-colors duration-150 active:text-ink-muted"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="flex items-center gap-2 border-t border-hair px-6 py-4">
              <SiteAuth enabled={clerkEnabled} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
