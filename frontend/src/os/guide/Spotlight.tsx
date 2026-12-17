import { useEffect, useLayoutEffect, useState } from "react";
import { Button } from "../../ui";
import { SPOTS } from "./firstRun.ts";

type Box = { top: number; left: number; width: number; height: number };
const PAD = 6;

function measure(selector: string | null): Box | null {
  if (!selector) return null;
  const r = document.querySelector(selector)?.getBoundingClientRect();
  if (!r || r.width === 0 || r.height === 0) return null;
  return { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
}

/** First-visit coach marks: dims the page, rings one real part of the desktop at a time and explains it. Skippable, keyboard friendly. */
export function Spotlight({ onDone }: { onDone: () => void }) {
  const [at, setAt] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const spot = SPOTS[at]!, last = at === SPOTS.length - 1;

  useLayoutEffect(() => {
    const update = () => setBox(measure(spot.target));
    update();
    addEventListener("resize", update);
    return () => removeEventListener("resize", update);
  }, [spot]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDone();
      else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); last ? onDone() : setAt((i) => i + 1); }
      else if (e.key === "ArrowLeft") setAt((i) => Math.max(0, i - 1));
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [last, onDone]);

  // Card goes under the highlight, or above it when the highlight sits in the lower half (a bottom dock).
  const below = !box || box.top + box.height / 2 < innerHeight / 2;
  const card: React.CSSProperties = box
    ? { left: Math.min(Math.max(12, box.left), Math.max(12, innerWidth - 332)), ...(below ? { top: box.top + box.height + 12 } : { bottom: innerHeight - box.top + 12 }) }
    : {};

  return (
    <div className="os-spot" role="dialog" aria-modal="true" aria-label="Welcome tour">
      {box ? <div className="os-spot-ring" style={box} /> : <div className="os-spot-dim" />}
      <div className="os-spot-card os-surface" data-level="3" data-centered={box ? undefined : true} style={card}>
        <h2 className="os-title-3">{spot.title}</h2>
        <p className="os-body">{spot.text}</p>
        <div className="os-row" style={{ justifyContent: "space-between" }}>
          <span className="os-small" aria-live="polite">{at + 1} of {SPOTS.length}</span>
          <div className="os-row">
            {!last && <Button variant="quiet" onClick={onDone}>Skip</Button>}
            {at > 0 && <Button onClick={() => setAt(at - 1)}>Back</Button>}
            <Button variant="primary" autoFocus onClick={() => (last ? onDone() : setAt(at + 1))}>{last ? "Start" : "Next"}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
