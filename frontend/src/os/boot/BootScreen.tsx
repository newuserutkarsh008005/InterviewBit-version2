import { useEffect, useState } from "react";
import { Button } from "../../ui";
import { BOOT_DURATION, BOOT_STEPS, bootProgress, type BootKind } from "./bootKind.ts";
import { MatrixRain } from "./MatrixRain.tsx";
import "./boot.css";

export function BootScreen({ kind, ready, onDone }: { kind: BootKind; ready: boolean; onDone: () => void }) {
  const total = BOOT_DURATION[kind];
  const [elapsed, setElapsed] = useState(total);
  const [skipped, setSkipped] = useState(total === 0);
  const finished = skipped || elapsed >= total;
  const leaving = finished && ready;

  useEffect(() => {
    if (total === 0) return;
    const began = performance.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(performance.now() - began), 80);
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setSkipped(true); };
    window.addEventListener("keydown", onKey);
    return () => { window.clearInterval(timer); window.removeEventListener("keydown", onKey); };
  }, [total]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(onDone, kind === "none" ? 0 : 480);
    return () => window.clearTimeout(timer);
  }, [leaving, kind, onDone]);

  const { fraction, lines } = bootProgress(skipped ? total : elapsed, total);
  return (
    <div className="os-boot" data-kind={kind} data-leaving={leaving || undefined}>
      {kind !== "none" && !skipped && <MatrixRain />}
      <div className="os-boot-identity">
        <svg className="os-boot-mark" viewBox="0 0 64 64" aria-hidden="true">
          <rect x="4" y="4" width="56" height="56" rx="16" pathLength="1" />
          <path d="M20 21v22M29 21v22h9a5.5 5.5 0 0 0 0-11h-9h7.500a5.500 5.500 0 0 0 0-11H29" pathLength="1" />
        </svg>
        <h1 className="os-boot-name">InterviewBit OS</h1>
        {kind !== "none" && (
          <ol className="os-boot-log" aria-label="Start-up progress">
            {BOOT_STEPS.slice(0, lines).map((step, i) => <li key={step} data-current={i === lines - 1 && !finished || undefined}><span aria-hidden="true">{i === lines - 1 && !finished ? ">" : "✓"}</span>{step}</li>)}
          </ol>
        )}
        <div className="os-boot-line" role="progressbar" aria-label="Starting" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}><span style={{ transform: `scaleX(${fraction})` }} /></div>
        <p className="os-caption os-boot-status" role="status">{finished && !ready ? "Restoring your session" : ""}</p>
      </div>
      {kind !== "none" && !finished && <Button variant="quiet" className="os-boot-skip" onClick={() => setSkipped(true)}>Skip</Button>}
    </div>
  );
}
