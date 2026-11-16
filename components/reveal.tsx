"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Reveal: the site's one motion primitive.
 *
 * WHY THIS EXISTS
 *
 * The marketing pages had 84 `transition-*` classes and not a single
 * `@keyframes`. Every hover state faded politely and every section arrived
 * on screen by simply being there — no arrival, no rhythm, no sense of a
 * page composing itself as you read down it. On a phone, where a section
 * occupies the whole viewport, that reads as a wall of content appearing at
 * once.
 *
 * THE FOUR RULES THIS FOLLOWS
 *
 * 1. CONTENT IS NEVER HIDDEN BY ANIMATION.
 *    The hidden state is applied in CSS and removed by CSS. If JavaScript
 *    never runs, a `<noscript>` rule in the root layout forces every revealed
 *    block visible. A site that shows nothing when a script fails is worse
 *    than a site with no animation, and this is the bug that bites when
 *    somebody adds a strict CSP later.
 *
 * 2. MOTION IS A PREFERENCE, NOT A DECORATION.
 *    `prefers-reduced-motion: reduce` turns the transition off and the block
 *    is visible immediately. The observer is not even created — a reader who
 *    asked their machine to stop animating should not have their scroll
 *    watched either.
 *
 * 3. IT ANIMATES ONCE.
 *    The observer disconnects on the first intersection. Content that fades
 *    out when you scroll back up is a gimmick and makes re-reading harder.
 *
 * 4. IT ANIMATES A SMALL DISTANCE.
 *    14px and a fade. Anything larger fights the fixed header on a short
 *    phone screen and reads as a slideshow rather than a page.
 *
 * WHY `data-visible` AND NOT A CLASS
 *
 * Because a class toggle and a data attribute do the same job, and the data
 * attribute makes the initial state legible in the rendered HTML — you can
 * see what the server sent by looking at the response, which is how the
 * noscript fallback was verified.
 */

export function Reveal({
  children,
  /** Stagger, in milliseconds. Capped below, because a long chain feels broken. */
  delay = 0,
  className = "",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    // No observer (an old browser, or a test environment without one) means
    // show it. Failing open is the only safe direction here.
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }

    // The reader asked for no motion: show it, and do not watch the scroll.
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (query?.matches) {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            return;
          }
        }
      },
      // The bottom margin means a block reveals slightly before its top edge
      // reaches the fold, so it is already settled by the time it is read.
      { rootMargin: "0px 0px -6% 0px", threshold: 0.02 },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      data-reveal=""
      data-visible={visible ? "true" : "false"}
      // A stagger is a courtesy, not a queue. Five hundred milliseconds of
      // waiting to read a paragraph is a delay, so it is clamped.
      style={delay > 0 ? { transitionDelay: `${Math.min(delay, 240)}ms` } : undefined}
      className={className}
    >
      {children}
    </div>
  );
}

/**
 * A row of blocks that arrive one after another.
 *
 * Used for card grids, where revealing the grid as one rectangle looks like a
 * panel loading and revealing the cards in sequence looks like a list being
 * made. The step is small on purpose; see the clamp in Reveal.
 */
export function RevealRow({
  children,
  step = 60,
  className = "",
}: {
  children: React.ReactNode[];
  step?: number;
  className?: string;
}) {
  return (
    <>
      {children.map((child, index) => (
        <Reveal key={index} delay={index * step} className={className}>
          {child}
        </Reveal>
      ))}
    </>
  );
}
