import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fitWithin, imageKey, setImage } from "./images.ts";
import { LOOK_DEFAULTS, parseLook, resolveTheme } from "./look.ts";
import { toServer } from "./sync.ts";

const scenes = ["ridgeline", "aurora"];

describe("look", () => {
  it("falls back for corrupt storage and unknown scenes", () => {
    expect(parseLook("{oops", scenes)).toEqual(LOOK_DEFAULTS);
    expect(parseLook(JSON.stringify({ wallpaper: "gone" }), scenes).wallpaper).toBe("ridgeline");
    expect(parseLook(JSON.stringify({ wallpaper: "aurora" }), scenes).wallpaper).toBe("aurora");
  });

  it("keeps a custom wallpaper only while its picture exists", () => {
    const raw = JSON.stringify({ wallpaper: "custom" });
    expect(parseLook(raw, scenes, false).wallpaper).toBe("ridgeline");
    expect(parseLook(raw, scenes, true).wallpaper).toBe("custom");
  });

  it("clamps editor settings and rejects bad types", () => {
    const { editor } = parseLook(JSON.stringify({ editor: { fontSize: 99, tabSize: 3, minimap: "yes", language: "ruby" } }), scenes);
    expect(editor).toMatchObject({ fontSize: 24, tabSize: 4, minimap: true, language: "python" });
  });

  it("defaults to the dark Obsidian look and keeps explicit choices", () => {
    expect(parseLook(null, scenes).theme).toBe("dark");
    expect(parseLook(JSON.stringify({ theme: "light" }), scenes).theme).toBe("light");
    expect(parseLook(JSON.stringify({ theme: "system" }), scenes).theme).toBe("system");
    expect(parseLook(JSON.stringify({ theme: "neon" }), scenes).theme).toBe("dark");
  });

  it("resolves the system theme from the device", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
  });

  it("sends only what the account API accepts", () => {
    expect(Object.keys(toServer(LOOK_DEFAULTS)).sort()).toEqual(["editorFontSize", "language", "theme"]);
  });
});

describe("images", () => {
  let disk: Map<string, string>;
  beforeEach(() => { disk = new Map(); vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => { if (v.length > 10) throw new Error("full"); disk.set(k, v); }, removeItem: (k: string) => { disk.delete(k); } }); });
  afterEach(() => vi.unstubAllGlobals());

  it("scales down to fit but never up", () => {
    expect(fitWithin(4000, 2000, 1000)).toEqual({ width: 1000, height: 500 });
    expect(fitWithin(100, 50, 1000)).toEqual({ width: 100, height: 50 });
  });

  it("reports when the browser refuses to store a picture", () => {
    expect(setImage("avatar", "u1", "small")).toBe(true);
    expect(disk.has(imageKey("avatar", "u1"))).toBe(true);
    expect(setImage("avatar", "u1", "this is far too big")).toBe(false);
    expect(setImage("avatar", "u1", null)).toBe(true);
    expect(disk.size).toBe(0);
  });
});
