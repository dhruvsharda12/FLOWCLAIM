import { z } from "zod";
export const createClaimSchema = z.object({
  category: z.enum(["Travel","Food","Accommodation","Fuel","Office Supplies","Other"]),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v),
  amount: z.number().positive().max(1000000).refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 0.000001, "Use at most two decimal places"),
  currency: z.literal("INR").default("INR"),
  description: z.string().trim().min(1).max(1000),
  receiptKey: z.string().uuid()
});
export default { createClaimSchema };
