import type { z } from 'zod';
import { withTenant } from '../../db/client';
import { audit, type AuditActor } from '../../infra/audit';
import type { TenantAccess } from '../../tenancy/access';
import { financeReport } from './service';
import { POLICY_CATEGORIES, type PolicyCategory, type financePolicyInput } from '@/shared/schemas/finance-policy';

/**
 * Task M6 — financial policies («السياسات المالية»).
 * The owner sets, as a share of REVENUE, how much each spending category may take
 * and the profit share she aims for. For any period the actual figures (from the
 * same ledger as the finance report) are compared with those targets and the
 * problems are listed: a category over its share, profit below / above target,
 * a loss, targets that add up to more than the revenue, incomplete cost data.
 *
 * Category mapping (shown on the page so the owner knows what each one holds):
 *  - salaries:     closed-payroll salaries + commissions;
 *  - direct_costs: materials consumed in services + "supplies" expenses;
 *  - operating:    rent, utilities, marketing, equipment, fees, other expenses + hosting expense;
 *  - products:     cost of products sold;
 *  - profit:       revenue − all of the above.
 * Revenue = completed service sales + product sales + net hosting revenue (accrual, net of tax).
 */

const OPERATING_EXPENSES = ['rent', 'utilities', 'marketing', 'equipment', 'fees', 'other'];
const DIRECT_EXPENSES = ['supplies'];

export type PolicyRow = Record<`${PolicyCategory}_bp`, number | null> & { tolerance_bp: number; updated_at: Date | null };

export async function getFinancePolicy(access: TenantAccess): Promise<PolicyRow> {
  return withTenant(access.tenantId, async (trx) => {
    const p = await trx.selectFrom('finance_policies').selectAll().executeTakeFirst();
    return {
      salaries_bp: p?.salaries_bp ?? null, direct_costs_bp: p?.direct_costs_bp ?? null, operating_bp: p?.operating_bp ?? null,
      products_bp: p?.products_bp ?? null, profit_bp: p?.profit_bp ?? null, tolerance_bp: p?.tolerance_bp ?? 200, updated_at: p?.updated_at ?? null,
    };
  });
}

export async function setFinancePolicy(access: TenantAccess, actor: AuditActor, input: z.infer<typeof financePolicyInput>) {
  return withTenant(access.tenantId, async (trx) => {
    const before = await trx.selectFrom('finance_policies').selectAll().executeTakeFirst();
    const values = {
      salaries_bp: input.salaries_bp ?? null, direct_costs_bp: input.direct_costs_bp ?? null, operating_bp: input.operating_bp ?? null,
      products_bp: input.products_bp ?? null, profit_bp: input.profit_bp ?? null, tolerance_bp: input.tolerance_bp ?? 200,
      updated_by: actor.userId, updated_at: new Date(),
    };
    await trx.insertInto('finance_policies').values({ tenant_id: access.tenantId, ...values })
      .onConflict((oc) => oc.column('tenant_id').doUpdateSet(values)).execute();
    await audit(trx, actor, 'finance.policy_set', {
      tenantId: access.tenantId, targetType: 'finance_policy', targetId: access.tenantId,
      data: { before: before ? Object.fromEntries(POLICY_CATEGORIES.map((c) => [c, before[`${c}_bp`]])) : null, after: Object.fromEntries(POLICY_CATEGORIES.map((c) => [c, values[`${c}_bp`]])), tolerance_bp: values.tolerance_bp },
    });
    return getFinancePolicyInTx(values);
  });
}

function getFinancePolicyInTx(v: Record<string, unknown>): PolicyRow {
  return { salaries_bp: v.salaries_bp as number | null, direct_costs_bp: v.direct_costs_bp as number | null, operating_bp: v.operating_bp as number | null, products_bp: v.products_bp as number | null, profit_bp: v.profit_bp as number | null, tolerance_bp: v.tolerance_bp as number, updated_at: v.updated_at as Date };
}

export type PolicyProblem = {
  code: 'over_target' | 'at_limit' | 'profit_below_target' | 'profit_above_target' | 'loss' | 'targets_exceed_revenue' | 'no_revenue' | 'costs_incomplete' | 'no_policy';
  severity: 'danger' | 'warn' | 'info';
  category?: PolicyCategory;
  actual_bp?: number | null; target_bp?: number | null; amount_minor?: number; total_bp?: number; missing?: string[];
};

const bpOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 10000) : null);

/** Actual vs target for a period, with the problems found (most serious first). */
export async function financePolicyReview(access: TenantAccess, from: string, to: string) {
  const [policy, report] = await Promise.all([getFinancePolicy(access), financeReport(access, from, to)]);
  const exp = new Map(report.expenses.by_category.map((e) => [e.category, Number(e.v)]));
  const sumExp = (cats: string[]) => cats.reduce((a, c) => a + (exp.get(c) ?? 0), 0);
  const revenue = Number(report.completed_service_sales.amount_minor) + Number(report.product_sales.amount_minor) + Number(report.hosting_revenue.net_minor);
  const actual: Record<Exclude<PolicyCategory, 'profit'>, number> = {
    salaries: Number(report.salaries.amount_minor) + Number(report.commissions.amount_minor),
    direct_costs: Number(report.material_costs.amount_minor) + sumExp(DIRECT_EXPENSES),
    operating: sumExp(OPERATING_EXPENSES) + Number(report.hosting_expense.amount_minor),
    products: Number(report.product_costs.amount_minor),
  };
  const spent = Object.values(actual).reduce((a, b) => a + b, 0);
  const profit = revenue - spent;
  const tol = policy.tolerance_bp;
  const problems: PolicyProblem[] = [];
  const hasPolicy = POLICY_CATEGORIES.some((c) => policy[`${c}_bp`] !== null);

  const rows = POLICY_CATEGORIES.map((c) => {
    const amount = c === 'profit' ? profit : actual[c];
    const target = policy[`${c}_bp`];
    const share = bpOf(amount, revenue);
    const budget = target === null ? null : Math.round((revenue * target) / 10000);
    let status: 'no_target' | 'ok' | 'at_limit' | 'over' | 'below' | 'above' = 'no_target';
    if (target !== null && share !== null) {
      if (c === 'profit') status = share < target ? 'below' : share > target + tol ? 'above' : 'ok';
      else status = share > target + tol ? 'over' : share > target ? 'at_limit' : 'ok';
    }
    if (status === 'over') problems.push({ code: 'over_target', severity: 'danger', category: c, actual_bp: share, target_bp: target, amount_minor: amount - (budget ?? 0) });
    if (status === 'at_limit') problems.push({ code: 'at_limit', severity: 'warn', category: c, actual_bp: share, target_bp: target, amount_minor: amount - (budget ?? 0) });
    if (status === 'below') problems.push({ code: 'profit_below_target', severity: 'danger', category: c, actual_bp: share, target_bp: target, amount_minor: (budget ?? 0) - amount });
    if (status === 'above') problems.push({ code: 'profit_above_target', severity: 'info', category: c, actual_bp: share, target_bp: target, amount_minor: amount - (budget ?? 0) });
    return { category: c, target_bp: target, actual_minor: amount, actual_bp: share, budget_minor: budget, remaining_minor: budget === null ? null : c === 'profit' ? amount - budget : budget - amount, status };
  });

  if (revenue > 0 && profit < 0) problems.push({ code: 'loss', severity: 'danger', amount_minor: -profit, actual_bp: bpOf(profit, revenue) });
  const totalTargets = POLICY_CATEGORIES.reduce((a, c) => a + (policy[`${c}_bp`] ?? 0), 0);
  if (totalTargets > 10000) problems.push({ code: 'targets_exceed_revenue', severity: 'warn', total_bp: totalTargets });
  if (revenue <= 0) problems.push({ code: 'no_revenue', severity: 'info' });
  if (report.profit.status === 'costs_incomplete') problems.push({ code: 'costs_incomplete', severity: 'warn', missing: report.profit.missing });
  if (!hasPolicy) problems.push({ code: 'no_policy', severity: 'info' });
  const rank = { danger: 0, warn: 1, info: 2 } as const;
  problems.sort((a, b) => rank[a.severity] - rank[b.severity]);

  return {
    period: report.period,
    policy,
    revenue_minor: revenue,
    revenue_parts: { services_minor: Number(report.completed_service_sales.amount_minor), products_minor: Number(report.product_sales.amount_minor), hosting_minor: Number(report.hosting_revenue.net_minor) },
    spent_minor: spent,
    profit_minor: profit,
    targets_total_bp: totalTargets,
    rows,
    problems,
    costs_complete: report.profit.status !== 'costs_incomplete',
  };
}
