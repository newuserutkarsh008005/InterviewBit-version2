/* Pure helpers for the learning modes. */
import type { Answer, ItemType, SessionItem, SkillRow } from "../../services/modes.ts";

export const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds)), h = Math.floor(s / 3600), two = (n: number) => String(n).padStart(2, "0");
  return `${h ? `${h}:` : ""}${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
};

/** Ticks a screen reader should hear: not every second. */
export const announceTime = (seconds: number) => (seconds === 300 ? "5 minutes left" : seconds === 60 ? "1 minute left" : seconds === 10 ? "10 seconds left" : "");

export const letter = (index: number) => String.fromCharCode(65 + index);
export const answerText = (type: ItemType, options: string[], answer: Answer | null) =>
  answer === null ? "Not answered" : typeof answer === "string" ? answer : answer.map((n) => (type === "NUMERIC" ? String(n) : `${letter(n)}. ${options[n] ?? ""}`)).join(", ");

export function choose(type: ItemType, current: Answer | null, option: number): number[] {
  const picked = Array.isArray(current) ? current : [];
  if (type === "SINGLE_CHOICE") return [option];
  return picked.includes(option) ? picked.filter((n) => n !== option) : [...picked, option].sort((a, b) => a - b);
}
/** What is sent to the server: nothing for an empty selection or a blank box. */
export const toSend = (answer: Answer | null): Answer | null => (answer === null || (typeof answer === "string" ? !answer.trim() : !answer.length) ? null : answer);

export const paletteState = (item: Pick<SessionItem, "response" | "marked">) => (item.marked ? "marked" : toSend(item.response) === null ? "open" : "answered");

export const bySection = (skills: SkillRow[]) => [...new Set(skills.map((s) => s.section))].map((section) => ({ section, skills: skills.filter((s) => s.section === section) }));
export const accuracy = (correct: number, attempted: number) => (attempted ? `${Math.round((correct / attempted) * 100)}%` : "—");
