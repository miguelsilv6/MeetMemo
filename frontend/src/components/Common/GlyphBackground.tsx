import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { glowIntensity, layoutWords, randomWord, waveIntensity } from './glyphField';
import type { GlyphWord } from './glyphField';

interface GlyphBackgroundProps {
  /** Colour of the words (defaults to the CSS variable --mm-glyph, else the text colour). */
  color?: string;
  /** Word size in pixels. */
  fontSize?: number;
  /** Whether the pointer and clicks light the words. */
  interactive?: boolean;
  className?: string;
  children?: ReactNode;
}

interface Glow {
  x: number;
  y: number;
  radius: number;
  phase: number;
}

const DRIFT = 30; // px/s, towards the bottom left
const TRAIL_SECONDS = 1;
const MAX_ALPHA = 0.55;

/**
 * A field of Portuguese words, invisible until light reaches them: soft glows
 * drift across it, the pointer leaves a trail and a click sends two waves out.
 * Drawn on a canvas behind the children; it pauses off screen or in a hidden
 * tab, and holds still with reduced motion.
 */
export default function GlyphBackground({
  color,
  fontSize = 12,
  interactive = true,
  className = '',
  children,
}: GlyphBackgroundProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!root || !canvas || !ctx) return undefined;

    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const live = interactive && !still;
    let width = 0;
    let height = 0;
    let words: GlyphWord[] = [];
    let glows: Glow[] = [];
    const trail: { x: number; y: number; t: number }[] = [];
    const waves: { x: number; y: number; t: number; strength: number }[] = [];
    let frame = 0;
    let visible = true;
    let lastSwap = 0;

    const resize = () => {
      const rect = root.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      words = layoutWords(width, height, fontSize);
      const count = Math.max(3, Math.round((width * height) / 90000));
      glows = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: 110 + Math.random() * 120,
        phase: Math.random() * Math.PI * 2,
      }));
    };

    const draw = (now: number) => {
      const seconds = now / 1000;
      ctx.clearRect(0, 0, width, height);
      ctx.font = `${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      const style = getComputedStyle(root);
      ctx.fillStyle = color || style.getPropertyValue('--mm-glyph').trim() || style.color;

      // Glows drift down-left and wrap around, changing size as they go.
      const lit = glows.map((g) => {
        const travel = still ? 0 : seconds * DRIFT;
        const wrapW = width + 2 * g.radius;
        const wrapH = height + 2 * g.radius;
        return {
          x: ((((g.x - travel + g.radius) % wrapW) + wrapW) % wrapW) - g.radius,
          y: ((((g.y + travel + g.radius) % wrapH) + wrapH) % wrapH) - g.radius,
          radius: g.radius * (still ? 1 : 0.85 + 0.15 * Math.sin(seconds * 0.6 + g.phase)),
        };
      });
      while (trail.length && seconds - trail[0].t > TRAIL_SECONDS) trail.shift();
      while (waves.length && seconds - waves[0].t > 4) waves.shift();

      for (const word of words) {
        const cx = word.x + (word.text.length * fontSize * 0.6) / 2;
        const cy = word.y - fontSize / 3;
        let light = 0;
        for (const g of lit) light += 0.6 * glowIntensity(Math.hypot(cx - g.x, cy - g.y), g.radius);
        for (const p of trail) {
          const fade = 1 - (seconds - p.t) / TRAIL_SECONDS;
          light += 0.5 * fade * glowIntensity(Math.hypot(cx - p.x, cy - p.y), 90);
        }
        for (const w of waves) {
          light += w.strength * waveIntensity(Math.hypot(cx - w.x, cy - w.y), seconds - w.t);
        }
        if (light < 0.03) continue;
        ctx.globalAlpha = Math.min(MAX_ALPHA, light * MAX_ALPHA);
        ctx.fillText(word.text, word.x, word.y);
      }
      ctx.globalAlpha = 1;

      // Now and then a word changes.
      if (!still && now - lastSwap > 120 && words.length) {
        lastSwap = now;
        const word = words[Math.floor(Math.random() * words.length)];
        word.text = randomWord();
      }
    };

    const loop = (now: number) => {
      draw(now);
      frame = visible && !document.hidden ? requestAnimationFrame(loop) : 0;
    };
    const start = () => {
      if (!still && !frame && visible && !document.hidden) frame = requestAnimationFrame(loop);
    };

    const point = (e: PointerEvent) => {
      const rect = root.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top, t: performance.now() / 1000 };
    };
    const onMove = (e: PointerEvent) => trail.push(point(e));
    const onDown = (e: PointerEvent) => {
      const p = point(e);
      waves.push({ ...p, strength: 1 }, { ...p, t: p.t + 0.3, strength: 0.5 });
    };

    resize();
    draw(performance.now());
    start();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            resize();
            draw(performance.now());
          })
        : null;
    resizeObserver?.observe(root);
    const intersection =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            start();
          })
        : null;
    intersection?.observe(root);
    document.addEventListener('visibilitychange', start);
    if (live) {
      root.addEventListener('pointermove', onMove);
      root.addEventListener('pointerdown', onDown);
    }

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      intersection?.disconnect();
      document.removeEventListener('visibilitychange', start);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerdown', onDown);
    };
  }, [color, fontSize, interactive]);

  return (
    <div ref={rootRef} className={`glyph-background ${className}`.trim()}>
      <canvas ref={canvasRef} className="glyph-background-canvas" aria-hidden="true" />
      {children}
    </div>
  );
}
