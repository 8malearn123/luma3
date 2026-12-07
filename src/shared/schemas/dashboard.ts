import { z } from 'zod';

/**
 * Task N4: a member's own dashboard layout. The layout only names widgets, their
 * order, size and form; each widget reads its data through the normal
 * permission-checked APIs, and the client drops widgets the member may not see.
 */
export const WIDGET_TYPES = [
  'kpi.bookings_today', 'kpi.expected_revenue', 'kpi.staff_on_duty', 'kpi.occupancy', 'kpi.my_earnings', 'kpi.profile',
  'chart.bookings', 'chart.sales', 'finance.structure', 'finance.expenses',
  'list.next_appointments', 'list.my_today', 'list.staff_today',
  'card.reviews', 'card.profile', 'card.store', 'card.digest', 'card.quick_links',
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

/** Widths on a four-column grid: s = 1, m = 2, l = 3, xl = 4 columns (one column on phones). */
export const WIDGET_SIZES = ['s', 'm', 'l', 'xl'] as const;
export type WidgetSize = (typeof WIDGET_SIZES)[number];

/** Forms a widget can take; each widget allows a subset. */
export const WIDGET_VIEWS = ['number', 'columns', 'bar', 'donut', 'table', 'list'] as const;
export type WidgetView = (typeof WIDGET_VIEWS)[number];

export const widgetSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  type: z.enum(WIDGET_TYPES),
  size: z.enum(WIDGET_SIZES),
  view: z.enum(WIDGET_VIEWS).optional(),
});
export type Widget = z.infer<typeof widgetSchema>;

export const dashboardLayoutSchema = z.object({
  version: z.literal(1),
  widgets: z.array(widgetSchema).max(40),
}).superRefine((l, ctx) => {
  const ids = new Set<string>();
  l.widgets.forEach((w, i) => {
    if (ids.has(w.id)) ctx.addIssue({ code: 'custom', path: ['widgets', i, 'id'], message: 'duplicate_widget_id' });
    ids.add(w.id);
  });
});
export type DashboardLayout = z.infer<typeof dashboardLayoutSchema>;
