import type { z } from 'zod';
import { sql } from 'kysely';
import { withTenant, type Tx } from '../../db/client';
import { Errors } from '../../http/errors';
import { audit, type AuditActor } from '../../infra/audit';
import type { TenantAccess } from '../../tenancy/access';
import { financeReport } from './service';
import { POLICY_CATEGORIES, type AutoSource, type PolicyCategory, type SplitCategory, type financePolicyInput } from '@/shared/schemas/finance-policy';

/**
 * Task M6 — financial policies («السياسات المالية»), and task N2 — sub-items.
 * The owner sets, as a share of REVENUE, how much each spending category may take
 * and the profit share she aims for. Each spending category can be split into her
 * own sub-items, each a share of the PARENT (e.g. direct costs 20% → tools 30% +
 * materials 70%). For any period the actual figures (from the same ledger as the
 * finance report) are compared with those targets and the problems are listed.
 *
 * Category mapping (shown on the page so the owner knows what each one holds):
 *  - salaries:     closed-payroll salaries + commissions + "salaries" expenses;
 *  - direct_costs: materials consumed in services + "supplies" expenses;
 *  - operating:    rent, utilities, marketing, equipment, fees, other expenses + hosting expense;
 *  - products:     cost of products sold;
 *  - profit:       revenue − all of the above.
 * Revenue = completed service sales + product sales + net hosting revenue (accrual, net of tax).
 * A sub-item's actual = the expenses assigned to it + its automatic ledger source, if any;
 * what no sub-item holds is shown as "unassigned" so the parts always add up to the parent.
 */

const SALARY_EXPENSES = ['salaries'];
const OPERATING_EXPENSES = ['rent', 'utilities', 'marketing', 'equipment', 'fees', 'other'];
const DIRECT_EXPENSES = ['supplies'];

export type PolicyItem = { id: string; category: SplitCategory; name_ar: string | null; name_en: string | null; share_bp: number; auto_source: AutoSource | null; sort: number };
export type PolicyRow = Record<`${PolicyCategory}_bp`, number | null> & { tolerance_bp: number; updated_at: Date | null; items: PolicyItem[] };

async function readPolicy(trx: Tx): Promise<PolicyRow> {
  const p = await trx.selectFrom('finance_policies').selectAll().executeTakeFirst();
  const items = await trx.selectFrom('finance_policy_items').select(['id', 'category', 'name_ar', 'name_en', 'share_bp', 'auto_source', 'sort'])
    .where('archived_at', 'is', null).orderBy('category').orderBy('sort').orderBy('created_at').execute();
  return {
    salaries_bp: p?.salaries_bp ?? null, direct_costs_bp: p?.direct_costs_bp ?? null, operating_bp: p?.operating_bp ?? null,
    products_bp: p?.products_bp ?? null, profit_bp: p?.profit_bp ?? null, tolerance_bp: p?.tolerance_bp ?? 200, updated_at: p?.updated_at ?? null,
    items: items.map((i) => ({ ...i, category: i.category as SplitCategory, auto_source: (i.auto_source as AutoSource | null) ?? null })),
  };
}

export async function getFinancePolicy(access: TenantAccess): Promise<PolicyRow> {
  return withTenant(access.tenantId, readPolicy);
}

export async function setFinancePolicy(access: TenantAccess, actor: AuditActor, input: z.infer<typeof financePolicyInput>) {
  return withTenant(access.tenantId, async (trx) => {
    const values = {
      salaries_bp: input.salaries_bp ?? null, direct_costs_bp: input.direct_costs_bp ?? null, operating_bp: input.operating_bp ?? null,
      products_bp: input.products_bp ?? null, profit_bp: input.profit_bp ?? null, tolerance_bp: input.tolerance_bp ?? 200,
      updated_by: actor.userId, updated_at: new Date(),
    };
    // Make sure the policy row exists, then lock it: concurrent saves queue here, so the
    // sub-items are read and replaced by one save at a time ("≤ 100% of the parent" holds).
    await trx.insertInto('finance_policies').values({ tenant_id: access.tenantId, tolerance_bp: 200 }).onConflict((oc) => oc.column('tenant_id').doNothing()).execute();
    await sql`select 1 from finance_policies where tenant_id = ${access.tenantId} for update`.execute(trx);
    const before = await readPolicy(trx);
    await trx.updateTable('finance_policies').set(values).where('tenant_id', '=', access.tenantId).execute();
    if (input.items) await replaceItems(trx, access.tenantId, before.items, input.items);
    const after = await readPolicy(trx);
    await audit(trx, actor, 'finance.policy_set', {
      tenantId: access.tenantId, targetType: 'finance_policy', targetId: access.tenantId,
      data: {
        before: Object.fromEntries(POLICY_CATEGORIES.map((c) => [c, before[`${c}_bp`]])), after: Object.fromEntries(POLICY_CATEGORIES.map((c) => [c, after[`${c}_bp`]])),
        tolerance_bp: after.tolerance_bp,
        items: after.items.map((i) => ({ category: i.category, name: i.name_ar ?? i.name_en, share_bp: i.share_bp, auto_source: i.auto_source })),
      },
    });
    return after;
  });
}

/**
 * Upserts the sent sub-items; the ones left out are archived when expenses point at
 * them (history keeps its label) and deleted otherwise. Sources move freely between
 * items in one save: kept rows release theirs before any row takes one.
 */
async function replaceItems(trx: Tx, tenantId: string, current: PolicyItem[], items: NonNullable<z.infer<typeof financePolicyInput>['items']>) {
  const known = new Set(current.map((i) => i.id));
  for (const i of items) if (i.id && !known.has(i.id)) throw Errors.notFound('policy_item');
  const keep = new Set(items.map((i) => i.id).filter(Boolean) as string[]);
  const gone = current.filter((i) => !keep.has(i.id)).map((i) => i.id);
  if (gone.length) {
    const used = new Set((await trx.selectFrom('expenses').select('policy_item_id').distinct().where('policy_item_id', 'in', gone).execute()).map((r) => r.policy_item_id));
    const archive = gone.filter((id) => used.has(id));
    const drop = gone.filter((id) => !used.has(id));
    if (archive.length) await trx.updateTable('finance_policy_items').set({ archived_at: new Date(), auto_source: null, updated_at: new Date() }).where('id', 'in', archive).execute();
    if (drop.length) await trx.deleteFrom('finance_policy_items').where('id', 'in', drop).execute();
  }
  if (keep.size) await trx.updateTable('finance_policy_items').set({ auto_source: null }).where('id', 'in', [...keep]).execute();
  for (const [sort, i] of items.entries()) {
    const row = { category: i.category, name_ar: i.name_ar ?? null, name_en: i.name_en ?? null, share_bp: i.share_bp, auto_source: i.auto_source ?? null, sort, updated_at: new Date() };
    if (i.id) {
      // Moving a sub-item to another category would silently re-file its expenses.
      if (current.find((c) => c.id === i.id)!.category !== i.category) throw Errors.invalid('policy_item_category_locked', 'A sub-item cannot move to another category');
      await trx.updateTable('finance_policy_items').set(row).where('id', '=', i.id).execute();
    } else {
      await trx.insertInto('finance_policy_items').values({ tenant_id: tenantId, ...row }).execute();
    }
  }
}

export type PolicyProblem = {
  code: 'over_target' | 'at_limit' | 'profit_below_target' | 'profit_above_target' | 'loss' | 'targets_exceed_revenue' | 'no_revenue' | 'costs_incomplete' | 'no_policy'
    | 'item_over_target' | 'item_at_limit';
  severity: 'danger' | 'warn' | 'info';
  category?: PolicyCategory;
  item_id?: string; item_name_ar?: string | null; item_name_en?: string | null;
  actual_bp?: number | null; target_bp?: number | null; amount_minor?: number; total_bp?: number; missing?: string[];
};

type Status = 'no_target' | 'ok' | 'at_limit' | 'over' | 'below' | 'above';
const bpOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 10000) : null);

/** Actual vs target for a period, with the problems found (most serious first). */
export async function financePolicyReview(access: TenantAccess, from: string, to: string) {
  const [policy, report, assigned] = await Promise.all([
    getFinancePolicy(access), financeReport(access, from, to),
    withTenant(access.tenantId, (trx) => trx.selectFrom('expenses').select(['policy_item_id', sql<number>`coalesce(sum(amount_minor), 0)::bigint`.as('v')])
      .where('voided_at', 'is', null).where('policy_item_id', 'is not', null).where('incurred_on', '>=', from).where('incurred_on', '<=', to)
      .groupBy('policy_item_id').execute()),
  ]);
  const exp = new Map(report.expenses.by_category.map((e) => [e.category, Number(e.v)]));
  const sumExp = (cats: string[]) => cats.reduce((a, c) => a + (exp.get(c) ?? 0), 0);
  const revenue = Number(report.completed_service_sales.amount_minor) + Number(report.product_sales.amount_minor) + Number(report.hosting_revenue.net_minor);
  const source: Record<AutoSource, number> = {
    payroll: Number(report.salaries.amount_minor), commissions: Number(report.commissions.amount_minor), materials: Number(report.material_costs.amount_minor),
    product_costs: Number(report.product_costs.amount_minor), hosting_expense: Number(report.hosting_expense.amount_minor),
  };
  const actual: Record<SplitCategory, number> = {
    salaries: source.payroll + source.commissions + sumExp(SALARY_EXPENSES),
    direct_costs: source.materials + sumExp(DIRECT_EXPENSES),
    operating: sumExp(OPERATING_EXPENSES) + source.hosting_expense,
    products: source.product_costs,
  };
  const spent = Object.values(actual).reduce((a, b) => a + b, 0);
  const profit = revenue - spent;
  const tol = policy.tolerance_bp;
  const problems: PolicyProblem[] = [];
  const hasPolicy = POLICY_CATEGORIES.some((c) => policy[`${c}_bp`] !== null) || policy.items.length > 0;
  const byItem = new Map(assigned.map((a) => [a.policy_item_id!, Number(a.v)]));

  const statusOf = (share: number | null, target: number | null, margin: number, isProfit = false): Status => {
    if (target === null || share === null) return 'no_target';
    if (isProfit) return share < target ? 'below' : share > target + margin ? 'above' : 'ok';
    return share > target + margin ? 'over' : share > target ? 'at_limit' : 'ok';
  };

  const rows = POLICY_CATEGORIES.map((c) => {
    const amount = c === 'profit' ? profit : actual[c];
    const target = policy[`${c}_bp`];
    const share = bpOf(amount, revenue);
    const budget = target === null ? null : Math.round((revenue * target) / 10000);
    const status = statusOf(share, target, tol, c === 'profit');
    if (status === 'over') problems.push({ code: 'over_target', severity: 'danger', category: c, actual_bp: share, target_bp: target, amount_minor: amount - (budget ?? 0) });
    if (status === 'at_limit') problems.push({ code: 'at_limit', severity: 'warn', category: c, actual_bp: share, target_bp: target, amount_minor: amount - (budget ?? 0) });
    if (status === 'below') problems.push({ code: 'profit_below_target', severity: 'danger', category: c, actual_bp: share, target_bp: target, amount_minor: (budget ?? 0) - amount });
    if (status === 'above') problems.push({ code: 'profit_above_target', severity: 'info', category: c, actual_bp: share, target_bp: target, amount_minor: amount - (budget ?? 0) });

    // Sub-items: each a share of the parent; its target share of revenue = parent target × share.
    const items = c === 'profit' ? [] : policy.items.filter((i) => i.category === c).map((i) => {
      const itemActual = (byItem.get(i.id) ?? 0) + (i.auto_source ? source[i.auto_source] : 0);
      const itemTarget = target === null ? null : Math.round((target * i.share_bp) / 10000);
      const itemShare = bpOf(itemActual, revenue);
      const itemBudget = budget === null ? null : Math.round((budget * i.share_bp) / 10000);
      // The alert margin scales with the sub-item's size (2% of revenue would swamp a small one).
      const st = statusOf(itemShare, itemTarget, Math.round((tol * i.share_bp) / 10000));
      const named = { item_id: i.id, item_name_ar: i.name_ar, item_name_en: i.name_en, category: c };
      if (st === 'over') problems.push({ code: 'item_over_target', severity: 'danger', ...named, actual_bp: itemShare, target_bp: itemTarget, amount_minor: itemActual - (itemBudget ?? 0) });
      if (st === 'at_limit') problems.push({ code: 'item_at_limit', severity: 'warn', ...named, actual_bp: itemShare, target_bp: itemTarget, amount_minor: itemActual - (itemBudget ?? 0) });
      return {
        id: i.id, name_ar: i.name_ar, name_en: i.name_en, share_bp: i.share_bp, auto_source: i.auto_source,
        target_bp: itemTarget, actual_minor: itemActual, actual_bp: itemShare, share_of_parent_bp: bpOf(itemActual, amount),
        budget_minor: itemBudget, remaining_minor: itemBudget === null ? null : itemBudget - itemActual, status: st,
      };
    });
    return {
      category: c, target_bp: target, actual_minor: amount, actual_bp: share, budget_minor: budget,
      remaining_minor: budget === null ? null : c === 'profit' ? amount - budget : budget - amount, status,
      items,
      allocated_bp: items.reduce((a, i) => a + i.share_bp, 0),
      unassigned_minor: c === 'profit' ? null : amount - items.reduce((a, i) => a + i.actual_minor, 0),
    };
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
