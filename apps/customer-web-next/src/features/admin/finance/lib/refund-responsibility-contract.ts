import { z } from "zod";
import { moneySchema } from "@/features/admin/finance/lib/finance-contract";

const id = z.string().uuid();
const at = z.string().datetime({ offset: true });
/** A completed refund of a delivered order, and who was decided to bear it (null: an admin still has to decide). */
export const refundRowSchema = z.object({
  refundId: id, refundReference: z.string().max(240), chefIdentityId: id, chefOrderId: id,
  refundAmount: moneySchema, refundedAt: at.nullable(), chefEarning: moneySchema, maximumDeduction: moneySchema,
  responsibility: z.enum(["CHEF", "CRAVES"]).nullable(), deducted: moneySchema.nullable(),
  reason: z.string().max(1000).nullable(), decidedAt: at.nullable(), recovered: z.boolean(),
});
export const refundRowsSchema = z.array(refundRowSchema).max(500);
/** The chef's fault takes an amount (at most what the chef earned on the order); Craves' fault takes none. */
export const refundDecisionSchema = z.object({
  requestKey: id, responsibility: z.enum(["CHEF", "CRAVES"]), amount: moneySchema.nullable(), reason: z.string().trim().min(1).max(1000),
}).strict().refine(value => (value.responsibility === "CHEF") === (value.amount !== null && Number(value.amount) > 0),
  { message: "An amount applies only, and always, when the chef bears the refund" });
export type RefundRow = z.infer<typeof refundRowSchema>;
export const isRefundId = (value: string) => id.safeParse(value).success;
