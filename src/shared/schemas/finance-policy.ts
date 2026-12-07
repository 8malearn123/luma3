import { z } from 'zod';

/** Task M6: spending categories (share of revenue) + the profit target. */
export const POLICY_CATEGORIES = ['salaries', 'direct_costs', 'operating', 'products', 'profit'] as const;
export type PolicyCategory = (typeof POLICY_CATEGORIES)[number];

const bp = z.number().int().min(0).max(10000).nullable().optional();
export const financePolicyInput = z.object({
  salaries_bp: bp, direct_costs_bp: bp, operating_bp: bp, products_bp: bp, profit_bp: bp,
  tolerance_bp: z.number().int().min(0).max(2000).optional(),
});

const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const financePolicyReviewQuery = z.object({ from: d, to: d }).refine((v) => v.from <= v.to, { message: 'from must be before to', path: ['to'] });
