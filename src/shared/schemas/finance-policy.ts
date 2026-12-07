import { z } from 'zod';

/** Task M6: spending categories (share of revenue) + the profit target. */
export const POLICY_CATEGORIES = ['salaries', 'direct_costs', 'operating', 'products', 'profit'] as const;
export type PolicyCategory = (typeof POLICY_CATEGORIES)[number];
/** Categories that can be split into sub-items (profit is what is left). */
export const SPLIT_CATEGORIES = ['salaries', 'direct_costs', 'operating', 'products'] as const;
export type SplitCategory = (typeof SPLIT_CATEGORIES)[number];

/** Task N2: ledger figures a sub-item can draw automatically, and the category that holds each. */
export const AUTO_SOURCES = { payroll: 'salaries', commissions: 'salaries', materials: 'direct_costs', product_costs: 'products', hosting_expense: 'operating' } as const;
export type AutoSource = keyof typeof AUTO_SOURCES;

/** Which policy category an expense of each expense category belongs to. */
export const EXPENSE_POLICY_CATEGORY: Record<string, SplitCategory> = {
  salaries: 'salaries', supplies: 'direct_costs',
  rent: 'operating', utilities: 'operating', marketing: 'operating', equipment: 'operating', fees: 'operating', other: 'operating',
};

const bp = z.number().int().min(0).max(10000).nullable().optional();
const itemName = z.string().trim().min(1).max(80).nullable().optional();
export const policyItemInput = z.object({
  id: z.string().uuid().optional(),
  category: z.enum(SPLIT_CATEGORIES),
  name_ar: itemName,
  name_en: itemName,
  share_bp: z.number().int().min(0).max(10000),
  auto_source: z.enum(Object.keys(AUTO_SOURCES) as [AutoSource, ...AutoSource[]]).nullable().optional(),
}).superRefine((v, ctx) => {
  if (!v.name_ar && !v.name_en) ctx.addIssue({ code: 'custom', path: ['name_ar'], message: 'A name is required' });
  if (v.auto_source && AUTO_SOURCES[v.auto_source] !== v.category) ctx.addIssue({ code: 'custom', path: ['auto_source'], message: 'That source belongs to another category' });
});

export const financePolicyInput = z.object({
  salaries_bp: bp, direct_costs_bp: bp, operating_bp: bp, products_bp: bp, profit_bp: bp,
  tolerance_bp: z.number().int().min(0).max(2000).optional(),
  /** Task N2: when sent, replaces the sub-items (omitted ones are removed). */
  items: z.array(policyItemInput).max(60).optional(),
}).superRefine((v, ctx) => {
  for (const c of SPLIT_CATEGORIES) {
    const sum = (v.items ?? []).filter((i) => i.category === c).reduce((a, i) => a + i.share_bp, 0);
    if (sum > 10000) ctx.addIssue({ code: 'custom', path: ['items'], message: `Sub-items of ${c} add up to more than 100%` });
  }
  const sources = (v.items ?? []).map((i) => i.auto_source).filter(Boolean);
  if (new Set(sources).size !== sources.length) ctx.addIssue({ code: 'custom', path: ['items'], message: 'Each automatic source once' });
});

const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const financePolicyReviewQuery = z.object({ from: d, to: d }).refine((v) => v.from <= v.to, { message: 'from must be before to', path: ['to'] });
