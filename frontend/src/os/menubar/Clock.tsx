import { useEffect, useState } from "react";

/** Owns its own tick so the rest of the desktop does not re-render. */
export function Clock({ hour24 }: { hour24: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    const tick = () => {
      setNow(new Date());
      timer = window.setTimeout(tick, 60_000 - (Date.now() % 60_000) + 20);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <time className="os-clock os-tabular" dateTime={now.toISOString()}>
      <span className="os-clock-date">{now.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</span>
      <span>{now.toLocaleTimeString(undefined, { hour: hour24 ? "2-digit" : "numeric", minute: "2-digit", hourCycle: hour24 ? "h23" : "h12" })}</span>
    </time>
  );
}
