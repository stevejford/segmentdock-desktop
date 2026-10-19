import { z } from "zod";

export const cloudQuotaRecoverySchema = z.object({
  state: z.enum(["pending", "cancelled", "continued"]),
  issue: z.string().min(1).max(2000),
});
export type CloudQuotaRecovery = z.infer<typeof cloudQuotaRecoverySchema>;
