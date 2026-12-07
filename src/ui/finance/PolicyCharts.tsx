'use client';

import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { SPLIT_CATEGORIES, type PolicyCategory } from '@/shared/schemas/finance-policy';
import { CategoryChart, type ChartDatum } from '../analytics/CategoryChart';
import { Select } from '../components/form';
import { Card } from '../components/layout';
import { useFmt } from '../commerce/common';
import type { Review } from './PolicyTab';

/** Fixed series slot per main category, so a category keeps its colour everywhere (policy page, report, dashboard). */
export const CATEGORY_SLOT: Record<PolicyCategory, number | 'rest'> = { salaries: 1, direct_costs: 2, operating: 3, products: 4, profit: 'rest' };

/** Main categories as amounts of the period's revenue; profit is the remainder slice. */
export function useCategoryData(review: Review | undefined): ChartDatum[] {
  const { t } = useI18n();
  if (!review) return [];
  return review.rows
    .filter((r) => r.category !== 'profit' || r.actual_minor > 0)
    .map((r) => ({ key: r.category, label: t(`fpolicy.cat.${r.category}`), value: r.actual_minor, target: r.budget_minor, slot: CATEGORY_SLOT[r.category] }));
}

/**
 * Task N3 on the financial-policies page: the main categories (target vs actual
 * as bars, or the split of revenue as a donut) and the sub-items of one
 * category, each switchable between bars, donut and table.
 */
export function PolicyCharts({ review }: { review: Review }) {
  const { t, pick } = useI18n();
  const { money } = useFmt();
  const fmt = (v: number) => money(v);
  const main = useCategoryData(review);
  const split = review.rows.filter((r) => (SPLIT_CATEGORIES as readonly string[]).includes(r.category) && r.items.length > 0);
  const [cat, setCat] = useState<string>('');
  const row = split.find((r) => r.category === cat) ?? split[0];
  const items: ChartDatum[] = row
    ? [
        ...row.items.map((i, n) => ({ key: i.id, label: pick(i.name_ar, i.name_en), value: i.actual_minor, target: i.budget_minor, slot: n + 1 })),
        ...(row.unassigned_minor && row.unassigned_minor > 0 ? [{ key: 'unassigned', label: t('fpolicy.chart_unassigned'), value: row.unassigned_minor, slot: 'rest' as const }] : []),
      ]
    : [];

  return (
    <Card title={t('fpolicy.charts')}>
      <div className="grid gap-6 lg:grid-cols-2" data-testid="policy-charts">
        <CategoryChart title={t('fpolicy.chart_categories')} data={main} format={fmt} shareBase={review.revenue_minor} testId="policy-chart-main" />
        {row ? (
          <CategoryChart title={t('fpolicy.chart_items', { category: t(`fpolicy.cat.${row.category}`) })} data={items} format={fmt} defaultKind="donut" testId="policy-chart-items"
            actions={split.length > 1 ? (
              <Select aria-label={t('fpolicy.chart_pick')} value={row.category} onChange={(e) => setCat(e.target.value)} className="h-8 w-auto py-0 text-xs" data-testid="policy-chart-pick">
                {split.map((r) => <option key={r.category} value={r.category}>{t(`fpolicy.cat.${r.category}`)}</option>)}
              </Select>
            ) : null} />
        ) : null}
      </div>
    </Card>
  );
}
