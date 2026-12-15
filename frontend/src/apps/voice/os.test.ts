import { describe, expect, it } from "vitest";
import { APPS, appForPath } from "../../os/desktop/apps.ts";
import { PINNED } from "../../os/dock/settings.ts";
import { resolve } from "../../os/commands/parse.ts";
import { isTalkKey, isTypingTarget } from "./keys.ts";

const find = (name: string) => resolve(APPS, name, (a) => [a.id, a.label]);

describe("Voice Interview in the OS", () => {
  it("is one app with its own id, path and prefix, and none of these collide with another app", () => {
    const voice = APPS.filter((a) => a.id === "voice");
    expect(voice).toHaveLength(1);
    expect(new Set(APPS.map((a) => a.id)).size).toBe(APPS.length);
    expect(new Set(APPS.map((a) => a.path)).size).toBe(APPS.length);
    expect(APPS.filter((a) => a.prefixes.includes("/voice"))).toHaveLength(1);
  });
  it("opens from its path and from any path beneath it, and does not capture interview paths", () => {
    expect(appForPath("/voice")?.id).toBe("voice");
    expect(appForPath("/voice/anything")?.id).toBe("voice");
    expect(appForPath("/interview")?.id).toBe("interview");
    expect(appForPath("/interviews/abc")?.id).toBe("interview");
  });
  it("is kept in the dock by default", () => expect(PINNED).toContain("voice"));
  it("can be typed in the terminal by id, by title or by the start of either", () => {
    for (const name of ["voice", "Voice Interview", "vo", "voice int"]) expect(find(name).found?.id, name).toBe("voice");
  });
  it("keeps the other apps' names working", () => {
    expect(find("vis").found?.id).toBe("visualizer");
    expect(find("visualizer").found?.id).toBe("visualizer");
    // A bare "v" now names two apps, and the terminal says so instead of guessing.
    expect(find("v").found).toBeNull();
    expect(find("interview").found?.id).toBe("interview");
  });
  it("can be found by words people would search", () => {
    const about = APPS.find((a) => a.id === "voice")!.about.toLowerCase();
    for (const word of ["interview", "voice", "resume", "microphone"]) expect(about).toContain(word);
  });
});

describe("push-to-talk key", () => {
  it("is plain Space, once", () => {
    expect(isTalkKey({ key: " " })).toBe(true);
    expect(isTalkKey({ key: " ", repeat: true })).toBe(false);
    for (const mod of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) expect(isTalkKey({ key: " ", [mod]: true })).toBe(false);
    expect(isTalkKey({ key: "a" })).toBe(false);
  });
  it("leaves typing, buttons, links and the code editor alone", () => {
    for (const tagName of ["INPUT", "textarea", "SELECT", "BUTTON", "A"]) expect(isTypingTarget({ tagName })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", closest: (s) => (s.includes("monaco-editor") ? {} : null) })).toBe(true);
    expect(isTypingTarget({ tagName: "DIV", closest: () => null })).toBe(false);
    expect(isTypingTarget({ tagName: "BODY" })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
