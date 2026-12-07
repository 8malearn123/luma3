'use client';

import type { ComponentType, ReactNode } from 'react';
import Link from 'next/link';
import { CalendarClock, CalendarDays, Gauge, LayoutGrid, Newspaper, PieChart, QrCode, Sparkles, Star, TrendingUp, Users, Wallet } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { formatNumber } from '@/shared/format';
import type { Widget, WidgetSize, WidgetType, WidgetView } from '@/shared/schemas/dashboard';
import { useApiQuery } from '../hooks';
import { useAccess } from '../shell/access-context';
import { Card } from '../components/layout';
import { ErrorState, LoadingState } from '../components/feedback';
import { useFmt } from '../commerce/common';
import { Appointments, DayColumns, DigestLink, Kpi, ProfileCard, ReviewsCard, StaffTodayCard, StoreCard, type OverviewData } from '../business/BusinessOverview';
import { CategoryChart, type ChartKind } from '../analytics/CategoryChart';
import { OverviewWidgets } from '../workspace/OverviewWidgets';
import { usePeriod } from '../finance/common';
import { useCategoryData } from '../finance/PolicyCharts';
import type { Review } from '../finance/PolicyTab';
import type { Report } from '../finance/OverviewTab';

/**
 * Task N4: every dashboard widget, what it may look like, and who may see it.
 * `available` only hides what the member cannot use; the data behind each widget
 * comes from the permission-checked APIs, so a hand-edited layout reveals nothing.
 */
export type Access = ReturnType<typeof useAccess>;
export type WidgetCtx = { d: OverviewData; access: Access };
export type WidgetDef = {
  type: WidgetType;
  icon: ComponentType<{ className?: string }>;
  sizes: readonly WidgetSize[];
  size: WidgetSize;
  views?: readonly WidgetView[];
  view?: WidgetView;
  available: (c: WidgetCtx) => boolean;
  Render: ComponentType<{ c: WidgetCtx; w: Widget }>;
};

const finance = (a: Access) => a.can('finance.view') && a.hasFeature('feature.finance_reports');
const business = (d: OverviewData) => (d.variant === 'business' ? d : null);
const expert = (d: OverviewData) => (d.variant === 'expert' ? d : null);
const KPI_SIZES = ['s', 'm'] as const;
const CARD_SIZES = ['s', 'm', 'l', 'xl'] as const;
const WIDE_SIZES = ['m', 'l', 'xl'] as const;

function Title({ icon: Icon, children }: { icon: ComponentType<{ className?: string }>; children: ReactNode }) {
  return <span className="inline-flex items-center gap-2"><Icon className="size-4 text-brand" aria-hidden />{children}</span>;
}

/** Seven-day series as daily columns, horizontal bars or a table. */
function SeriesWidget({ c, w, field }: { c: WidgetCtx; w: Widget; field: 'bookings' | 'sales_minor' }) {
  const { t, locale } = useI18n();
  const { money } = useFmt();
  const series = c.d.series ?? [];
  const label = field === 'bookings' ? t('business.overview.chart_bookings') : t('business.overview.chart_sales', { currency: c.access.currency });
  const day = (date: string) => new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SA-u-nu-latn' : 'en', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
  const value = (p: (typeof series)[number]) => (field === 'bookings' ? p.bookings : p.sales_minor ?? 0);
  const fmt = field === 'bookings' ? (v: number) => formatNumber(v, locale) : (v: number) => money(v);
  const view = w.view ?? 'columns';
  return (
    <Card title={<Title icon={field === 'bookings' ? CalendarDays : TrendingUp}>{label}</Title>}>
      {view === 'columns' ? (
        <DayColumns points={series.map((p) => ({ date: p.date, value: value(p) }))} label={label}
          format={field === 'bookings' ? undefined : (v) => formatNumber(Math.round(v / 100), locale, { notation: 'compact' })} />
      ) : (
        <CategoryChart hideTitle title={label} kinds={[view as ChartKind]} kind={view as ChartKind} format={fmt}
          data={series.map((p) => ({ key: p.date, label: day(p.date), value: value(p), slot: 1 }))} />
      )}
      {field === 'sales_minor' ? <p className="mt-1 text-[11px] text-ink-muted">{t('business.overview.sales_basis')}</p> : null}
    </Card>
  );
}

/** N3 on the dashboard: this month's revenue split over the policy categories. */
function StructureWidget({ c, w }: { c: WidgetCtx; w: Widget }) {
  const { t } = useI18n();
  const { money } = useFmt();
  const { period } = usePeriod('this_month');
  const q = useApiQuery<Review>(['finance-policy', c.access.slug, period.from, period.to], c.access.api(`/finance/policy/review?from=${period.from}&to=${period.to}`));
  const data = useCategoryData(q.data);
  const title = t('dash.w.finance.structure');
  return (
    <Card title={<Title icon={PieChart}>{title}</Title>} actions={<Link href={`/app/${c.access.slug}/finance?tab=policy`} className="text-xs text-link underline">{t('fpolicy.tab')}</Link>}>
      {q.isLoading ? <LoadingState rows={3} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <CategoryChart hideTitle title={title} data={data} format={(v) => money(v)} kinds={[(w.view ?? 'donut') as ChartKind]} kind={(w.view ?? 'donut') as ChartKind} shareBase={q.data?.revenue_minor} testId="widget-chart-structure" />
      )}
    </Card>
  );
}

const EXPENSE_SLOT: Record<string, number> = { rent: 1, salaries: 2, supplies: 3, marketing: 4, utilities: 5, equipment: 6, fees: 7, other: 8 };

function ExpensesWidget({ c, w }: { c: WidgetCtx; w: Widget }) {
  const { t } = useI18n();
  const { money } = useFmt();
  const { period } = usePeriod('last_30');
  const q = useApiQuery<Report>(['fin-report', c.access.slug, period.from, period.to], c.access.api(`/finance/report?from=${period.from}&to=${period.to}`));
  const title = t('dash.w.finance.expenses');
  const kind = (w.view ?? 'bar') as ChartKind;
  return (
    <Card title={<Title icon={Wallet}>{title}</Title>}>
      {q.isLoading ? <LoadingState rows={3} /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <CategoryChart hideTitle title={title} kinds={[kind]} kind={kind} format={(v) => money(v)}
          data={(q.data?.expenses.by_category ?? []).map((x) => ({ key: x.category, label: t(`finance.categories.${x.category}`), value: Number(x.v), slot: EXPENSE_SLOT[x.category] ?? 8 }))} />
      )}
    </Card>
  );
}

function KpiBookings({ c }: { c: WidgetCtx }) {
  const { t, locale } = useI18n();
  const b = business(c.d);
  const e = expert(c.d);
  const n = b ? b.kpis.bookings_today : e?.today?.bookings ?? null;
  const done = b?.kpis.bookings_by_status?.completed;
  return <Kpi icon={<CalendarDays className="size-3.5" aria-hidden />} label={t(b && b.perms.allBookings ? 'business.overview.kpi_bookings_today' : 'business.overview.kpi_my_bookings_today')}
    value={formatNumber(n ?? 0, locale)} hint={done ? t('business.overview.completed_n', { n: done }) : undefined} />;
}

function KpiRevenue({ c }: { c: WidgetCtx }) {
  const { t } = useI18n();
  const { money } = useFmt();
  const v = c.d.variant === 'business' ? c.d.kpis.expected_revenue_today_minor : c.d.today?.expected_revenue_minor ?? null;
  return <Kpi icon={<Wallet className="size-3.5" aria-hidden />} label={t('business.overview.kpi_expected_revenue')} value={money(v ?? 0)} />;
}

function KpiStaff({ c }: { c: WidgetCtx }) {
  const { t, locale } = useI18n();
  const s = business(c.d)?.kpis.staff_on_duty;
  return <Kpi icon={<Users className="size-3.5" aria-hidden />} label={t('business.overview.kpi_staff_on_duty')} value={s ? `${formatNumber(s.on_duty, locale)} / ${formatNumber(s.total, locale)}` : '—'} />;
}

function KpiOccupancy({ c }: { c: WidgetCtx }) {
  const { t, locale } = useI18n();
  const v = business(c.d)?.kpis.occupancy_today ?? null;
  return <Kpi icon={<Gauge className="size-3.5" aria-hidden />} label={t(c.access.businessType === 'salon' ? 'business.overview.kpi_chair_occupancy' : 'business.overview.kpi_occupancy')}
    value={v === null ? '—' : `${formatNumber(Math.round(v * 100), locale)}%`} hint={v === null ? t('business.overview.no_hours_today') : undefined} />;
}

function KpiEarnings({ c }: { c: WidgetCtx }) {
  const { t } = useI18n();
  const { money } = useFmt();
  const e = expert(c.d)?.earnings_month;
  return <Kpi icon={<TrendingUp className="size-3.5" aria-hidden />} label={t('business.overview.kpi_my_earnings')} value={money(e?.amount_minor ?? 0)} hint={e ? t('business.overview.completed_n', { n: e.completed }) : undefined} />;
}

function KpiProfile({ c }: { c: WidgetCtx }) {
  const { t, locale } = useI18n();
  const pc = expert(c.d)?.profile_completion;
  return <Kpi icon={<Sparkles className="size-3.5" aria-hidden />} label={t('business.overview.kpi_profile')} value={`${formatNumber(pc?.percent ?? 0, locale)}%`} />;
}

function NextAppointments({ c }: { c: WidgetCtx }) {
  const { t } = useI18n();
  return (
    <Card title={<Title icon={CalendarClock}>{t('business.overview.next_appointments')}</Title>}
      actions={<Link href={`/app/${c.access.slug}/bookings`} className="text-xs text-link underline">{t('business.overview.all_bookings')}</Link>}>
      <Appointments items={c.d.next_appointments ?? []} empty={t('business.overview.no_upcoming')} showDay />
    </Card>
  );
}

function MyToday({ c }: { c: WidgetCtx }) {
  const { t } = useI18n();
  return (
    <Card title={<Title icon={CalendarClock}>{t('business.overview.my_appointments_today')}</Title>}
      actions={<Link href={`/app/${c.access.slug}/bookings`} className="text-xs text-link underline">{t('business.overview.all_bookings')}</Link>}>
      <Appointments items={expert(c.d)?.my_appointments_today ?? []} empty={t('business.overview.free_today')} />
    </Card>
  );
}

function QuickLinks() {
  const { t } = useI18n();
  return <Card title={<Title icon={LayoutGrid}>{t('business.overview.quick_links')}</Title>}><OverviewWidgets /></Card>;
}

export const WIDGETS: Record<WidgetType, WidgetDef> = {
  'kpi.bookings_today': { type: 'kpi.bookings_today', icon: CalendarDays, sizes: KPI_SIZES, size: 's', available: ({ d }) => (d.variant === 'business' ? d.kpis.bookings_today !== null : !!d.today), Render: KpiBookings },
  'kpi.expected_revenue': { type: 'kpi.expected_revenue', icon: Wallet, sizes: KPI_SIZES, size: 's', available: ({ d }) => (d.variant === 'business' ? d.kpis.expected_revenue_today_minor !== null : d.today?.expected_revenue_minor !== undefined), Render: KpiRevenue },
  'kpi.staff_on_duty': { type: 'kpi.staff_on_duty', icon: Users, sizes: KPI_SIZES, size: 's', available: ({ d }) => !!business(d)?.kpis.staff_on_duty, Render: KpiStaff },
  'kpi.occupancy': { type: 'kpi.occupancy', icon: Gauge, sizes: KPI_SIZES, size: 's', available: ({ d }) => d.variant === 'business' && d.perms.occupancy, Render: KpiOccupancy },
  'kpi.my_earnings': { type: 'kpi.my_earnings', icon: TrendingUp, sizes: KPI_SIZES, size: 's', available: ({ d }) => !!expert(d)?.earnings_month, Render: KpiEarnings },
  'kpi.profile': { type: 'kpi.profile', icon: Sparkles, sizes: KPI_SIZES, size: 's', available: ({ d }) => d.variant === 'expert', Render: KpiProfile },
  'chart.bookings': { type: 'chart.bookings', icon: CalendarDays, sizes: WIDE_SIZES, size: 'm', views: ['columns', 'bar', 'table'], view: 'columns', available: ({ d }) => !!d.series, Render: ({ c, w }) => <SeriesWidget c={c} w={w} field="bookings" /> },
  'chart.sales': { type: 'chart.sales', icon: TrendingUp, sizes: WIDE_SIZES, size: 'm', views: ['columns', 'bar', 'table'], view: 'columns', available: ({ d }) => !!d.series && d.perms.money, Render: ({ c, w }) => <SeriesWidget c={c} w={w} field="sales_minor" /> },
  'finance.structure': { type: 'finance.structure', icon: PieChart, sizes: WIDE_SIZES, size: 'm', views: ['donut', 'bar', 'table'], view: 'donut', available: ({ access }) => finance(access), Render: StructureWidget },
  'finance.expenses': { type: 'finance.expenses', icon: Wallet, sizes: WIDE_SIZES, size: 'm', views: ['bar', 'donut', 'table'], view: 'bar', available: ({ access }) => finance(access), Render: ExpensesWidget },
  'list.next_appointments': { type: 'list.next_appointments', icon: CalendarClock, sizes: WIDE_SIZES, size: 'l', views: ['list'], available: ({ d }) => d.variant === 'business' && !!d.next_appointments, Render: NextAppointments },
  'list.my_today': { type: 'list.my_today', icon: CalendarClock, sizes: WIDE_SIZES, size: 'l', views: ['list'], available: ({ d }) => !!expert(d)?.my_appointments_today, Render: MyToday },
  'list.staff_today': { type: 'list.staff_today', icon: Users, sizes: CARD_SIZES, size: 's', views: ['list'], available: ({ d }) => !!business(d)?.staff_today, Render: ({ c }) => <StaffTodayCard staff={business(c.d)?.staff_today ?? []} /> },
  'card.profile': { type: 'card.profile', icon: Sparkles, sizes: CARD_SIZES, size: 's', available: ({ d }) => d.variant === 'expert', Render: ({ c }) => (expert(c.d) ? <ProfileCard pc={expert(c.d)!.profile_completion} /> : null) },
  'card.reviews': { type: 'card.reviews', icon: Star, sizes: CARD_SIZES, size: 'm', available: ({ d }) => !!d.latest_reviews, Render: ({ c }) => (c.d.latest_reviews ? <ReviewsCard reviews={c.d.latest_reviews} /> : null) },
  'card.store': { type: 'card.store', icon: QrCode, sizes: CARD_SIZES, size: 'm', available: ({ d, access }) => d.store.live || access.can('builder.edit', 'business.manage'), Render: ({ c }) => <StoreCard store={c.d.store} /> },
  'card.digest': { type: 'card.digest', icon: Newspaper, sizes: CARD_SIZES, size: 'xl', available: ({ access }) => access.can('business.manage', 'analytics.view'), Render: () => <DigestLink /> },
  'card.quick_links': { type: 'card.quick_links', icon: LayoutGrid, sizes: CARD_SIZES, size: 'xl', available: () => true, Render: QuickLinks },
};

/** Default order; the member's role decides which of these she sees (via `available`). */
const DEFAULT_BUSINESS: WidgetType[] = ['kpi.bookings_today', 'kpi.expected_revenue', 'kpi.staff_on_duty', 'kpi.occupancy', 'chart.bookings', 'chart.sales', 'list.next_appointments', 'list.staff_today', 'finance.structure', 'finance.expenses', 'card.reviews', 'card.store', 'card.digest', 'card.quick_links'];
const DEFAULT_EXPERT: WidgetType[] = ['kpi.bookings_today', 'kpi.expected_revenue', 'kpi.my_earnings', 'kpi.profile', 'list.my_today', 'card.profile', 'chart.bookings', 'chart.sales', 'card.reviews', 'card.store', 'card.digest', 'card.quick_links'];

export function newWidget(type: WidgetType, taken: Set<string>): Widget {
  const def = WIDGETS[type];
  const base = type.replace('.', '-').replace(/_/g, '-');
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return { id, type, size: def.size, ...(def.view ? { view: def.view } : {}) };
}

export function defaultWidgets(c: WidgetCtx): Widget[] {
  const taken = new Set<string>();
  return (c.d.variant === 'expert' ? DEFAULT_EXPERT : DEFAULT_BUSINESS)
    .filter((type) => WIDGETS[type].available(c))
    .map((type) => { const w = newWidget(type, taken); taken.add(w.id); return w; });
}

/** Keeps only widgets the member can use now, with a size and form that widget allows. */
export function usable(c: WidgetCtx, widgets: Widget[]): Widget[] {
  return widgets.filter((w) => WIDGETS[w.type]?.available(c)).map((w) => {
    const def = WIDGETS[w.type];
    return {
      ...w,
      size: def.sizes.includes(w.size) ? w.size : def.size,
      ...(def.views ? { view: w.view && def.views.includes(w.view) ? w.view : def.view } : { view: undefined }),
    };
  });
}

/** Column span on the 2-column (phone/tablet) and 4-column (desktop) grid. */
export const SPAN: Record<WidgetSize, string> = {
  s: 'col-span-1',
  m: 'col-span-2',
  l: 'col-span-2 lg:col-span-3',
  xl: 'col-span-2 lg:col-span-4',
};
