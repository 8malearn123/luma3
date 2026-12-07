import { z } from 'zod';

/** Task M4: the daily work grid («جدول العمل اليومي»). */
export const ROSTER_MODES = ['shifts', 'hours'] as const;
export type RosterMode = (typeof ROSTER_MODES)[number];
export const SLOT_MINUTES = [30, 60, 90, 120, 180, 240] as const;
export const TASK_TONES = ['neutral', 'info', 'ok', 'warn', 'brand', 'danger'] as const;
export type TaskTone = (typeof TASK_TONES)[number];

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const rosterQuery = z.object({ date: isoDate, branch_id: z.string().uuid().optional() });

/** Create the day's empty grid, or change how it is split (clears placements that no longer fit). */
export const rosterSetupInput = z.object({
  date: isoDate,
  branch_id: z.string().uuid(),
  mode: z.enum(ROSTER_MODES),
  opens_at: hhmm,
  closes_at: hhmm,
  slot_min: z.number().int().refine((n) => (SLOT_MINUTES as readonly number[]).includes(n), 'Unsupported slot length').optional(),
  shifts: z.array(z.object({ id: z.string().uuid().optional(), label: z.string().trim().min(1).max(40), start_time: hhmm, end_time: hhmm })).max(8).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  version: z.number().int().positive().optional(),
}).superRefine((v, ctx) => {
  if (v.closes_at <= v.opens_at) ctx.addIssue({ code: 'custom', path: ['closes_at'], message: 'Closing must be after opening' });
  if (v.mode === 'hours' && !v.slot_min) ctx.addIssue({ code: 'custom', path: ['slot_min'], message: 'Choose the slot length' });
  if (v.mode === 'shifts' && !v.shifts?.length) ctx.addIssue({ code: 'custom', path: ['shifts'], message: 'Add at least one shift' });
  for (const [i, s] of (v.shifts ?? []).entries()) {
    if (s.end_time <= s.start_time) ctx.addIssue({ code: 'custom', path: ['shifts', i, 'end_time'], message: 'Shift end must be after its start' });
    if (s.start_time < v.opens_at || s.end_time > v.closes_at) ctx.addIssue({ code: 'custom', path: ['shifts', i], message: 'Shifts must be within opening hours' });
  }
});

/** The whole grid after a drag & drop (saved atomically, guarded by the version). */
export const rosterGridInput = z.object({
  version: z.number().int().positive(),
  people: z.array(z.string().uuid()).max(80),
  cells: z.array(z.object({
    staff_id: z.string().uuid(),
    /** The column: a shift id (shift mode) or the slot start "HH:MM" (hour mode). */
    column: z.string().min(1).max(40),
    task_id: z.string().uuid().nullable(),
    note: z.string().trim().max(200).nullable().optional(),
  })).max(2000),
});

export const rosterTaskInput = z.object({
  name_ar: z.string().trim().min(1).max(60).nullable().optional(),
  name_en: z.string().trim().min(1).max(60).nullable().optional(),
  tone: z.enum(TASK_TONES).default('neutral'),
}).refine((v) => !!(v.name_ar || v.name_en), { message: 'A name is required', path: ['name_ar'] });

export const rosterTaskPatch = z.object({
  name_ar: z.string().trim().min(1).max(60).nullable().optional(),
  name_en: z.string().trim().min(1).max(60).nullable().optional(),
  tone: z.enum(TASK_TONES).optional(),
  archived: z.boolean().optional(),
});

/** Hourly columns between opening and closing ("HH:MM" starts; the last one may be shorter). */
export function hourColumns(opens: string, closes: string, slotMin: number) {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const out: Array<{ key: string; start: string; end: string }> = [];
  for (let m = toMin(opens); m < toMin(closes); m += slotMin) out.push({ key: fmt(m), start: fmt(m), end: fmt(Math.min(m + slotMin, toMin(closes))) });
  return out;
}
