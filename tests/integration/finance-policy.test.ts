import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { futureDate, makeSalon } from '../helpers/salon';
import { addMember } from '../helpers/commerce';
import { withTenant } from '@/server/db/client';
import { post } from '@/server/domains/finance/journal';
import * as policy from '@/app/api/v1/t/[tenantSlug]/finance/policy/route';
import * as review from '@/app/api/v1/t/[tenantSlug]/finance/policy/review/route';
import * as expenses from '@/app/api/v1/t/[tenantSlug]/finance/expenses/route';
import * as expenseItem from '@/app/api/v1/t/[tenantSlug]/finance/expenses/[id]/item/route';

type Row = { category: string; target_bp: number | null; actual_minor: number; actual_bp: number | null; budget_minor: number | null; remaining_minor: number | null; status: string;
  items: Array<{ id: string; name_ar: string | null; name_en: string | null; share_bp: number; auto_source: string | null; target_bp: number | null; actual_minor: number; budget_minor: number | null; status: string }>; unassigned_minor: number | null; allocated_bp: number };
type Problem = { code: string; severity: string; category?: string; amount_minor?: number; total_bp?: number; actual_bp?: number | null };
type Review = { revenue_minor: number; spent_minor: number; profit_minor: number; targets_total_bp: number; rows: Row[]; problems: Problem[] };

/**
 * Task M6: financial policies as a share of revenue, against the actual ledger.
 * Revenue and closed-payroll salaries are posted to the journal directly (the same
 * double-entry the booking and payroll flows post); expenses go through the API.
 */
describe('financial policies (task M6)', () => {
  it('compares targets with the actuals and lists over-limit, near-limit, profit and total problems', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const today = futureDate(0);
    const q = { from: today, to: today };

    // Nothing set yet.
    const empty = await s.owner.call(policy.GET, { params: p });
    expect(empty.status).toBe(200);
    expect(empty.body.data).toMatchObject({ salaries_bp: null, profit_bp: null, tolerance_bp: 200 });
    const r0 = (await s.owner.call(review.GET, { params: p, query: q })).body.data as Review;
    expect(r0.problems.map((x) => x.code)).toEqual(expect.arrayContaining(['no_policy', 'no_revenue']));

    // The owner's example: salaries 10%, direct costs 20%, operating 15%, products 30%, profit 40%.
    const set = await s.owner.call(policy.PUT, { method: 'PUT', params: p, body: { salaries_bp: 1000, direct_costs_bp: 2000, operating_bp: 1500, products_bp: 3000, profit_bp: 4000 } });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    expect(set.body.data).toMatchObject({ salaries_bp: 1000, profit_bp: 4000, tolerance_bp: 200 });
    const audited = await withTenant(s.tenantId, (trx) => trx.selectFrom('audit_logs').select('data').where('action', '=', 'finance.policy_set').executeTakeFirstOrThrow());
    expect((audited.data as { after: Record<string, number> }).after.salaries).toBe(1000);

    // Actuals today: revenue 1,000 SAR; salaries 150; supplies 50; rent 100.
    await withTenant(s.tenantId, async (trx) => {
      await post(trx, s.tenantId, { type: 'test_revenue', id: randomUUID() }, [{ account: 'cash_on_hand', debit: 100000 }, { account: 'service_revenue', credit: 100000 }]);
      await post(trx, s.tenantId, { type: 'test_payroll', id: randomUUID() }, [{ account: 'salaries_expense', debit: 15000 }, { account: 'payroll_payable', credit: 15000 }]);
    });
    expect((await s.owner.call(expenses.POST, { params: p, body: { category: 'supplies', amount_minor: 5000, incurred_on: today } })).status).toBe(201);
    expect((await s.owner.call(expenses.POST, { params: p, body: { category: 'rent', amount_minor: 10000, incurred_on: today } })).status).toBe(201);

    const r1 = (await s.owner.call(review.GET, { params: p, query: q })).body.data as Review;
    expect(r1.revenue_minor).toBe(100000);
    expect(r1.spent_minor).toBe(30000);
    expect(r1.profit_minor).toBe(70000);
    const row = (c: string, r: Review) => r.rows.find((x) => x.category === c)!;
    expect(row('salaries', r1)).toMatchObject({ actual_bp: 1500, target_bp: 1000, budget_minor: 10000, remaining_minor: -5000, status: 'over' });
    expect(row('direct_costs', r1)).toMatchObject({ actual_bp: 500, status: 'ok', remaining_minor: 15000 });
    expect(row('operating', r1)).toMatchObject({ actual_bp: 1000, status: 'ok' });
    expect(row('products', r1)).toMatchObject({ actual_bp: 0, status: 'ok' });
    expect(row('profit', r1)).toMatchObject({ actual_bp: 7000, target_bp: 4000, status: 'above', remaining_minor: 30000 });
    const codes1 = r1.problems.map((x) => x.code);
    expect(codes1[0]).toBe('over_target'); // the most serious first
    expect(r1.problems.find((x) => x.code === 'over_target')).toMatchObject({ category: 'salaries', amount_minor: 5000, severity: 'danger' });
    expect(codes1).toEqual(expect.arrayContaining(['profit_above_target', 'targets_exceed_revenue']));
    expect(r1.problems.find((x) => x.code === 'targets_exceed_revenue')!.total_bp).toBe(11500);
    expect(codes1).not.toContain('no_policy');
    expect(codes1).not.toContain('loss');

    // Salaries at 14% (+2% margin): 15% is close to the limit, not over it.
    await s.owner.call(policy.PUT, { method: 'PUT', params: p, body: { salaries_bp: 1400, direct_costs_bp: 2000, operating_bp: 1500, products_bp: 3000, profit_bp: 4000 } });
    const r2 = (await s.owner.call(review.GET, { params: p, query: q })).body.data as Review;
    expect(row('salaries', r2).status).toBe('at_limit');
    expect(r2.problems.find((x) => x.code === 'at_limit')).toMatchObject({ category: 'salaries', severity: 'warn' });

    // A big rent bill: operating over, profit below target, and a loss.
    expect((await s.owner.call(expenses.POST, { params: p, body: { category: 'rent', amount_minor: 80000, incurred_on: today } })).status).toBe(201);
    const r3 = (await s.owner.call(review.GET, { params: p, query: q })).body.data as Review;
    expect(r3.profit_minor).toBe(-10000);
    expect(row('operating', r3)).toMatchObject({ actual_bp: 9000, status: 'over' });
    expect(row('profit', r3).status).toBe('below');
    const codes3 = r3.problems.map((x) => x.code);
    expect(codes3).toEqual(expect.arrayContaining(['over_target', 'profit_below_target', 'loss']));
    expect(r3.problems.find((x) => x.code === 'loss')!.amount_minor).toBe(10000);
    expect(codes3).not.toContain('profit_above_target');

    // A category left empty has no target.
    await s.owner.call(policy.PUT, { method: 'PUT', params: p, body: { salaries_bp: 1400, profit_bp: 4000 } });
    const r4 = (await s.owner.call(review.GET, { params: p, query: q })).body.data as Review;
    expect(row('operating', r4)).toMatchObject({ target_bp: null, budget_minor: null, status: 'no_target' });
    expect(r4.problems.some((x) => x.code === 'over_target' && x.category === 'operating')).toBe(false);
  });

  it('validates input and follows roles', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const today = futureDate(0);
    expect((await s.owner.call(policy.PUT, { method: 'PUT', params: p, body: { salaries_bp: 10001 } })).status).toBe(422);
    expect((await s.owner.call(policy.PUT, { method: 'PUT', params: p, body: { salaries_bp: -1 } })).status).toBe(422);
    expect((await s.owner.call(policy.PUT, { method: 'PUT', params: p, body: { tolerance_bp: 5000 } })).status).toBe(422);
    expect((await s.owner.call(review.GET, { params: p, query: { from: today, to: futureDate(-3) } })).status).toBe(422);

    const rec = await addMember(s.owner, s.slug, 'receptionist');
    expect((await rec.call(policy.GET, { params: p })).status).toBe(403);
    expect((await rec.call(review.GET, { params: p, query: { from: today, to: today } })).status).toBe(403);
    expect((await rec.call(policy.PUT, { method: 'PUT', params: p, body: { salaries_bp: 1000 } })).status).toBe(403);

    // The finance role (accountant) may read and set them.
    const fin = await addMember(s.owner, s.slug, 'finance');
    expect((await fin.call(review.GET, { params: p, query: { from: today, to: today } })).status).toBe(200);
    expect((await fin.call(policy.PUT, { method: 'PUT', params: p, body: { salaries_bp: 1200, profit_bp: 3000 } })).status).toBe(200);
    expect((await s.owner.call(policy.GET, { params: p })).body.data).toMatchObject({ salaries_bp: 1200, profit_bp: 3000 });
  });

  it('splits a category into sub-items (share of the parent) and compares each with its actual (task N2)', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const today = futureDate(0);
    const q = { from: today, to: today };
    const put = (body: Record<string, unknown>) => s.owner.call(policy.PUT, { method: 'PUT', params: p, body });
    const base = { salaries_bp: 1000, direct_costs_bp: 2000, operating_bp: 1500, products_bp: 3000, profit_bp: 4000 };

    // Over 100% of the parent, a source in the wrong category, and duplicate sources are refused.
    expect((await put({ ...base, items: [{ category: 'direct_costs', name_en: 'Tools', share_bp: 6000 }, { category: 'direct_costs', name_en: 'Materials', share_bp: 5000 }] })).status).toBe(422);
    expect((await put({ ...base, items: [{ category: 'operating', name_en: 'X', share_bp: 1000, auto_source: 'materials' }] })).status).toBe(422);
    expect((await put({ ...base, items: [{ category: 'salaries', share_bp: 1000 }] })).status).toBe(422); // no name

    // Direct costs: tools 30% + materials 70% (materials consumed come in automatically). Operating: rent 60%, marketing 20%.
    const set = await put({ ...base, items: [
      { category: 'direct_costs', name_ar: 'أدوات', name_en: 'Tools', share_bp: 3000 },
      { category: 'direct_costs', name_ar: 'مواد', name_en: 'Materials', share_bp: 7000, auto_source: 'materials' },
      { category: 'operating', name_en: 'Rent', share_bp: 6000 },
      { category: 'operating', name_en: 'Marketing', share_bp: 2000 },
    ] });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const items = set.body.data.items as Array<{ id: string; name_en: string; category: string; share_bp: number; auto_source: string | null }>;
    expect(items.map((i) => [i.category, i.name_en, i.share_bp])).toEqual([
      ['direct_costs', 'Tools', 3000], ['direct_costs', 'Materials', 7000], ['operating', 'Rent', 6000], ['operating', 'Marketing', 2000],
    ]);
    const id = (n: string) => items.find((i) => i.name_en === n)!.id;

    // Revenue 1,000 SAR. Supplies 80 → Tools (budget 20% × 30% = 6% = 60 → over). Rent 50 → Rent (budget 15% × 60% = 90 → ok).
    // Marketing 20 left unassigned. A rent expense cannot go to a direct-costs sub-item.
    await withTenant(s.tenantId, (trx) => post(trx, s.tenantId, { type: 'test_revenue', id: randomUUID() }, [{ account: 'cash_on_hand', debit: 100000 }, { account: 'service_revenue', credit: 100000 }]));
    const ex = (body: Record<string, unknown>) => s.owner.call(expenses.POST, { params: p, body: { incurred_on: today, ...body } });
    expect((await ex({ category: 'supplies', amount_minor: 8000, policy_item_id: id('Tools') })).status).toBe(201);
    expect((await ex({ category: 'rent', amount_minor: 5000, policy_item_id: id('Rent') })).status).toBe(201);
    const mismatch = await ex({ category: 'rent', amount_minor: 100, policy_item_id: id('Tools') });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error.code).toBe('policy_item_category_mismatch');
    const mkt = await ex({ category: 'marketing', amount_minor: 2000 });
    expect(mkt.status).toBe(201);
    // A salaries expense counts toward the salaries category (M6 fix).
    expect((await ex({ category: 'salaries', amount_minor: 3000 })).status).toBe(201);

    type Item = { id: string; name_en: string; target_bp: number | null; budget_minor: number | null; actual_minor: number; remaining_minor: number | null; status: string; share_of_parent_bp: number | null };
    type R = Review & { rows: Array<Row & { items: Item[]; allocated_bp: number; unassigned_minor: number | null }> };
    const r1 = (await s.owner.call(review.GET, { params: p, query: q })).body.data as R;
    const row = (c: string, r: R) => r.rows.find((x) => x.category === c)!;
    const item = (c: string, n: string, r: R) => row(c, r).items.find((i) => i.name_en === n)!;
    expect(row('salaries', r1).actual_minor).toBe(3000);
    expect(row('direct_costs', r1)).toMatchObject({ actual_minor: 8000, allocated_bp: 10000, unassigned_minor: 0 });
    expect(item('direct_costs', 'Tools', r1)).toMatchObject({ target_bp: 600, budget_minor: 6000, actual_minor: 8000, remaining_minor: -2000, status: 'over', share_of_parent_bp: 10000 });
    expect(item('direct_costs', 'Materials', r1)).toMatchObject({ target_bp: 1400, budget_minor: 14000, actual_minor: 0, status: 'ok' });
    expect(item('operating', 'Rent', r1)).toMatchObject({ budget_minor: 9000, actual_minor: 5000, status: 'ok' });
    expect(row('operating', r1)).toMatchObject({ actual_minor: 7000, allocated_bp: 8000, unassigned_minor: 2000 });
    const over = r1.problems.find((x) => x.code === 'item_over_target') as Problem & { item_name_en: string };
    expect(over).toMatchObject({ severity: 'danger', category: 'direct_costs', item_name_en: 'Tools', amount_minor: 2000 });

    // Reassigning the marketing expense moves it out of "unassigned".
    const re = await s.owner.call(expenseItem.PUT, { method: 'PUT', params: { ...p, id: mkt.body.data.id }, body: { policy_item_id: id('Marketing') } });
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    const r2 = (await s.owner.call(review.GET, { params: p, query: q })).body.data as R;
    expect(row('operating', r2).unassigned_minor).toBe(0);
    expect(item('operating', 'Marketing', r2)).toMatchObject({ actual_minor: 2000, budget_minor: 3000 });
    expect((await s.owner.call(expenseItem.PUT, { method: 'PUT', params: { ...p, id: mkt.body.data.id }, body: { policy_item_id: id('Tools') } })).status).toBe(422);

    // Renaming / resizing keeps the id; leaving one out removes it — archived (expenses keep pointing at it), not deleted.
    const again = await put({ ...base, items: [
      { id: id('Tools'), category: 'direct_costs', name_en: 'Tools & equipment', share_bp: 4000 },
      { id: id('Materials'), category: 'direct_costs', name_en: 'Materials', share_bp: 6000, auto_source: 'materials' },
      { id: id('Rent'), category: 'operating', name_en: 'Rent', share_bp: 6000 },
    ] });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((again.body.data.items as Item[]).map((i) => i.name_en)).toEqual(['Tools & equipment', 'Materials', 'Rent']);
    const archived = await withTenant(s.tenantId, (trx) => trx.selectFrom('finance_policy_items').select(['name_en', 'archived_at']).where('id', '=', id('Marketing')).executeTakeFirstOrThrow());
    expect(archived.archived_at).not.toBeNull();
    // A sub-item cannot jump to another category.
    const moved = await put({ ...base, items: [{ id: id('Rent'), category: 'salaries', name_en: 'Rent', share_bp: 6000 }] });
    expect(moved.status).toBe(422);
    expect(moved.body.error.code).toBe('policy_item_category_locked');
    // Saving without `items` keeps them as they are.
    expect((await put({ ...base, salaries_bp: 1200 })).body.data.items).toHaveLength(3);
    // The DB refuses a source in the wrong category even without the service.
    await expect(withTenant(s.tenantId, (trx) => trx.insertInto('finance_policy_items').values({ tenant_id: s.tenantId, category: 'operating', name_en: 'Bad', share_bp: 1, auto_source: 'payroll' }).execute())).rejects.toThrow();
  });
});
