/* One conversation per problem, kept in this browser for the signed-in user. Replies are the server's text, stored as received. */
export type Message = { id: string; role: "user" | "assistant" | "error"; mode: string; text: string; at: number; level?: number; scope?: string };
export type Thread = { messages: Message[] };

const KEY = "ibos.assistant.v1:";
const MAX_MESSAGES = 30;
const MAX_TEXT = 12_000;
export const threadKey = (owner: string, slug: string) => `${KEY}${owner}:${slug}`;

export function parseThread(raw: string | null): Thread {
  try {
    const data = JSON.parse(raw ?? "null");
    if (!data || !Array.isArray(data.messages)) return { messages: [] };
    const ok = data.messages.filter((m: any) => m && typeof m.id === "string" && ["user", "assistant", "error"].includes(m.role) && typeof m.text === "string" && typeof m.at === "number");
    return { messages: ok.slice(-MAX_MESSAGES).map((m: any) => ({ id: m.id, role: m.role, mode: String(m.mode ?? ""), text: m.text.slice(0, MAX_TEXT), at: m.at, ...(typeof m.level === "number" && { level: m.level }), ...(typeof m.scope === "string" && { scope: m.scope }) })) };
  } catch { return { messages: [] }; }
}
/** Errors are not worth keeping across visits. */
export const serializeThread = (thread: Thread) => JSON.stringify({ messages: thread.messages.filter((m) => m.role !== "error").slice(-MAX_MESSAGES) });
export const hintsGiven = (thread: Thread) => thread.messages.filter((m) => m.role === "assistant" && m.mode === "hint" && typeof m.level === "number").map((m) => m.level!);
export const hintText = (thread: Thread, below: number) => thread.messages.filter((m) => m.role === "assistant" && m.mode === "hint" && (m.level ?? 0) < below).map((m) => `Hint ${m.level}: ${m.text}`).join("\n\n");
export const clearThreads = (owner: string) => {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(`${KEY}${owner}:`)) localStorage.removeItem(k); } catch { /* storage unavailable */ }
};
