"use client";

import { useEffect, useRef } from "react";

/**
 * THE LIVING FIBRE BUNDLE.
 *
 * The centre of the landing page. A trunk of fibre that branches the way a
 * nervous system branches — one stem, mirrored limbs, smaller fibres again —
 * with light running along it.
 *
 * WHAT IT IS FOR
 *
 * The old landing page had a photograph of a patch panel and a paragraph
 * about MikroTik. That is a picture of the equipment, not of the thing the
 * equipment does. This is the thing the equipment does: one line out to the
 * street, branching to every subscriber, and data moving along it.
 *
 * The particles are the argument. They run along the fibres at different
 * speeds, and they never stop — which is what an ISP actually sells.
 *
 * HOW IT IS DRAWN
 *
 * Canvas 2D, not WebGL, and not an image. Three reasons:
 *
 *   1. It weighs about 6 KB of JavaScript instead of 300 KB of video, and
 *      the site has a page-weight budget it has to keep.
 *   2. It is crisp on any display, at any size, at any pixel ratio.
 *   3. It can respond — the bundle slows down when the tab is hidden and
 *      stops entirely when the reader has asked for no motion.
 *
 * THE BRANCHES ARE GENERATED, NOT DRAWN
 *
 * A recursive growth function with a seeded random number generator. The
 * seed is fixed, so the bundle is the same shape on every load — a page
 * that draws a different tree each time is a page that looks broken to
 * anyone who visits it twice.
 *
 * THE BILATERAL MIRROR IS THE POINT
 *
 * The left half is grown, and the right half is the left half reflected
 * with a small jitter per branch. Perfect symmetry looks generated; a
 * perfect mirror looks drawn. A little asymmetry reads as a body.
 *
 * COST CONTROL
 *
 *   * The tree is rebuilt only when the canvas resizes.
 *   * The glow is a pre-rendered sprite drawn with `lighter` compositing,
 *     rather than `shadowBlur`, which is the expensive way to do this.
 *   * The loop stops when the canvas scrolls out of view or the tab is
 *     hidden, and it never starts at all under `prefers-reduced-motion`.
 */

interface Point {
  x: number;
  y: number;
}

interface Fibre {
  points: Point[];
  width: number;
  depth: number;
  /** How fast light runs along this fibre. The trunk is the highway. */
  speed: number;
  colour: string;
}

interface Packet {
  fibre: number;
  /** Position along the fibre, 0 at the root and 1 at the tip. */
  at: number;
  speed: number;
  size: number;
  colour: string;
}

/* The palette the bundle runs in. The same four colours as the chips that
   orbit it on the page, so the visual and the labels read as one system. */
const ACCENT = "59, 224, 164";
const BLUE = "91, 157, 255";
const MAGENTA = "255, 107, 168";
const AMBER = "255, 181, 71";

/* A small, fast, deterministic random number generator. It exists so the
   bundle is identical on every load — `Math.random` would redraw a
   different tree each time, and a page that changes shape between visits
   does not feel designed. */
function makeRandom(seed: number) {
  let state = seed >>> 0;
  return function random() {
    // xorshift32
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

/**
 * Grow one side of the bundle.
 *
 * Each call lays down one fibre — a short wandering polyline — and then
 * grows two more from a point partway along it, at an angle, shorter and
 * thinner. The recursion ends when the depth runs out.
 */
function grow(
  origin: Point,
  angle: number,
  length: number,
  width: number,
  depth: number,
  colour: string,
  random: () => number,
  out: Fibre[],
): void {
  const steps = 6;
  const points: Point[] = [origin];
  let current = origin;
  let heading = angle;

  for (let i = 0; i < steps; i++) {
    /* The wander. A fibre that goes dead straight looks drawn; a little
       drift at every joint looks like something that grew. */
    heading += (random() - 0.5) * 0.18;
    current = {
      x: current.x + Math.cos(heading) * (length / steps),
      y: current.y + Math.sin(heading) * (length / steps),
    };
    points.push(current);
  }

  out.push({
    points,
    width,
    depth,
    speed: 0.1 + depth * 0.035,
    colour,
  });

  if (depth <= 0) return;

  /* Where the next fibres leave this one. Not the tip: a nerve leaves the
     middle of the trunk, not its end. */
  const from = points[Math.floor(steps * (0.4 + random() * 0.45))];
  const spread = 0.42 + random() * 0.4;

  for (const side of [-1, 1]) {
    grow(
      from,
      heading + side * spread,
      length * (0.56 + random() * 0.16),
      width * 0.58,
      depth - 1,
      colour,
      random,
      out,
    );
  }
}

/** The whole bundle, in normalised space (roughly -1 … 1 on both axes). */
function buildFibres(): Fibre[] {
  const random = makeRandom(0x7e11);
  const fibres: Fibre[] = [];

  /* THE TRUNK.

     A single line from the bottom of the frame to the top, with a slight
     S in it — a dead vertical line reads as a divider, not as a cable. */
  const trunk: Point[] = [];
  const trunkSteps = 14;
  for (let i = 0; i <= trunkSteps; i++) {
    const t = i / trunkSteps;
    trunk.push({
      x: Math.sin(t * Math.PI * 1.15) * 0.06 + (random() - 0.5) * 0.012,
      y: 1.08 - t * 2.16,
    });
  }
  fibres.push({
    points: trunk,
    width: 0.028,
    depth: 5,
    speed: 0.17,
    colour: ACCENT,
  });

  /* THE LIMBS.

     Grown off the trunk at four heights, fanning outward and mirrored.

     THE FAN, NOT THE CONE.

     The first version of this grew every limb upwards, and it produced a
     cone: all the density in the top half, a bare stem below it, and a
     silhouette that read as a plant rather than as a network.

     A nerve does not do that. It leaves the spine in every direction at
     once, and the shape it makes is a burst rather than a fan. So the
     limbs radiate: the lowest one leaves downwards and outwards, the
     highest one upwards, and the two in between cross the horizontal.

     In canvas coordinates y grows downwards, so the angle that points
     down-left is a smaller number than the one that points up-left. */
  const heights = [0.18, 0.42, 0.64, 0.85];
  const angles = [2.05, 2.5, 2.95, 3.5];
  const left: Fibre[] = [];

  for (let i = 0; i < heights.length; i++) {
    const t = heights[i];
    const anchor = trunk[Math.round(t * trunkSteps)];
    const colour = i % 3 === 0 ? BLUE : i % 3 === 1 ? ACCENT : MAGENTA;

    grow(
      { x: anchor.x - 0.01, y: anchor.y },
      angles[i] + (random() - 0.5) * 0.16,
      0.46,
      0.014,
      3,
      colour,
      random,
      left,
    );
  }

  /* THE MIRROR.

     The right side is the left side reflected, with a small jitter on every
     branch so the two halves are siblings rather than twins. */
  for (const fibre of left) {
    fibres.push({
      ...fibre,
      points: fibre.points.map((point) => ({
        x: -point.x + (random() - 0.5) * 0.03,
        y: point.y + (random() - 0.5) * 0.02,
      })),
      colour: fibre.colour === BLUE ? AMBER : fibre.colour === MAGENTA ? BLUE : fibre.colour,
    });
  }
  fibres.push(...left);

  /* THE CAPS.

     A short fibre off the very top of the trunk — the bundle goes all the
     way up, and it stops because the frame stops, not because it faded. */
  const crown = trunk[trunkSteps];
  grow(
    { x: crown.x, y: crown.y },
    -Math.PI / 2,
    0.24,
    0.008,
    1,
    AMBER,
    random,
    fibres,
  );

  return fibres;
}

/** A soft round glow, drawn once and then stamped. */
function makeGlow(rgb: string, size = 96): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  sprite.width = size;
  sprite.height = size;
  const ctx = sprite.getContext("2d");
  if (!ctx) return sprite;

  const gradient = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2,
  );
  gradient.addColorStop(0, `rgba(${rgb}, 1)`);
  gradient.addColorStop(0.18, `rgba(${rgb}, 0.55)`);
  gradient.addColorStop(0.5, `rgba(${rgb}, 0.12)`);
  gradient.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return sprite;
}

/** Where a point sits along a fibre, at `t` of the way through it. */
function pointAt(fibre: Fibre, t: number): Point {
  const scaled = Math.max(0, Math.min(0.9999, t)) * (fibre.points.length - 1);
  const index = Math.floor(scaled);
  const next = Math.min(index + 1, fibre.points.length - 1);
  const mix = scaled - index;
  const a = fibre.points[index];
  const b = fibre.points[next];
  return { x: a.x + (b.x - a.x) * mix, y: a.y + (b.y - a.y) * mix };
}

export function NetworkCanvas({
  className = "",
  /** How dense the bundle is. The hero uses the full thing; a smaller
      instance elsewhere on the page uses a thinner one. */
  density = 1,
}: {
  className?: string;
  density?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const fibres = buildFibres();

    /* The packets. Each one belongs to a fibre and runs from the root to
       the tip and back again, so the light never arrives anywhere and
       never stops — it is a loop, which is what a network is. */
    const packets: Packet[] = [];
    for (const fibre of fibres) {
      const count = Math.max(
        1,
        Math.round(fibre.depth * 1.6 * density) * (fibre.depth > 3 ? 2 : 1),
      );
      for (let i = 0; i < count; i++) {
        packets.push({
          fibre: fibres.indexOf(fibre),
          at: Math.random(),
          speed: fibre.speed * (0.7 + Math.random() * 0.7),
          size: 2.2 + Math.random() * 2.6 + fibre.depth * 0.5,
          colour: fibre.colour,
        });
      }
    }

    const glows = {
      accent: makeGlow(ACCENT),
      blue: makeGlow(BLUE),
      magenta: makeGlow(MAGENTA),
      amber: makeGlow(AMBER),
    };
    const glowFor = (rgb: string) =>
      rgb === ACCENT
        ? glows.accent
        : rgb === BLUE
          ? glows.blue
          : rgb === MAGENTA
            ? glows.magenta
            : glows.amber;

    let width = 0;
    let height = 0;
    let scale = 1;
    let offsetX = 0;
    let offsetY = 0;
    let frame = 0;
    let lastTime = 0;
    let running = true;
    let visible = true;
    let reduced = false;

    const reducedQuery = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    );
    reduced = Boolean(reducedQuery?.matches);

    function resize() {
      const parent = canvas?.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      canvas!.width = Math.round(width * ratio);
      canvas!.height = Math.round(height * ratio);
      canvas!.style.width = `${width}px`;
      canvas!.style.height = `${height}px`;
      ctx!.setTransform(ratio, 0, 0, ratio, 0, 0);

      /* The bundle is drawn in normalised space and scaled into the
         smallest dimension, so it is never cropped on a wide or a narrow
         frame.

         0.40 rather than something larger: the bundle has to sit inside
         the frame with room around it, because the bottom-left of the
         hero belongs to the headline and the call to action. A visual
         that runs off the edge stops being an object and becomes a
         texture. */
      scale = Math.min(width, height) * 0.24;
      offsetX = width / 2;
      offsetY = height / 2;
    }

    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) observer.observe(canvas.parentElement);
    resize();

    function draw(time: number) {
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);

      const seconds = time / 1000;

      /* The breathing. The whole bundle inhales very slightly, which is
         the difference between a picture of a network and something that
         is switched on. */
      const breath = 1 + Math.sin(seconds * 0.42) * 0.014;
      const sway = Math.sin(seconds * 0.27) * 0.006;

      ctx.save();
      ctx.translate(offsetX, offsetY);
      ctx.rotate(sway);
      ctx.scale(breath, breath);

      const toX = (x: number) => x * scale;
      const toY = (y: number) => y * scale;

      /* THE FIBRES.

         Two passes: a wide, almost transparent halo, and a thin bright
         core. The halo is the fibre catching the light; the core is the
         glass. */
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (const fibre of fibres) {
        if (fibre.points.length < 2) continue;
        const fade = 0.1 + (5 - fibre.depth) * 0.055;

        ctx.beginPath();
        ctx.moveTo(toX(fibre.points[0].x), toY(fibre.points[0].y));
        for (let i = 1; i < fibre.points.length; i++) {
          ctx.lineTo(toX(fibre.points[i].x), toY(fibre.points[i].y));
        }

        ctx.strokeStyle = `rgba(${fibre.colour}, ${fade * 0.22})`;
        ctx.lineWidth = fibre.width * scale * 2.6;
        ctx.stroke();

        ctx.strokeStyle = `rgba(${fibre.colour}, ${fade * 0.9})`;
        ctx.lineWidth = Math.max(0.6, fibre.width * scale);
        ctx.stroke();
      }

      /* THE NODES.

         A pulse at every branch point. They are the only part of the
         drawing that is not a line, which is what makes them read as
         places where something is happening. */
      for (const fibre of fibres) {
        if (fibre.depth > 3) continue;
        const tip = fibre.points[fibre.points.length - 1];
        const pulse = 0.5 + 0.5 * Math.sin(seconds * 1.4 + fibre.depth * 1.9);
        ctx.beginPath();
        ctx.arc(toX(tip.x), toY(tip.y), (1.6 + pulse * 1.8) * (scale / 300), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${fibre.colour}, ${0.25 + pulse * 0.45})`;
        ctx.fill();
      }

      ctx.restore();

      /* THE PACKETS.

         Drawn last, with `lighter`, so they add light rather than paint
         over the fibres. This is the whole trick of the visual: the
         packets are brighter than the thing they are travelling on, which
         is what makes them read as speed. */
      ctx.globalCompositeOperation = "lighter";
      for (const packet of packets) {
        const fibre = fibres[packet.fibre];
        if (!fibre) continue;
        const position = pointAt(fibre, packet.at);
        const x = offsetX + position.x * scale * breath + sway * offsetY;
        const y = offsetY + position.y * scale * breath;

        const sprite = glowFor(packet.colour);
        const halo = packet.size * 7;
        ctx.globalAlpha = 0.85;
        ctx.drawImage(sprite, x - halo / 2, y - halo / 2, halo, halo);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      /* THE CORE.

         A small bright dot at the heart of each packet, on top of its
         halo, so the fastest ones read as points of light rather than
         smudges. */
      ctx.globalCompositeOperation = "lighter";
      for (const packet of packets) {
        const fibre = fibres[packet.fibre];
        if (!fibre) continue;
        const position = pointAt(fibre, packet.at);
        const x = offsetX + position.x * scale * breath + sway * offsetY;
        const y = offsetY + position.y * scale * breath;
        ctx.beginPath();
        ctx.arc(x, y, packet.size * 0.42, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,255,255,0.92)`;
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
    }

    function loop(time: number) {
      if (!running) return;
      frame = requestAnimationFrame(loop);
      if (!visible) return;

      if (!reduced) {
        /* The frame's own elapsed time, not the clock's. A packet's
           position has to advance by how long the last frame took, or the
           whole bundle leaps forward every time the tab is backgrounded
           and comes back. */
        const elapsed = lastTime === 0 ? 0 : (time - lastTime) / 1000;
        lastTime = time;
        for (const packet of packets) {
          packet.at += packet.speed * elapsed;
          if (packet.at > 1) packet.at -= 1;
        }
      }
      draw(time);
    }

    /* The reduced-motion path: one frame, drawn, and then nothing. The
       bundle is still there and still complete — it simply does not
       move, and it does not use the CPU. */
    if (reduced) {
      draw(0);
    } else {
      frame = requestAnimationFrame(loop);
    }

    /* Stop when the tab is hidden. A hidden tab is the single biggest
       waste of animation budget on the web. */
    function onVisibility() {
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(frame);
        lastTime = 0;
      } else if (!reduced) {
        running = true;
        lastTime = 0;
        frame = requestAnimationFrame(loop);
      }
    }
    document.addEventListener("visibilitychange", onVisibility);

    /* Stop when the canvas scrolls out of view. */
    const visibility = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) visible = entry.isIntersecting;
      },
      { threshold: 0 },
    );
    visibility.observe(canvas);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      visibility.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [density]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      role="img"
      aria-label="An animated bundle of fibre branching out to subscribers, with light running along it."
    />
  );
}
