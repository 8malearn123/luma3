'use client';

import { useId, useState, type ReactNode } from 'react';
import { BarChart3, PieChart, Table2 } from 'lucide-react';
import { cx } from '../components/cx';
import { useI18n } from '@/i18n/client';

/**
 * One chart, several forms (N3). Parts-of-a-whole data — category amounts with
 * an optional target each — shown as horizontal bars (with a target tick),
 * a donut, or a plain table. Colour follows the entity: callers give each datum
 * a fixed series slot (1–8, tokens --color-series-N, validated for light and
 * dark) or 'rest' for the neutral remainder slice, so switching the form or
 * filtering never repaints a category. Every form names its values in text
 * (direct labels / legend with values / table), so nothing relies on colour.
 */

export type ChartKind = 'bar' | 'donut' | 'table';
export type ChartDatum = {
  key: string;
  label: string;
  value: number;
  target?: number | null;
  /** Fixed series slot 1–8, or 'rest' for the neutral remainder. Defaults to the datum's position. */
  slot?: number | 'rest';
  hint?: ReactNode;
};

export const seriesColor = (slot: number | 'rest') => (slot === 'rest' ? 'var(--color-series-rest)' : `var(--color-series-${((slot - 1) % 8) + 1})`);

const KIND_ICON = { bar: BarChart3, donut: PieChart, table: Table2 } as const;

export function ChartKindSwitch({ kinds, value, onChange, title }: { kinds: ChartKind[]; value: ChartKind; onChange: (k: ChartKind) => void; title: string }) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t('chart.kind_label', { title })} className="inline-flex rounded-lg border border-line bg-surface p-0.5">
      {kinds.map((k) => {
        const Icon = KIND_ICON[k];
        const on = value === k;
        return (
          <button key={k} type="button" aria-pressed={on} onClick={() => onChange(k)} data-testid={`chart-kind-${k}`}
            className={cx('inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs', on ? 'bg-accent-soft font-semibold text-heading' : 'text-ink-muted hover:text-ink')}>
            <Icon className="size-3.5" aria-hidden />{t(`chart.kinds.${k}`)}
          </button>
        );
      })}
    </div>
  );
}

export function CategoryChart({ title, data, format, kinds = ['bar', 'donut', 'table'], kind: controlled, onKindChange, defaultKind = 'bar', actions, hideTitle, testId, shareBase }: {
  title: string;
  data: ChartDatum[];
  format: (v: number) => string;
  kinds?: ChartKind[];
  kind?: ChartKind;
  onKindChange?: (k: ChartKind) => void;
  defaultKind?: ChartKind;
  /** Extra controls placed beside the form switch (e.g. a category picker). */
  actions?: ReactNode;
  hideTitle?: boolean;
  testId?: string;
  /** Denominator for the share column; defaults to the sum of the values. */
  shareBase?: number;
}) {
  const { t } = useI18n();
  const [own, setOwn] = useState<ChartKind>(defaultKind);
  const kind = controlled ?? own;
  const setKind = (k: ChartKind) => { setOwn(k); onKindChange?.(k); };
  const rows = data.map((d, i) => ({ ...d, value: Math.max(0, d.value), slot: d.slot ?? i + 1 }));
  const sum = rows.reduce((a, d) => a + d.value, 0);
  const base = shareBase && shareBase > 0 ? shareBase : sum;
  const share = (v: number) => (base > 0 ? `${((v / base) * 100).toFixed(1)}%` : '—');
  const hasTarget = rows.some((d) => d.target != null);

  return (
    <figure className="min-w-0" data-testid={testId} data-kind={kind}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        {hideTitle ? <span /> : <figcaption className="text-sm font-semibold text-heading">{title}</figcaption>}
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {kinds.length > 1 ? <ChartKindSwitch kinds={kinds} value={kind} onChange={setKind} title={title} /> : null}
        </div>
      </div>
      {!rows.length || (sum === 0 && !hasTarget) ? (
        <p className="py-6 text-center text-sm text-ink-muted">{t('chart.empty')}</p>
      ) : kind === 'bar' ? (
        <Bars rows={rows} format={format} share={share} title={title} />
      ) : kind === 'donut' ? (
        <Donut rows={rows} sum={sum} format={format} share={share} title={title} />
      ) : (
        <DataTableView rows={rows} format={format} share={share} hasTarget={hasTarget} title={title} />
      )}
      {/* The table is always available to assistive tech, whatever form is on screen. */}
      {kind !== 'table' ? <div className="sr-only"><DataTableView rows={rows} format={format} share={share} hasTarget={hasTarget} title={title} /></div> : null}
    </figure>
  );
}

type Row = ChartDatum & { slot: number | 'rest' };

function Tip({ d, format, share }: { d: Row; format: (v: number) => string; share: (v: number) => string }) {
  const { t } = useI18n();
  return (
    <div role="tooltip" className="pointer-events-none absolute bottom-full start-0 z-10 mb-1 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink shadow-md">
      <span className="font-semibold">{d.label}</span>
      <span className="ms-2 tabular-nums" dir="ltr">{format(d.value)}</span>
      <span className="ms-2 text-ink-muted">{share(d.value)}</span>
      {d.target != null ? <span className="ms-2 text-ink-muted">{t('chart.target')}: <span dir="ltr">{format(d.target)}</span></span> : null}
    </div>
  );
}

function Bars({ rows, format, share, title }: { rows: Row[]; format: (v: number) => string; share: (v: number) => string; title: string }) {
  const { t } = useI18n();
  const [active, setActive] = useState<string | null>(null);
  const max = Math.max(1, ...rows.map((d) => Math.max(d.value, d.target ?? 0)));
  const hasTarget = rows.some((d) => d.target != null);
  return (
    <div>
      <ul aria-label={title} className="flex flex-col gap-2.5">
        {rows.map((d) => (
          <li key={d.key} className="relative text-sm outline-none focus-visible:ring-2 focus-visible:ring-highlight" tabIndex={0}
            onMouseEnter={() => setActive(d.key)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(d.key)} onBlur={() => setActive(null)}
            data-testid={`chart-bar-${d.key}`}>
            {active === d.key ? <Tip d={d} format={format} share={share} /> : null}
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate">{d.label}</span>
              <span className="shrink-0 tabular-nums" dir="ltr">
                <span className="font-medium">{format(d.value)}</span>
                {d.target != null ? <span className="text-xs text-ink-muted"> / {format(d.target)}</span> : null}
              </span>
            </div>
            {/* Track: the bar grows from the start edge; the target is a 2px tick. */}
            <div className="relative h-3 w-full rounded-e bg-surface-muted" aria-hidden>
              <div className="h-full rounded-e-[4px]" style={{ width: `${d.value > 0 ? Math.max(1, (d.value / max) * 100) : 0}%`, background: seriesColor(d.slot) }} />
              {d.target != null ? (
                <div className="absolute -top-1 h-5 w-0.5 rounded bg-ink" style={{ insetInlineStart: `calc(${Math.min(100, (d.target / max) * 100)}% - 1px)` }} />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {hasTarget ? (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-muted"><span className="inline-block h-3 w-0.5 rounded bg-ink" aria-hidden />{t('chart.target_mark')}</p>
      ) : null}
    </div>
  );
}

/** Annulus sector from angle a0 to a1 (radians, 0 = 12 o'clock, clockwise). */
function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const p = (r: number, a: number) => `${(cx + r * Math.sin(a)).toFixed(2)},${(cy - r * Math.cos(a)).toFixed(2)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(r1, a0)} A${r1},${r1} 0 ${large} 1 ${p(r1, a1)} L${p(r0, a1)} A${r0},${r0} 0 ${large} 0 ${p(r0, a0)} Z`;
}

function Donut({ rows, sum, format, share, title }: { rows: Row[]; sum: number; format: (v: number) => string; share: (v: number) => string; title: string }) {
  const { t } = useI18n();
  const id = useId();
  const [active, setActive] = useState<string | null>(null);
  const size = 168, c = size / 2, r1 = 78, r0 = 52;
  const shown = rows.filter((d) => d.value > 0);
  const turn = (v: number) => (sum > 0 ? (v / sum) * Math.PI * 2 : 0);
  const slices = shown.map((d, i) => {
    const a0 = turn(shown.slice(0, i).reduce((x, y) => x + y.value, 0));
    return { d, a0, a1: a0 + turn(d.value) };
  });
  const focus = rows.find((d) => d.key === active);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
      <svg viewBox={`0 0 ${size} ${size}`} className="size-40 shrink-0" role="img" aria-labelledby={`${id}-t`}>
        <title id={`${id}-t`}>{title}</title>
        {slices.length === 1 ? (
          <circle cx={c} cy={c} r={(r0 + r1) / 2} fill="none" strokeWidth={r1 - r0} style={{ stroke: seriesColor(slices[0]!.d.slot) }} />
        ) : slices.map(({ d, a0, a1 }) => (
          <path key={d.key} d={arc(c, c, r0, r1, a0, a1)} strokeWidth={2} strokeLinejoin="round"
            style={{ fill: seriesColor(d.slot), stroke: 'var(--color-surface)', opacity: active && active !== d.key ? 0.45 : 1 }}
            className="motion-safe:transition-opacity" onMouseEnter={() => setActive(d.key)} onMouseLeave={() => setActive(null)} data-testid={`chart-slice-${d.key}`} />
        ))}
        <text x={c} y={c - 4} textAnchor="middle" className="fill-ink-muted text-[10px]">{focus ? focus.label.slice(0, 18) : t('chart.total')}</text>
        <text x={c} y={c + 13} textAnchor="middle" className="fill-ink text-[13px] font-semibold" direction="ltr">{format(focus ? focus.value : sum)}</text>
      </svg>
      <ul aria-label={t('chart.legend')} className="flex w-full min-w-0 flex-col gap-1.5 text-sm">
        {rows.map((d) => (
          <li key={d.key} tabIndex={0} onMouseEnter={() => setActive(d.key)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(d.key)} onBlur={() => setActive(null)}
            className={cx('flex items-center gap-2 rounded-md px-1.5 py-1 outline-none focus-visible:ring-2 focus-visible:ring-highlight', active === d.key && 'bg-surface-muted')}
            data-testid={`chart-legend-${d.key}`}>
            <span className="size-3 shrink-0 rounded-sm" style={{ background: seriesColor(d.slot) }} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{d.label}</span>
            <span className="shrink-0 tabular-nums font-medium" dir="ltr">{format(d.value)}</span>
            <span className="w-12 shrink-0 text-end text-xs tabular-nums text-ink-muted" dir="ltr">{share(d.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DataTableView({ rows, format, share, hasTarget, title }: { rows: Row[]; format: (v: number) => string; share: (v: number) => string; hasTarget: boolean; title: string }) {
  const { t } = useI18n();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{title}</caption>
        <thead className="text-xs text-ink-muted">
          <tr>
            <th scope="col" className="py-1.5 pe-3 text-start font-medium">{t('chart.item')}</th>
            <th scope="col" className="px-3 py-1.5 text-end font-medium">{t('chart.value')}</th>
            {hasTarget ? <th scope="col" className="px-3 py-1.5 text-end font-medium">{t('chart.target')}</th> : null}
            <th scope="col" className="ps-3 py-1.5 text-end font-medium">{t('chart.share')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.key} className="border-t border-line">
              <th scope="row" className="py-1.5 pe-3 text-start font-normal">
                <span className="me-2 inline-block size-2.5 rounded-sm align-middle" style={{ background: seriesColor(d.slot) }} aria-hidden />{d.label}
              </th>
              <td className="px-3 py-1.5 text-end tabular-nums" dir="ltr">{format(d.value)}</td>
              {hasTarget ? <td className="px-3 py-1.5 text-end tabular-nums text-ink-muted" dir="ltr">{d.target != null ? format(d.target) : '—'}</td> : null}
              <td className="ps-3 py-1.5 text-end tabular-nums text-ink-muted" dir="ltr">{share(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
