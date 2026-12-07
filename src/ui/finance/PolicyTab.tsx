'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Scale } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { POLICY_CATEGORIES, type PolicyCategory } from '@/shared/schemas/finance-policy';
import { api } from '../api';
import { useApiQuery, useErrorMessage } from '../hooks';
import { Button } from '../components/button';
import { Field, Input } from '../components/form';
import { Alert, Badge, ErrorState, LoadingState } from '../components/feedback';
import { Card } from '../components/layout';
import { Drawer } from '../components/overlay';
import { useToast } from '../components/toast';
import { cx } from '../components/cx';
import { useAccess } from '../shell/access-context';
import { useFmt } from '../commerce/common';
import { PeriodPicker, usePeriod } from './common';

type Policy = Record<`${PolicyCategory}_bp`, number | null> & { tolerance_bp: number; updated_at: string | null };
type Row = { category: PolicyCategory; target_bp: number | null; actual_minor: number; actual_bp: number | null; budget_minor: number | null; remaining_minor: number | null; status: 'no_target' | 'ok' | 'at_limit' | 'over' | 'below' | 'above' };
type Problem = { code: string; severity: 'danger' | 'warn' | 'info'; category?: PolicyCategory; actual_bp?: number | null; target_bp?: number | null; amount_minor?: number; total_bp?: number; missing?: string[] };
type Review = {
  period: { from: string; to: string }; policy: Policy; revenue_minor: number; revenue_parts: { services_minor: number; products_minor: number; hosting_minor: number };
  spent_minor: number; profit_minor: number; targets_total_bp: number; rows: Row[]; problems: Problem[]; costs_complete: boolean;
};

const pct = (bp: number | null | undefined) => (bp === null || bp === undefined ? '—' : `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);

/**
 * «السياسات المالية» (task M6): the owner's target share of revenue per category,
 * compared with the actual figures of a period, with the problems listed.
 */
export function PolicyTab() {
  const { t } = useI18n();
  const access = useAccess();
  const { money } = useFmt();
  const { period, setPeriod, valid } = usePeriod('this_month');
  const q = useApiQuery<Review>(['finance-policy', access.slug, period.from, period.to], valid ? access.api(`/finance/policy/review?from=${period.from}&to=${period.to}`) : null);
  const [edit, setEdit] = useState(false);
  const canEdit = access.can('finance.manage') && !access.readOnly;

  return (
    <div className="flex flex-col gap-4" data-testid="policy-tab">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PeriodPicker value={period} onChange={setPeriod} />
        {canEdit ? <Button icon={<Scale className="size-4" aria-hidden />} onClick={() => setEdit(true)}>{t('fpolicy.edit')}</Button> : null}
      </div>
      <p className="text-sm text-ink-muted">{t('fpolicy.hint')}</p>
      {q.isLoading ? <LoadingState rows={5} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data ? null : (
        <>
          <section aria-labelledby="fp-problems" className="flex flex-col gap-2">
            <h2 id="fp-problems" className="font-semibold text-heading">{t('fpolicy.problems')}</h2>
            {!q.data.problems.some((p) => p.severity !== 'info' || p.code === 'no_policy' || p.code === 'no_revenue') ? (
              <Alert tone="ok" title={t('fpolicy.all_good')} />
            ) : null}
            <ul className="flex flex-col gap-2" data-testid="policy-problems">
              {q.data.problems.map((p, i) => (
                <li key={i}><Alert tone={p.severity === 'danger' ? 'danger' : p.severity === 'warn' ? 'warn' : 'info'} title={t(`fpolicy.p.${p.code}.title`, {
                  category: p.category ? t(`fpolicy.cat.${p.category}`) : '', actual: pct(p.actual_bp), target: pct(p.target_bp), total: pct(p.total_bp),
                })}>{t(`fpolicy.p.${p.code}.body`, { amount: money(p.amount_minor ?? 0), actual: pct(p.actual_bp), target: pct(p.target_bp) })}</Alert></li>
              ))}
            </ul>
          </section>

          <div className="grid gap-3 sm:grid-cols-3">
            <Card><p className="text-xs text-ink-muted">{t('fpolicy.revenue')}</p><p className="text-xl font-semibold text-heading">{money(q.data.revenue_minor)}</p></Card>
            <Card><p className="text-xs text-ink-muted">{t('fpolicy.spent')}</p><p className="text-xl font-semibold text-heading">{money(q.data.spent_minor)}</p></Card>
            <Card><p className="text-xs text-ink-muted">{t('fpolicy.cat.profit')}</p><p className={cx('text-xl font-semibold', q.data.profit_minor < 0 ? 'text-danger' : 'text-heading')}>{money(q.data.profit_minor)}</p></Card>
          </div>

          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full text-sm" data-testid="policy-table">
              <caption className="sr-only">{t('fpolicy.table')}</caption>
              <thead className="bg-surface-muted text-xs text-ink-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t('fpolicy.category')}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t('fpolicy.target')}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t('fpolicy.actual')}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t('fpolicy.amount')}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t('fpolicy.budget')}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t('fpolicy.remaining')}</th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">{t('fpolicy.status_h')}</th>
                </tr>
              </thead>
              <tbody>
                {q.data.rows.map((r) => {
                  const barMax = Math.max(r.actual_bp ?? 0, r.target_bp ?? 0, 1);
                  return (
                    <tr key={r.category} className="border-t border-line" data-testid={`policy-row-${r.category}`}>
                      <th scope="row" className="px-3 py-2 text-start font-medium">
                        {t(`fpolicy.cat.${r.category}`)}
                        <span className="block text-[11px] font-normal text-ink-muted">{t(`fpolicy.includes.${r.category}`)}</span>
                      </th>
                      <td className="px-3 py-2" dir="ltr">{pct(r.target_bp)}</td>
                      <td className="px-3 py-2">
                        <span dir="ltr" className="font-medium">{pct(r.actual_bp)}</span>
                        {r.target_bp !== null && r.actual_bp !== null ? (
                          <span className="mt-1 block h-1.5 w-28 rounded-full bg-surface-muted" aria-hidden>
                            <span className={cx('block h-1.5 rounded-full', r.status === 'over' || r.status === 'below' ? 'bg-danger' : r.status === 'at_limit' ? 'bg-warn' : 'bg-ok')}
                              style={{ width: `${Math.min(100, (Math.max(0, r.actual_bp) / barMax) * 100)}%` }} />
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">{money(r.actual_minor)}</td>
                      <td className="px-3 py-2">{r.budget_minor === null ? '—' : money(r.budget_minor)}</td>
                      <td className={cx('px-3 py-2', (r.remaining_minor ?? 0) < 0 && 'text-danger')}>{r.remaining_minor === null ? '—' : money(r.remaining_minor)}</td>
                      <td className="px-3 py-2"><Badge tone={r.status === 'over' || r.status === 'below' ? 'danger' : r.status === 'at_limit' ? 'warn' : r.status === 'no_target' ? 'neutral' : r.status === 'above' ? 'info' : 'ok'}>{t(`fpolicy.status.${r.status}`)}</Badge></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-ink-muted">{t('fpolicy.revenue_basis')}</p>
        </>
      )}
      {edit && q.data ? <PolicyDrawer policy={q.data.policy} onClose={() => setEdit(false)} /> : null}
    </div>
  );
}

function PolicyDrawer({ policy, onClose }: { policy: Policy; onClose: () => void }) {
  const { t } = useI18n();
  const access = useAccess();
  const qc = useQueryClient();
  const toast = useToast();
  const msg = useErrorMessage();
  const toStr = (bp: number | null) => (bp === null ? '' : String(bp / 100));
  const [v, setV] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(POLICY_CATEGORIES.map((c) => [c, toStr(policy[`${c}_bp`])])), tolerance: toStr(policy.tolerance_bp),
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const parse = (s: string) => (s.trim() === '' ? null : Math.round(Number(s) * 100));
  const invalid = Object.values(v).some((s) => s.trim() !== '' && (!Number.isFinite(Number(s)) || Number(s) < 0 || Number(s) > 100));
  const total = POLICY_CATEGORIES.reduce((a, c) => a + (parse(v[c] ?? '') ?? 0), 0);

  async function save() {
    setBusy(true); setErr(null);
    try {
      await api(access.api('/finance/policy'), { method: 'PUT', body: {
        ...Object.fromEntries(POLICY_CATEGORIES.map((c) => [`${c}_bp`, parse(v[c] ?? '')])), tolerance_bp: parse(v.tolerance ?? '') ?? 200,
      } });
      await qc.invalidateQueries({ queryKey: ['finance-policy', access.slug] });
      toast({ tone: 'ok', text: t('fpolicy.saved') });
      onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  return (
    <Drawer open onClose={onClose} title={t('fpolicy.edit')} footer={<>
      <Button variant="ghost" onClick={onClose}>{t('actions.cancel')}</Button>
      <Button loading={busy} disabled={invalid} onClick={save}>{t('actions.save')}</Button>
    </>}>
      <div className="flex flex-col gap-4">
        {err ? <Alert tone="danger">{msg(err)}</Alert> : null}
        <p className="text-sm text-ink-muted">{t('fpolicy.edit_hint')}</p>
        {POLICY_CATEGORIES.map((c) => (
          <Field key={c} label={`${t(`fpolicy.cat.${c}`)} (%)`} hint={t(`fpolicy.includes.${c}`)}>{(p) => (
            <Input {...p} type="number" inputMode="decimal" min={0} max={100} step={0.5} dir="ltr" value={v[c] ?? ''} onChange={(e) => setV({ ...v, [c]: e.target.value })} />
          )}</Field>
        ))}
        <Field label={t('fpolicy.tolerance')} hint={t('fpolicy.tolerance_hint')}>{(p) => (
          <Input {...p} type="number" inputMode="decimal" min={0} max={20} step={0.5} dir="ltr" value={v.tolerance ?? ''} onChange={(e) => setV({ ...v, tolerance: e.target.value })} />
        )}</Field>
        {total > 10000 ? <Alert tone="warn">{t('fpolicy.total_over', { total: pct(total) })}</Alert>
          : <p className="inline-flex items-center gap-1 text-xs text-ink-muted"><CheckCircle2 className="size-3.5" aria-hidden />{t('fpolicy.total', { total: pct(total) })}</p>}
      </div>
    </Drawer>
  );
}
