import type { AccessClaims } from "../modules/auth/tokens.js";

declare global {
  namespace Express {
    interface User {
      id: string;
      email: string | null;
      name: string | null;
      avatarUrl: string | null;
      role: "CANDIDATE" | "ADMIN" | "INSTITUTION" | "EMPLOYER";
      status: string;
    }
  }
}

export {};
