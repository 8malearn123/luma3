'use client';

import { useState, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, GripVertical, LayoutDashboard, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { formatDate } from '@/shared/format';
import type { DashboardLayout, Widget, WidgetSize, WidgetType, WidgetView } from '@/shared/schemas/dashboard';
import { api } from '../api';
import { useApiQuery, useErrorMessage, useUnsavedChangesWarning } from '../hooks';
import { useAccess } from '../shell/access-context';
import { Button, IconButton } from '../components/button';
import { Alert, EmptyState, ErrorState, LoadingState } from '../components/feedback';
import { ConfirmDialog, Dialog } from '../components/overlay';
import { useToast } from '../components/toast';
import { cx } from '../components/cx';
import { PlanNudge, overviewKey, type OverviewData } from '../business/BusinessOverview';
import { SPAN, WIDGETS, defaultWidgets, newWidget, usable, type WidgetCtx } from './registry';

/** Compact select for the widget toolbar (the form Select is sized for forms). */
const MINI = 'h-8 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-xs text-ink focus-visible:outline-2 focus-visible:outline-highlight';

const layoutKey = (slug: string) => ['dashboard-layout', slug];

/**
 * Task N4: the workspace dashboard, arranged by each member for herself. Without a
 * saved layout she sees the default for her role; «Customize» lets her add, remove,
 * reorder (drag or buttons), resize and change each widget's form, then save or
 * restore the default. Only widgets her permissions and plan allow are offered.
 */
export function Dashboard() {
  const { t, locale } = useI18n();
  const access = useAccess();
  const qc = useQueryClient();
  const toast = useToast();
  const msg = useErrorMessage();
  const ov = useApiQuery<OverviewData>(overviewKey(access.slug), access.api('/overview'), { refetchInterval: 120_000 });
  const lq = useApiQuery<{ layout: DashboardLayout | null }>(layoutKey(access.slug), access.api('/dashboard/layout'));
  const [draft, setDraft] = useState<Widget[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [baseline, setBaseline] = useState('');
  const dirty = draft !== null && JSON.stringify(draft) !== baseline;
  useUnsavedChangesWarning(dirty);

  if (ov.isLoading || lq.isLoading) return <LoadingState rows={6} />;
  if (ov.error || !ov.data) return <ErrorState error={ov.error} onRetry={() => ov.refetch()} />;
  const d = ov.data;
  const c: WidgetCtx = { d, access };
  const saved = lq.data?.layout?.widgets;
  const current = usable(c, saved ?? defaultWidgets(c));
  const widgets = draft ?? current;
  const editing = draft !== null;
  const canCustomize = access.role !== 'support';
  const name = (w: { type: WidgetType }) => t(`dash.w.${w.type}`);

  const start = () => { setDraft(current); setBaseline(JSON.stringify(current)); setErr(null); };
  const update = (id: string, p: Partial<Widget>) => setDraft((ws) => ws!.map((w) => (w.id === id ? { ...w, ...p } : w)));
  const move = (from: number, to: number) => setDraft((ws) => {
    const next = [...ws!];
    if (to < 0 || to >= next.length) return next;
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    return next;
  });
  const remove = (id: string) => setDraft((ws) => ws!.filter((w) => w.id !== id));
  const add = (type: WidgetType) => {
    setDraft((ws) => [...ws!, newWidget(type, new Set(ws!.map((w) => w.id)))]);
    setAdding(false);
    toast({ tone: 'ok', text: t('dash.added', { name: t(`dash.w.${type}`) }) });
  };
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const res = await api<{ layout: DashboardLayout }>(access.api('/dashboard/layout'), { method: 'PUT', body: { version: 1, widgets: draft } });
      qc.setQueryData(layoutKey(access.slug), res);
      setDraft(null);
      toast({ tone: 'ok', text: t('dash.saved') });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const reset = async () => {
    setBusy(true); setErr(null);
    try {
      await api(access.api('/dashboard/layout'), { method: 'DELETE' });
      qc.setQueryData(layoutKey(access.slug), { layout: null });
      setDraft(null); setResetting(false);
      toast({ tone: 'ok', text: t('dash.reset_done') });
    } catch (e) { setErr(e); setResetting(false); } finally { setBusy(false); }
  };
  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault();
    const from = widgets.findIndex((w) => w.id === dragId);
    if (from >= 0 && from !== to) move(from, to);
    setDragId(null);
  };
  // Single-instance widgets are offered once; the chart widgets may be added again in another form.
  const addable = (Object.keys(WIDGETS) as WidgetType[]).filter((type) => WIDGETS[type].available(c)
    && ((WIDGETS[type].views?.length ?? 0) > 1 || !widgets.some((w) => w.type === type)));

  return (
    <div className="flex flex-col gap-5" data-testid="dashboard">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {d.greeting_name ? <p className="text-sm text-ink-muted">{t(d.variant === 'expert' ? 'business.overview.hello_expert' : 'business.overview.hello', { name: d.greeting_name.split(/\s+/)[0] ?? '' })} · {formatDate(`${d.date}T12:00:00Z`, { tz: 'UTC', locale, weekday: true })}</p> : <span />}
        {canCustomize ? (
          editing ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>{t('dash.add')}</Button>
              <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={() => setResetting(true)}>{t('dash.reset')}</Button>
              <Button variant="ghost" onClick={() => setDraft(null)}>{t('dash.cancel')}</Button>
              <Button loading={busy} onClick={save}>{t('dash.done')}</Button>
            </div>
          ) : (
            <Button variant="outline" icon={<LayoutDashboard className="size-4" aria-hidden />} onClick={start}>{t('dash.customize')}</Button>
          )
        ) : null}
      </div>
      {editing ? <Alert tone="info">{t('dash.editing')}</Alert> : null}
      {err ? <Alert tone="danger">{msg(err)}</Alert> : null}
      {d.plan_usage ? <PlanNudge plan={d.plan_usage} /> : null}

      {widgets.length ? (
        <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4" data-testid="dashboard-grid">
          {widgets.map((w, i) => {
            const def = WIDGETS[w.type];
            const { Render } = def;
            return (
              <li key={w.id} className={cx(SPAN[w.size], 'min-w-0', editing && 'rounded-2xl outline-2 outline-offset-4 outline-dashed outline-line-strong', dragId === w.id && 'opacity-50')}
                data-testid={`widget-${w.id}`} data-type={w.type} data-size={w.size} data-view={w.view ?? ''}
                draggable={editing} onDragStart={() => setDragId(w.id)} onDragEnd={() => setDragId(null)}
                onDragOver={editing ? (e) => e.preventDefault() : undefined} onDrop={editing ? (e) => onDrop(e, i) : undefined}>
                {editing ? (
                  <div className="mb-2 flex flex-col gap-1 rounded-xl bg-surface-muted p-1.5 text-xs" data-testid="widget-toolbar">
                    <div className="flex items-center gap-1">
                      <span className="cursor-grab text-ink-muted" title={t('dash.drag', { name: name(w) })} aria-hidden><GripVertical className="size-4" /></span>
                      <span className="min-w-0 flex-1 truncate font-medium" title={name(w)}>{name(w)}</span>
                      <IconButton label={t('dash.move_up', { name: name(w) })} disabled={i === 0} onClick={() => move(i, i - 1)}><ArrowUp className="size-4" /></IconButton>
                      <IconButton label={t('dash.move_down', { name: name(w) })} disabled={i === widgets.length - 1} onClick={() => move(i, i + 1)}><ArrowDown className="size-4" /></IconButton>
                      <IconButton label={t('dash.remove', { name: name(w) })} onClick={() => remove(w.id)}><Trash2 className="size-4" /></IconButton>
                    </div>
                    {def.sizes.length > 1 || (def.views && def.views.length > 1) ? (
                      <div className="flex gap-1">
                        {def.sizes.length > 1 ? (
                          <select aria-label={t('dash.size_of', { name: name(w) })} value={w.size} onChange={(e) => update(w.id, { size: e.target.value as WidgetSize })} className={MINI}>
                            {def.sizes.map((s) => <option key={s} value={s}>{t(`dash.sizes.${s}`)}</option>)}
                          </select>
                        ) : null}
                        {def.views && def.views.length > 1 ? (
                          <select aria-label={t('dash.view_of', { name: name(w) })} value={w.view ?? def.view} onChange={(e) => update(w.id, { view: e.target.value as WidgetView })} className={MINI}>
                            {def.views.map((v) => <option key={v} value={v}>{t(`dash.views.${v}`)}</option>)}
                          </select>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {/* While customizing, the widget is a preview: its links and controls are inert. */}
                <div inert={editing} className="h-full [&>*]:h-full">
                  <Render c={c} w={w} />
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title={t('dash.empty')} hint={t('dash.empty_hint')} />
      )}

      <Dialog open={adding} onClose={() => setAdding(false)} title={t('dash.add_title')}>
        <p className="mb-3 text-ink-muted">{t('dash.add_hint')}</p>
        {addable.length ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {addable.map((type) => {
              const Icon = WIDGETS[type].icon;
              return (
                <li key={type}>
                  <button type="button" onClick={() => add(type)} aria-label={t('dash.add_this', { name: t(`dash.w.${type}`) })} data-testid={`add-${type}`}
                    className="flex w-full items-center gap-2 rounded-xl border border-line bg-surface p-3 text-start text-sm hover:border-line-strong">
                    <Icon className="size-4 shrink-0 text-brand" aria-hidden />{t(`dash.w.${type}`)}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <p>{t('dash.nothing_to_add')}</p>}
      </Dialog>
      <ConfirmDialog open={resetting} onClose={() => setResetting(false)} onConfirm={reset} loading={busy} title={t('dash.reset_title')} body={t('dash.reset_body')} confirmLabel={t('dash.reset')} />
    </div>
  );
}
