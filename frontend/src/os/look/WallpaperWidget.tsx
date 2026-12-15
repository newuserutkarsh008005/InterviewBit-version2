import { useEffect, useState } from "react";
import { useShell } from "../../apps/context.ts";
import { Icon, SCENES } from "../../ui";
import { useImage } from "./images.ts";
import "./widget.css";

/** A glance widget on the desktop itself: the time, the wallpaper's name, and a way to change it. */
export function WallpaperWidget() {
  const { look, updateLook, owner, prefs } = useShell();
  const custom = useImage("wallpaper", owner);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 15_000); return () => window.clearInterval(timer); }, []);
  const ids = [...SCENES.map((scene) => scene.id), ...(custom ? ["custom"] : [])];
  const index = Math.max(0, ids.indexOf(look.wallpaper));
  const step = (by: number) => updateLook({ wallpaper: ids[(index + by + ids.length) % ids.length]! });
  const name = look.wallpaper === "custom" ? "Your picture" : SCENES.find((scene) => scene.id === look.wallpaper)?.label;
  return (
    <section className="os-surface os-widget" data-level="1" aria-label="Desktop widget">
      <time dateTime={now.toISOString()}>{now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: !prefs.clock24 })}</time>
      <p>{now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</p>
      <div className="os-widget-wall">
        <button type="button" aria-label="Previous wallpaper" onClick={() => step(-1)}><Icon name="chevronRight" style={{ transform: "scaleX(-1)" }} /></button>
        <span>{name}</span>
        <button type="button" aria-label="Next wallpaper" onClick={() => step(1)}><Icon name="chevronRight" /></button>
      </div>
    </section>
  );
}
