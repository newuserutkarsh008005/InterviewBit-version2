/*
 * The genie: a minimizing window is squeezed into a funnel that bends toward its Dock icon while it shrinks into it.
 * A page cannot warp live content, so the funnel is a clip-path that is re-drawn on every keyframe and the window shrinks around the icon.
 * Everything here is plain geometry so it can be tested without a browser.
 */

export const GENIE_MS = 620;
const STEPS = 28; // keyframes along the animation
const ROWS = 14; // points down each side of the funnel

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (n: number) => { const t = clamp(n); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Where the funnel is at progress p (0 = a normal window, 1 = gone): each side as a fraction of the width, from the top row to the bottom row. */
export function funnel(p: number, aim: number): Array<{ left: number; right: number }> {
  const rows: Array<{ left: number; right: number }> = [];
  for (let i = 0; i <= ROWS; i++) {
    const f = i / ROWS; // 0 top, 1 bottom
    // the bottom is pulled in first and the top follows, which is what makes the shape bend
    const pull = smooth((p - (1 - f) * 0.45) / 0.55);
    const centre = lerp(0.5, aim, pull);
    const half = lerp(0.5, 0.02, pull);
    rows.push({ left: centre - half, right: centre + half });
  }
  return rows;
}

const pct = (n: number) => `${(n * 100).toFixed(2)}%`;

/** The clip-path for one frame. The outer margin keeps the window's shadow until the funnel starts to close. */
export function clipFor(p: number, aim: number): string {
  const rows = funnel(p, aim);
  const margin = 60 * (1 - smooth(p * 4));
  const m = `${margin.toFixed(1)}px`;
  const left = rows.map((r, i) => `calc(${pct(r.left)} - ${i === 0 || r.left < 0.001 ? m : "0px"}) ${pct(i / ROWS)}`);
  const right = rows.map((r, i) => `calc(${pct(r.right)} + ${i === 0 || r.right > 0.999 ? m : "0px"}) ${pct(i / ROWS)}`).reverse();
  return `polygon(${[...left, ...right].join(", ")})`;
}

export type GenieFrame = { transform: string; clipPath: string; offset: number; easing: string };

/**
 * Keyframes for minimizing. `dx` and `dy` are where the icon is, measured from the window's top left corner;
 * the window moves to the icon and shrinks as it goes, with the top of the window trailing the bottom.
 */
export function genieFrames(width: number, height: number, dx: number, dy: number): GenieFrame[] {
  const aim = clamp(dx / Math.max(width, 1));
  const frames: GenieFrame[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const p = t * t * (3 - 2 * t) * 0.3 + t * t * t * 0.7; // slow start, quick finish, like the real thing
    const scale = lerp(1, 0.05, smooth(p * 1.15));
    // keep the icon's point fixed while the window shrinks around it, then slide that point onto the icon
    const slide = smooth(p);
    const tx = lerp(0, dx - dx * scale, slide);
    const ty = lerp(0, dy - dy * scale, slide);
    frames.push({ transform: `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${scale.toFixed(4)})`, clipPath: clipFor(p, aim), offset: t, easing: "linear" });
  }
  return frames;
}
