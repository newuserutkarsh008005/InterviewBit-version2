/* Who an announcement or an administrator's email goes to. Only active accounts, whatever is chosen. */
import { z } from "zod";

export const audience = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("everyone") }),
  z.strictObject({ kind: z.literal("users"), userIds: z.array(z.string().uuid()).min(1).max(500) }),
  z.strictObject({ kind: z.literal("company"), companySlug: z.string().min(1).max(100) }),
  z.strictObject({ kind: z.literal("contest"), contestId: z.string().uuid() })
]);

export const recipientsWhere = (a: z.infer<typeof audience>) => ({
  status: "ACTIVE",
  ...(a.kind === "users" && { id: { in: a.userIds } }),
  ...(a.kind === "company" && { targetCompanies: { some: { companySlug: a.companySlug } } }),
  ...(a.kind === "contest" && { contestRegistrations: { some: { contestId: a.contestId } } })
});
