import { useEffect, useRef } from "react";
import { rainHead } from "./bootKind.ts";

const CELL = 18;

/* Falling binary digits in the system's cyan. Decorative: the canvas is hidden from assistive tech. */
export function MatrixRain() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current!;
    const context = element.getContext("2d");
    if (!context) return;
    let raf = 0;
    let columns: Array<{ offset: number; speed: number; bits: string }> = [];
    let rows = 0;
    const size = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      element.width = innerWidth * ratio;
      element.height = innerHeight * ratio;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      rows = Math.ceil(innerHeight / CELL);
      columns = Array.from({ length: Math.ceil(innerWidth / CELL) }, () => ({
        offset: Math.random() * (rows + 12), speed: 6 + Math.random() * 14, bits: Array.from({ length: rows + 12 }, () => (Math.random() < 0.5 ? "0" : "1")).join(""),
      }));
    };
    size();
    window.addEventListener("resize", size);
    const style = getComputedStyle(element);
    const ice = style.getPropertyValue("--os-ice-rgb").trim() || "143 220 235";
    let last = 0;
    const draw = (time: number) => {
      raf = requestAnimationFrame(draw);
      if (time - last < 55) return; // about 18 fps keeps it calm and cheap
      last = time;
      context.fillStyle = "rgb(0 0 0 / 0.16)";
      context.fillRect(0, 0, innerWidth, innerHeight);
      context.font = `${CELL - 4}px ${style.getPropertyValue("--os-mono") || "monospace"}`;
      columns.forEach((column, x) => {
        const head = rainHead(rows, column.offset, column.speed, time);
        for (let tail = 0; tail < 14; tail++) {
          const row = head - tail;
          if (row < 0 || row >= rows) continue;
          const bit = column.bits[row] ?? "0";
          context.fillStyle = tail === 0 ? "rgb(226 250 255)" : `rgb(${ice.replace(/ /g, ",")} / ${Math.max(0.08, 0.75 - tail * 0.055)})`;
          context.fillText(bit, x * CELL, row * CELL + CELL - 4);
        }
        if (Math.random() < 0.04) column.bits = column.bits.replace(/./, () => (Math.random() < 0.5 ? "0" : "1"));
      });
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", size); };
  }, []);
  return <canvas ref={canvas} className="os-boot-rain" aria-hidden="true" />;
}
