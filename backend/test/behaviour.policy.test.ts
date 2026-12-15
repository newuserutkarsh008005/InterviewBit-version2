import { describe, expect, it } from "vitest";
import { DISCLOSURE, EVENT_TYPES, FOCUS_POLICY, LATE_TELEMETRY, focusScore, warningFor, warningsBetween, warningsUpTo } from "../src/modules/behaviour/policy.js";

const now = new Date("2026-01-01T12:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const event = (eventType: string, at = now) => ({ eventType, occurredAt: at });

describe("warning thresholds", () => {
  it("warns on the 1st, 3rd and 5th tab switch only, and never after the fifth", () => {
    const levels = Array.from({ length: 8 }, (_, index) => warningFor("TAB_HIDDEN", index + 1)?.level ?? null);
    expect(levels).toEqual(["INITIAL", null, "REPEATED", null, "SERIOUS", null, null, null]);
  });

  it("warns on every fullscreen exit up to the fifth, with rising severity, and then only records", () => {
    const warnings = Array.from({ length: 7 }, (_, index) => warningFor("FULLSCREEN_EXIT", index + 1));
    expect(warnings.map((warning) => warning?.level ?? null)).toEqual(["IMMEDIATE", "INCREASING", "INCREASING", "INCREASING", "SERIOUS", null, null]);
    expect(warnings.slice(0, 5).map((warning) => warning!.severity)).toEqual([1, 2, 3, 4, 5]);
  });

  it("says in every warning that the session continues", () => {
    for (const warning of [...warningsUpTo("TAB_HIDDEN", 9), ...warningsUpTo("FULLSCREEN_EXIT", 9)]) expect(warning.message).toMatch(/session continues/i);
  });

  it("returns exactly the warnings a batch crossed, in order, and none twice", () => {
    expect(warningsBetween("TAB_HIDDEN", 0, 0)).toEqual([]);
    expect(warningsBetween("TAB_HIDDEN", 0, 6).map((warning) => warning.atCount)).toEqual([1, 3, 5]);
    expect(warningsBetween("TAB_HIDDEN", 1, 2)).toEqual([]);
    expect(warningsBetween("TAB_HIDDEN", 2, 3).map((warning) => warning.atCount)).toEqual([3]);
    expect(warningsBetween("TAB_HIDDEN", 3, 3)).toEqual([]);
    expect(warningsBetween("FULLSCREEN_EXIT", 1, 4).map((warning) => warning.atCount)).toEqual([2, 3, 4]);
    expect(warningsUpTo("TAB_HIDDEN", 4).map((warning) => warning.atCount)).toEqual([1, 3]);
  });
});

describe("disclosure and event types", () => {
  it("has the eight approved event types, and only connection telemetry is accepted late", () => {
    expect([...EVENT_TYPES]).toEqual(["TAB_HIDDEN", "TAB_VISIBLE", "WINDOW_BLUR", "WINDOW_FOCUS", "FULLSCREEN_EXIT", "FULLSCREEN_ENTER", "CLIENT_RECONNECTED", "TECHNICAL_INTERRUPTION"]);
    expect([...LATE_TELEMETRY]).toEqual(["CLIENT_RECONNECTED", "TECHNICAL_INTERRUPTION"]);
  });

  it("tells the candidate what is and is not collected", () => {
    const text = DISCLOSURE.text.join(" ");
    expect(text).toMatch(/no keystrokes/i);
    expect(text).toMatch(/other tabs/i);
    expect(text).toMatch(/not evidence of cheating/i);
    expect(text).toMatch(/idle/i);
  });
});

describe("focus-v1.0", () => {
  it("is 100 with no violations, and unaffected by anything that is not a violation", () => {
    expect(focusScore([], now).score).toBe(100);
    const harmless = ["TAB_VISIBLE", "WINDOW_FOCUS", "FULLSCREEN_ENTER", "CLIENT_RECONNECTED", "TECHNICAL_INTERRUPTION"].map((type) => event(type));
    expect(focusScore(harmless, now).score).toBe(100);
  });

  it("deducts the base amount for a violation that has just happened", () => {
    expect(focusScore([event("TAB_HIDDEN")], now).score).toBe(94);
    expect(focusScore([event("FULLSCREEN_EXIT")], now).score).toBe(95);
    expect(focusScore([event("WINDOW_BLUR")], now).score).toBe(98);
    expect(focusScore([event("TAB_HIDDEN"), event("FULLSCREEN_EXIT"), event("WINDOW_BLUR", ago(0.1))], now).score).toBe(87);
  });

  it("forgives with time: the deduction halves every ten minutes of sustained focus, and recent violations count more", () => {
    expect(focusScore([event("TAB_HIDDEN", ago(10))], now).score).toBe(97);
    expect(focusScore([event("TAB_HIDDEN", ago(20))], now).evidence.TAB_HIDDEN.remainingDeduction).toBe(1.5);
    const recent = focusScore([event("TAB_HIDDEN", ago(1))], now).score;
    const old = focusScore([event("TAB_HIDDEN", ago(30))], now).score;
    expect(recent).toBeLessThan(old);
    // The raw record is still there: the evidence keeps the undecayed deduction.
    expect(focusScore([event("TAB_HIDDEN", ago(30))], now).evidence.TAB_HIDDEN).toMatchObject({ counted: 1, rawDeduction: 6 });
  });

  it("cannot be lowered by backdating: a violation counts as no older than five minutes before the server received it", () => {
    const received = now;
    // Reported now, but claimed to have happened 40 minutes ago (it would have faded to about 0.4).
    const backdated = { eventType: "TAB_HIDDEN", occurredAt: ago(40), receivedAt: received };
    const honest = { eventType: "TAB_HIDDEN", occurredAt: ago(5), receivedAt: received };
    expect(focusScore([backdated], now)).toEqual(focusScore([honest], now));
    expect(focusScore([backdated], now).score).toBe(96); // 6 x 0.5^0.5 = 4.24
    // Without a receipt time (a plain event) the stated time is used, so the rule is what protects the score, not the shape of the input.
    expect(focusScore([event("TAB_HIDDEN", ago(40))], now).score).toBe(100);
    // An event that really was buffered for a minute offline is not penalised for it.
    expect(focusScore([{ eventType: "TAB_HIDDEN", occurredAt: ago(1), receivedAt: received }], now)).toEqual(focusScore([event("TAB_HIDDEN", ago(1))], now));
  });

  it("counts a blur that the browser reports together with a tab switch only once", () => {
    const at = ago(2);
    const together = focusScore([event("TAB_HIDDEN", at), event("WINDOW_BLUR", new Date(at.getTime() + 300))], now);
    expect(together.evidence.WINDOW_BLUR).toMatchObject({ counted: 0, ignoredAsDuplicate: 1 });
    expect(together.score).toBe(focusScore([event("TAB_HIDDEN", at)], now).score);
    // A blur on its own, away from any tab switch, does count.
    expect(focusScore([event("WINDOW_BLUR", at)], now).evidence.WINDOW_BLUR.counted).toBe(1);
  });

  it("caps each kind of event so one cannot take the score alone, and never goes below the floor", () => {
    const many = (type: string, n: number) => Array.from({ length: n }, () => event(type));
    expect(focusScore(many("TAB_HIDDEN", 50), now)).toMatchObject({ score: 60 });
    expect(focusScore(many("FULLSCREEN_EXIT", 50), now)).toMatchObject({ score: 70 });
    expect(focusScore(many("WINDOW_BLUR", 50).map((e, i) => event("WINDOW_BLUR", ago(i * 5))), now).score).toBeGreaterThanOrEqual(90);
    const worst = focusScore([...many("TAB_HIDDEN", 50), ...many("FULLSCREEN_EXIT", 50), ...Array.from({ length: 50 }, (_, i) => event("WINDOW_BLUR", ago(i * 0.001)))], now);
    expect(worst.score).toBeGreaterThanOrEqual(0);
    expect(worst.score).toBe(100 - 40 - 30 - 10);
    expect(worst.evidence.TAB_HIDDEN.capped).toBe(true);
  });

  it("is deterministic, does not change its input, and does not depend on the order events arrive in", () => {
    const events = [event("TAB_HIDDEN", ago(5)), event("FULLSCREEN_EXIT", ago(2)), event("TAB_HIDDEN", ago(12))];
    const copy = JSON.stringify(events);
    const forward = focusScore(events, now);
    expect(JSON.stringify(events)).toBe(copy);
    expect(focusScore([...events].reverse(), now)).toEqual(forward);
    expect(focusScore(events, now)).toEqual(forward);
  });

  it("is a version-labelled, provisional policy", () => {
    expect(FOCUS_POLICY).toMatchObject({ version: "focus-v1.0", provisional: true, start: 100 });
  });
});
