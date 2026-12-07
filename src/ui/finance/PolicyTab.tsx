'use client';

import { Fragment, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, CornerDownLeft, Plus, Scale, Trash2 } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { AUTO_SOURCES, POLICY_CATEGORIES, SPLIT_CATEGORIES, type AutoSource, type PolicyCategory, type SplitCategory } from '@/shared/schemas/finance-policy';
import { api } from '../api';
import { useApiQuery, useErrorMessage } from '../hooks';
import { Button, IconButton } from '../components/button';
import { Field, Input, Select } from '../components/form';
import { Alert, Badge, ErrorState, LoadingState } from '../components/feedback';
import { Card } from '../components/layout';
import { Drawer } from '../components/overlay';
import { useToast } from '../components/toast';
import { cx } from '../components/cx';
import { useAccess } from '../shell/access-context';
import { useFmt } from '../commerce/common';
import { PeriodPicker, usePeriod } from './common';
import type { Policy } from './policy-items';
import { PolicyCharts } from './PolicyCharts';

type Status = 'no_target' | 'ok' | 'at_limit' | 'over' | 'below' | 'above';
export type ReviewItem = {
  id: string; name_ar: string | null; name_en: string | null; share_bp: number; auto_source: AutoSource | null; target_bp: number | null; actual_minor: number;
  actual_bp: number | null; share_of_parent_bp: number | null; budget_minor: number | null; remaining_minor: number | null; status: Status;
};
export type ReviewRow = {
  category: PolicyCategory; target_bp: number | null; actual_minor: number; actual_bp: number | null; budget_minor: number | null; remaining_minor: number | null; status: Status;
  items: ReviewItem[]; allocated_bp: number; unassigned_minor: number | null;
};
type Problem = {
  code: string; severity: 'danger' | 'warn' | 'info'; category?: PolicyCategory; item_name_ar?: string | null; item_name_en?: string | null;
  actual_bp?: number | null; target_bp?: number | null; amount_minor?: number; total_bp?: number; missing?: string[];
};
export type Review = {
  period: { from: string; to: string }; policy: Policy; revenue_minor: number; revenue_parts: { services_minor: number; products_minor: number; hosting_minor: number };
  spent_minor: number; profit_minor: number; targets_total_bp: number; rows: ReviewRow[]; problems: Problem[]; costs_complete: boolean;
};

export const pct = (bp: number | null | undefined) => (bp === null || bp === undefined ? '—' : `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);
const tone = (s: Status) => (s === 'over' || s === 'below' ? 'danger' : s === 'at_limit' ? 'warn' : s === 'no_target' ? 'neutral' : s === 'above' ? 'info' : 'ok');
const barTone = (s: Status) => (s === 'over' || s === 'below' ? 'bg-danger' : s === 'at_limit' ? 'bg-warn' : 'bg-ok');

/**
 * «السياسات المالية» (task M6): the owner's target share of revenue per category,
 * compared with the actual figures of a period, with the problems listed.
 * Task N2: each spending category opens into its sub-items (a share of the parent);
 * task N3: the same figures as charts.
 */
export function PolicyTab() {
  const { t, pick } = useI18n();
  const access = useAccess();
  const { money } = useFmt();
  const { period, setPeriod, valid } = usePeriod('this_month');
  const q = useApiQuery<Review>(['finance-policy', access.slug, period.from, period.to], valid ? access.api(`/finance/policy/review?from=${period.from}&to=${period.to}`) : null);
  const [edit, setEdit] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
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
                  category: p.category ? t(`fpolicy.cat.${p.category}`) : '', item: pick(p.item_name_ar, p.item_name_en), actual: pct(p.actual_bp), target: pct(p.target_bp), total: pct(p.total_bp),
                })}>{t(`fpolicy.p.${p.code}.body`, { amount: money(p.amount_minor ?? 0), actual: pct(p.actual_bp), target: pct(p.target_bp) })}</Alert></li>
              ))}
            </ul>
          </section>

          <div className="grid gap-3 sm:grid-cols-3">
            <Card><p className="text-xs text-ink-muted">{t('fpolicy.revenue')}</p><p className="text-xl font-semibold text-heading">{money(q.data.revenue_minor)}</p></Card>
            <Card><p className="text-xs text-ink-muted">{t('fpolicy.spent')}</p><p className="text-xl font-semibold text-heading">{money(q.data.spent_minor)}</p></Card>
            <Card><p className="text-xs text-ink-muted">{t('fpolicy.cat.profit')}</p><p className={cx('text-xl font-semibold', q.data.profit_minor < 0 ? 'text-danger' : 'text-heading')}>{money(q.data.profit_minor)}</p></Card>
          </div>

          <PolicyCharts review={q.data} />

          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <table className="w-full min-w-[760px] text-sm" data-testid="policy-table">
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
                  const hasItems = r.items.length > 0;
                  const expanded = hasItems && (open[r.category] ?? true);
                  return (
                    <Fragment key={r.category}>
                      <tr className="border-t border-line" data-testid={`policy-row-${r.category}`}>
                        <th scope="row" className="px-3 py-2 text-start font-medium">
                          <span className="flex items-start gap-1">
                            {hasItems ? (
                              <IconButton label={t(expanded ? 'fpolicy.collapse' : 'fpolicy.expand', { category: t(`fpolicy.cat.${r.category}`) })} aria-expanded={expanded}
                                onClick={() => setOpen({ ...open, [r.category]: !expanded })} className="-ms-1 size-6">
                                <ChevronDown className={cx('size-4 transition-transform motion-reduce:transition-none', !expanded && 'rtl:rotate-90 ltr:-rotate-90')} />
                              </IconButton>
                            ) : null}
                            <span>
                              {t(`fpolicy.cat.${r.category}`)}
                              {hasItems ? <span className="ms-1 text-xs font-normal text-ink-muted">{t('fpolicy.n_items', { n: r.items.length })}</span> : null}
                              <span className="block text-[11px] font-normal text-ink-muted">{t(`fpolicy.includes.${r.category}`)}</span>
                            </span>
                          </span>
                        </th>
                        <td className="px-3 py-2" dir="ltr">{pct(r.target_bp)}</td>
                        <td className="px-3 py-2">
                          <span dir="ltr" className="font-medium">{pct(r.actual_bp)}</span>
                          {r.target_bp !== null && r.actual_bp !== null ? (
                            <span className="mt-1 block h-1.5 w-28 rounded-full bg-surface-muted" aria-hidden>
                              <span className={cx('block h-1.5 rounded-full', barTone(r.status))} style={{ width: `${Math.min(100, (Math.max(0, r.actual_bp) / barMax) * 100)}%` }} />
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2">{money(r.actual_minor)}</td>
                        <td className="px-3 py-2">{r.budget_minor === null ? '—' : money(r.budget_minor)}</td>
                        <td className={cx('px-3 py-2', (r.remaining_minor ?? 0) < 0 && 'text-danger')}>{r.remaining_minor === null ? '—' : money(r.remaining_minor)}</td>
                        <td className="px-3 py-2"><Badge tone={tone(r.status)}>{t(`fpolicy.status.${r.status}`)}</Badge></td>
                      </tr>
                      {expanded ? r.items.map((i) => (
                        <tr key={i.id} className="border-t border-line/60 bg-surface-muted/40" data-testid={`policy-item-${r.category}`}>
                          <th scope="row" className="py-2 pe-3 ps-9 text-start font-normal">
                            <span className="inline-flex items-center gap-1.5">
                              <CornerDownLeft className="size-3.5 text-ink-muted ltr:-scale-x-100" aria-hidden />
                              <span className="font-medium">{pick(i.name_ar, i.name_en)}</span>
                            </span>
                            {i.auto_source ? <span className="block ps-5 text-[11px] text-ink-muted">{t('fpolicy.auto_from', { source: t(`fpolicy.sources.${i.auto_source}`) })}</span> : null}
                          </th>
                          <td className="px-3 py-2">
                            <span dir="ltr">{pct(i.share_bp)}</span> <span className="text-[11px] text-ink-muted">{t('fpolicy.of_parent')}</span>
                            {i.target_bp !== null ? <span className="block text-[11px] text-ink-muted"><span dir="ltr">{pct(i.target_bp)}</span> {t('fpolicy.of_revenue')}</span> : null}
                          </td>
                          <td className="px-3 py-2">
                            <span dir="ltr">{pct(i.actual_bp)}</span>
                            {i.share_of_parent_bp !== null ? <span className="block text-[11px] text-ink-muted"><span dir="ltr">{pct(i.share_of_parent_bp)}</span> {t('fpolicy.of_parent')}</span> : null}
                          </td>
                          <td className="px-3 py-2">{money(i.actual_minor)}</td>
                          <td className="px-3 py-2">{i.budget_minor === null ? '—' : money(i.budget_minor)}</td>
                          <td className={cx('px-3 py-2', (i.remaining_minor ?? 0) < 0 && 'text-danger')}>{i.remaining_minor === null ? '—' : money(i.remaining_minor)}</td>
                          <td className="px-3 py-2"><Badge tone={tone(i.status)}>{t(`fpolicy.status.${i.status}`)}</Badge></td>
                        </tr>
                      )) : null}
                      {expanded && r.unassigned_minor ? (
                        <tr className="border-t border-line/60 bg-surface-muted/40 text-ink-muted" data-testid={`policy-unassigned-${r.category}`}>
                          <th scope="row" className="py-2 pe-3 ps-9 text-start font-normal">{t('fpolicy.unassigned_row')}</th>
                          <td className="px-3 py-2" dir="ltr">{r.allocated_bp < 10000 ? pct(10000 - r.allocated_bp) : '—'}</td>
                          <td className="px-3 py-2">—</td>
                          <td className="px-3 py-2">{money(r.unassigned_minor)}</td>
                          <td className="px-3 py-2" colSpan={3}><span className="text-[11px]">{t('fpolicy.unassigned_hint')}</span></td>
                        </tr>
                      ) : null}
                    </Fragment>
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

type ItemDraft = { key: string; id?: string; category: SplitCategory; name: string; other: string | null; share: string; auto_source: AutoSource | '' };
let seq = 0;
const newKey = () => `n${++seq}`;

function PolicyDrawer({ policy, onClose }: { policy: Policy; onClose: () => void }) {
  const { t, locale } = useI18n();
  const access = useAccess();
  const qc = useQueryClient();
  const toast = useToast();
  const msg = useErrorMessage();
  const toStr = (bp: number | null) => (bp === null ? '' : String(bp / 100));
  const [v, setV] = useState<Record<string, string>>(() => ({
    ...Object.fromEntries(POLICY_CATEGORIES.map((c) => [c, toStr(policy[`${c}_bp`])])), tolerance: toStr(policy.tolerance_bp),
  }));
  // The name is edited in the current language; the other language's name is kept as it was.
  const [items, setItems] = useState<ItemDraft[]>(() => (policy.items ?? []).map((i) => ({
    key: i.id, id: i.id, category: i.category, name: (locale === 'ar' ? i.name_ar : i.name_en) ?? (locale === 'ar' ? i.name_en : i.name_ar) ?? '',
    other: locale === 'ar' ? i.name_en : i.name_ar, share: String(i.share_bp / 100), auto_source: i.auto_source ?? '',
  })));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const parse = (s: string) => (s.trim() === '' ? null : Math.round(Number(s) * 100));
  const badPct = (s: string) => s.trim() !== '' && (!Number.isFinite(Number(s)) || Number(s) < 0 || Number(s) > 100);
  const sumOf = (c: SplitCategory) => items.filter((i) => i.category === c).reduce((a, i) => a + (parse(i.share) ?? 0), 0);
  const usedSources = new Set(items.map((i) => i.auto_source).filter(Boolean));
  const invalid = Object.values(v).some(badPct)
    || items.some((i) => !i.name.trim() || i.share.trim() === '' || badPct(i.share))
    || SPLIT_CATEGORIES.some((c) => sumOf(c) > 10000);
  const total = POLICY_CATEGORIES.reduce((a, c) => a + (parse(v[c] ?? '') ?? 0), 0);
  const setItem = (key: string, p: Partial<ItemDraft>) => setItems(items.map((i) => (i.key === key ? { ...i, ...p } : i)));

  async function save() {
    setBusy(true); setErr(null);
    try {
      await api(access.api('/finance/policy'), { method: 'PUT', body: {
        ...Object.fromEntries(POLICY_CATEGORIES.map((c) => [`${c}_bp`, parse(v[c] ?? '')])), tolerance_bp: parse(v.tolerance ?? '') ?? 200,
        items: items.map((i) => ({
          ...(i.id ? { id: i.id } : {}), category: i.category, share_bp: parse(i.share) ?? 0, auto_source: i.auto_source || null,
          name_ar: locale === 'ar' ? i.name.trim() : i.other, name_en: locale === 'ar' ? i.other : i.name.trim(),
        })),
      } });
      await qc.invalidateQueries({ queryKey: ['finance-policy', access.slug] });
      toast({ tone: 'ok', text: t('fpolicy.saved') });
      onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  return (
    <Drawer wide open onClose={onClose} title={t('fpolicy.edit')} footer={<>
      <Button variant="ghost" onClick={onClose}>{t('actions.cancel')}</Button>
      <Button loading={busy} disabled={invalid} onClick={save}>{t('actions.save')}</Button>
    </>}>
      <div className="flex flex-col gap-5">
        {err ? <Alert tone="danger">{msg(err)}</Alert> : null}
        <p className="text-sm text-ink-muted">{t('fpolicy.edit_hint')}</p>
        {POLICY_CATEGORIES.map((c) => {
          const split = c !== 'profit';
          const mine = items.filter((i) => i.category === c);
          const sum = split ? sumOf(c) : 0;
          const sources = (Object.keys(AUTO_SOURCES) as AutoSource[]).filter((s) => AUTO_SOURCES[s] === c);
          return (
            <fieldset key={c} className="rounded-xl border border-line p-3" data-testid={`policy-edit-${c}`}>
              <legend className="px-1 text-sm font-semibold text-heading">{t(`fpolicy.cat.${c}`)}</legend>
              <Field label={`${t(`fpolicy.cat.${c}`)} (%)`} hint={t(`fpolicy.includes.${c}`)}>{(p) => (
                <Input {...p} type="number" inputMode="decimal" min={0} max={100} step={0.5} dir="ltr" value={v[c] ?? ''} onChange={(e) => setV({ ...v, [c]: e.target.value })} />
              )}</Field>
              {split ? (
                <div className="mt-3 flex flex-col gap-2">
                  <p className="text-xs font-medium text-ink-muted">{t('fpolicy.sub_items')}</p>
                  {mine.map((i, n) => (
                    <div key={i.key} className="grid grid-cols-[1fr_6rem_auto] items-end gap-2 sm:grid-cols-[1fr_6rem_10rem_auto]" data-testid={`policy-edit-item-${c}`}>
                      <Field label={t('fpolicy.item_name')} required>{(p) => (
                        <Input {...p} maxLength={80} value={i.name} onChange={(e) => setItem(i.key, { name: e.target.value })} aria-label={t('fpolicy.item_name_n', { category: t(`fpolicy.cat.${c}`), n: n + 1 })} />
                      )}</Field>
                      <Field label={t('fpolicy.item_share')} required>{(p) => (
                        <Input {...p} type="number" inputMode="decimal" min={0} max={100} step={0.5} dir="ltr" value={i.share} onChange={(e) => setItem(i.key, { share: e.target.value })}
                          aria-label={t('fpolicy.item_share_n', { category: t(`fpolicy.cat.${c}`), n: n + 1 })} />
                      )}</Field>
                      {sources.length ? (
                        <Field className="col-span-2 sm:col-span-1" label={t('fpolicy.auto_source')}>{(p) => (
                          <Select {...p} value={i.auto_source} onChange={(e) => setItem(i.key, { auto_source: e.target.value as AutoSource | '' })}>
                            <option value="">{t('fpolicy.no_source')}</option>
                            {sources.map((s) => <option key={s} value={s} disabled={usedSources.has(s) && i.auto_source !== s}>{t(`fpolicy.sources.${s}`)}</option>)}
                          </Select>
                        )}</Field>
                      ) : <span className="hidden sm:block" />}
                      <IconButton label={t('fpolicy.remove_item', { name: i.name || String(n + 1) })} onClick={() => setItems(items.filter((x) => x.key !== i.key))}><Trash2 className="size-4" /></IconButton>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button variant="outline" size="sm" icon={<Plus className="size-4" aria-hidden />}
                      onClick={() => setItems([...items, { key: newKey(), category: c, name: '', other: null, share: '', auto_source: '' }])}>
                      {t('fpolicy.add_item')}
                    </Button>
                    {mine.length ? (
                      <span className={cx('text-xs', sum > 10000 ? 'font-medium text-danger' : 'text-ink-muted')} data-testid={`policy-edit-sum-${c}`}>
                        {sum > 10000 ? t('fpolicy.items_over', { total: pct(sum) }) : t('fpolicy.items_sum', { total: pct(sum), left: pct(10000 - sum) })}
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </fieldset>
          );
        })}
        <Field label={t('fpolicy.tolerance')} hint={t('fpolicy.tolerance_hint')}>{(p) => (
          <Input {...p} type="number" inputMode="decimal" min={0} max={20} step={0.5} dir="ltr" value={v.tolerance ?? ''} onChange={(e) => setV({ ...v, tolerance: e.target.value })} />
        )}</Field>
        {total > 10000 ? <Alert tone="warn">{t('fpolicy.total_over', { total: pct(total) })}</Alert>
          : <p className="inline-flex items-center gap-1 text-xs text-ink-muted"><CheckCircle2 className="size-3.5" aria-hidden />{t('fpolicy.total', { total: pct(total) })}</p>}
      </div>
    </Drawer>
  );
}
