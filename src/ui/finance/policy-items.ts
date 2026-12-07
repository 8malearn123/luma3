'use client';

import { useCallback, useMemo } from 'react';
import { useI18n } from '@/i18n/client';
import { EXPENSE_POLICY_CATEGORY, type AutoSource, type PolicyCategory, type SplitCategory } from '@/shared/schemas/finance-policy';
import { useApiQuery } from '../hooks';
import { useAccess } from '../shell/access-context';

export type PolicyItem = { id: string; category: SplitCategory; name_ar: string | null; name_en: string | null; share_bp: number; auto_source: AutoSource | null; sort: number };
export type Policy = Record<`${PolicyCategory}_bp`, number | null> & { tolerance_bp: number; updated_at: string | null; items: PolicyItem[] };

/** Task N2: the owner's financial-policy sub-items (when the plan and the role allow reading them). */
export function usePolicyItems() {
  const access = useAccess();
  const { pick } = useI18n();
  const enabled = access.can('finance.view') && access.hasFeature('feature.finance_reports');
  const q = useApiQuery<Policy>(['finance-policy', access.slug, 'items'], enabled ? access.api('/finance/policy') : null);
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const nameOf = useCallback((i: { name_ar: string | null; name_en: string | null }) => pick(i.name_ar, i.name_en), [pick]);
  /** Sub-items an expense of this expense category may be assigned to. */
  const forExpense = useCallback((expenseCategory: string) => items.filter((i) => i.category === EXPENSE_POLICY_CATEGORY[expenseCategory]), [items]);
  return { enabled, items, nameOf, forExpense, byId: (id: string | null | undefined) => items.find((i) => i.id === id) };
}
