import { createContext, useContext, type ReactNode } from "react";
import type { Range } from "../../services/admin.ts";

/** What every admin screen shares: the date range, the top-bar search, and the side drawer. */
export type Admin = {
  range: Range; search: string;
  /** Shows details beside the list. Pass a stable `key` so reopening the same thing does not reset it. */
  openDrawer: (drawer: { key: string; title: string; content: ReactNode }) => void;
  closeDrawer: () => void;
  drawerKey: string | null;
};
export const AdminContext = createContext<Admin | null>(null);
export function useAdmin(): Admin {
  const value = useContext(AdminContext);
  if (!value) throw new Error("useAdmin must be used inside the Admin Console");
  return value;
}
