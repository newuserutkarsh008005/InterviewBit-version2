export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");
export const short = (id: string | null | undefined, n = 8) => (id ? (id.length > n + 2 ? `${id.slice(0, n)}…` : id) : "—");
export const text = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));
