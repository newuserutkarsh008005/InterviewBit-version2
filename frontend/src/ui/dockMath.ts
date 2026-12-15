/** Scale per icon for a pointer at `pointer`, falling off smoothly with distance, plus how far each must move apart. */
export function magnify(centres: number[], pointer: number, size: number, amount: number) {
  const range = size * 2.5;
  const scales = centres.map((centre) => 1 + amount * (Math.cos(Math.min(Math.abs(pointer - centre) / range, 1) * Math.PI) + 1) / 2);
  const extras = scales.map((scale) => size * (scale - 1));
  const total = extras.reduce((sum, extra) => sum + extra, 0);
  let before = 0;
  const shifts = extras.map((extra) => {
    const shift = before + extra / 2 - total / 2;
    before += extra;
    return shift;
  });
  return { scales, shifts, total };
}

export function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item === undefined) return items;
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

/** The position a dragged icon belongs at: the slot whose resting centre is nearest. */
export const nearestIndex = (centres: number[], at: number) =>
  centres.reduce((best, centre, i) => (Math.abs(centre - at) < Math.abs(centres[best]! - at) ? i : best), 0);
