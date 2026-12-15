/* Account notifications, as GET /notifications and its siblings return them today. */
import { api } from "../api.ts";
import type { ServerNote } from "../os/notify/model.ts";
import { asList, post, query } from "./learning.ts";

export type ServerInbox = { items: ServerNote[]; total: number; unread: number };

export async function getServerInbox(limit = 30): Promise<ServerInbox> {
  const [page, count] = await Promise.all([
    api<{ items: ServerNote[]; total: number }>(`/notifications${query({ limit, page: 1 })}`),
    api<{ unread: number }>("/notifications/unread-count"),
  ]);
  return { items: asList<ServerNote>(page.items), total: page.total ?? 0, unread: count.unread ?? 0 };
}
export const readServerNote = (id: string) => post<ServerNote>(`/notifications/${encodeURIComponent(id)}/read`, undefined, "PATCH");
export const readAllServerNotes = () => post<{ updated: number }>("/notifications/read-all");
export const deleteServerNote = (id: string) => post<{ deleted: boolean }>(`/notifications/${encodeURIComponent(id)}`, undefined, "DELETE");
