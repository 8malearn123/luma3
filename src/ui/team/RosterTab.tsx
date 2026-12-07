'use client';

import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import { DateTime } from 'luxon';
import { CalendarDays, ChevronLeft, ChevronRight, GripVertical, LayoutGrid, Plus, Send, Settings2, Trash2, UserPlus, X } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { SLOT_MINUTES, TASK_TONES, type RosterMode, type TaskTone } from '@/shared/schemas/roster';
import { api, ApiError } from '../api';
import { useApiQuery, useErrorMessage } from '../hooks';
import { Button } from '../components/button';
import { Field, Input, Select } from '../components/form';
import { Alert, Badge, EmptyState, ErrorState, LoadingState } from '../components/feedback';
import { ConfirmDialog, Dialog, Drawer } from '../components/overlay';
import { useToast } from '../components/toast';
import { cx } from '../components/cx';
import { useAccess } from '../shell/access-context';

type Col = { key: string; label: string; start: string; end: string; shift_id: string | null };
type Cell = { staff_id: string; column: string; task_id: string | null };
type Task = { id: string; name_ar: string | null; name_en: string | null; tone: TaskTone; archived_at: string | null };
type Person = {
  id: string; display_name: string; display_name_en: string | null; title_ar: string | null; title_en: string | null; staff_kind: 'specialist' | 'assistant' | 'employee';
  department: string | null; on_leave: string | null; working: Array<{ start: string; end: string }>; bookings: Array<{ start: string; end: string }>;
};
type Roster = { id: string; mode: RosterMode; opens_at: string; closes_at: string; slot_min: number | null; status: 'draft' | 'published'; version: number; changed_since_publish: boolean };
type Day = {
  branch: { id: string; name: string; timezone: string }; date: string; default_hours: { opens_at: string; closes_at: string } | null;
  roster: Roster | null; shifts: Array<{ id: string; label: string; start_time: string; end_time: string }>; columns: Col[]; people: string[]; cells: Cell[];
  tasks: Task[]; staff: Person[];
};
type GridResponse = Pick<Day, 'roster' | 'shifts' | 'columns' | 'people' | 'cells'> & { roster: Roster };

/** Task chips use status/identity tokens only (DESIGN_GUIDE §3). */
const TONE_CLS: Record<TaskTone, string> = {
  neutral: 'bg-accent-soft text-heading border-line-strong', info: 'bg-info-bg text-info border-info/30', ok: 'bg-ok-bg text-ok border-ok/30',
  warn: 'bg-warn-bg text-warn border-warn/30', brand: 'bg-highlight text-heading border-primary/40', danger: 'bg-danger-bg text-danger border-danger/30',
};
const DT = { person: 'application/x-luma-person', task: 'application/x-luma-task', cell: 'application/x-luma-cell' } as const;
const key = (staffId: string, col: string) => `${staffId}|${col}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);

/**
 * «جدول العمل اليومي» (task M4). The owner picks a date, creates an EMPTY grid
 * between opening and closing hours split by shifts or by hours, then drags
 * people (rows) and tasks (onto cells). Every change is saved at once (guarded by
 * a version); publishing notifies everyone placed. Every drag has a click /
 * keyboard alternative: «إضافة شخص» and clicking a cell to choose its task.
 */
export function RosterTab({ date: dateParam, onDate }: { date: string | null; onDate: (d: string) => void }) {
  const { t, pick } = useI18n();
  const access = useAccess();
  const toast = useToast();
  const msg = useErrorMessage();
  const today = DateTime.now().setZone(access.timezone).toISODate()!;
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : today;
  const [branchId, setBranchId] = useState<string>('');
  const branches = useApiQuery<{ items: Array<{ id: string; name: string; status: string }> }>(['branches', access.slug], access.api('/branches'));
  const activeBranches = (branches.data?.items ?? []).filter((b) => b.status === 'active');
  const qKey = ['roster', access.slug, date, branchId];
  const day = useApiQuery<Day>(qKey, access.api(`/rosters?date=${date}${branchId ? `&branch_id=${branchId}` : ''}`));
  const shift = (n: number) => onDate(DateTime.fromISO(date).plus({ days: n }).toISODate()!);
  // The grid keeps its own state while editing; it is rebuilt from the server only after a reload we ask for.
  const [gen, setGen] = useState(0);
  const reload = useCallback(async () => { await day.refetch(); setGen((g) => g + 1); }, [day]);

  return (
    <div className="flex flex-col gap-4" data-testid="roster-tab">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <Button variant="outline" size="sm" icon={<ChevronRight className="size-4 ltr:rotate-180" aria-hidden />} onClick={() => shift(-1)} aria-label={t('roster.prev_day')} />
          <Field label={t('roster.date')}>{(p) => <Input {...p} type="date" dir="ltr" value={date} onChange={(e) => e.target.value && onDate(e.target.value)} className="w-40" />}</Field>
          <Button variant="outline" size="sm" icon={<ChevronLeft className="size-4 ltr:rotate-180" aria-hidden />} onClick={() => shift(1)} aria-label={t('roster.next_day')} />
          {date !== today ? <Button variant="ghost" size="sm" onClick={() => onDate(today)}>{t('roster.today')}</Button> : null}
          {activeBranches.length > 1 ? (
            <Field label={t('roster.branch')}>{(p) => (
              <Select {...p} value={branchId || day.data?.branch.id || ''} onChange={(e) => setBranchId(e.target.value)}>
                {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            )}</Field>
          ) : null}
        </div>
      </div>
      <p className="text-sm text-ink-muted">{t('roster.hint')}</p>
      {day.isLoading ? <LoadingState rows={6} /> : day.error ? <ErrorState error={day.error} onRetry={() => day.refetch()} /> : !day.data ? null
        : !day.data.roster ? <SetupCard day={day.data} onSaved={reload} />
          : <Grid key={`${day.data.roster.id}:${gen}`} day={day.data as Day & { roster: Roster }} reload={reload} toastErr={(e) => toast({ tone: 'danger', text: msg(e) })} pick={pick} />}
    </div>
  );
}

type ShiftDraft = { id?: string; label: string; start_time: string; end_time: string };
const fmtMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** Equal shifts (rounded to 30 minutes) between opening and closing. */
function presetShifts(opens: string, closes: string, labels: string[]): ShiftDraft[] {
  const a = toMin(opens), b = toMin(closes), n = labels.length;
  if (b <= a) return [];
  const step = Math.round((b - a) / n / 30) * 30 || Math.floor((b - a) / n);
  return labels.map((label, i) => ({ label, start_time: fmtMin(a + i * step), end_time: i === n - 1 ? closes : fmtMin(a + (i + 1) * step) }));
}

// ── Setup: hours + split (creates the empty grid, or edits it) ───────────────
function SetupForm({ day, onSaved, onCancel }: { day: Day; onSaved: (r: GridResponse) => void; onCancel?: () => void }) {
  const { t } = useI18n();
  const access = useAccess();
  const msg = useErrorMessage();
  const r = day.roster;
  const [mode, setMode] = useState<RosterMode>(r?.mode ?? 'shifts');
  const [opens, setOpens] = useState(r?.opens_at ?? day.default_hours?.opens_at ?? '10:00');
  const [closes, setCloses] = useState(r?.closes_at ?? day.default_hours?.closes_at ?? '22:00');
  const [slot, setSlot] = useState<number>(r?.slot_min ?? 60);
  const labelsFor = (n: 2 | 3) => (n === 2 ? [t('roster.morning'), t('roster.evening')] : [t('roster.morning'), t('roster.middle'), t('roster.evening')]);
  const [shifts, setShifts] = useState<ShiftDraft[]>(() => (day.shifts.length ? day.shifts : presetShifts(opens, closes, labelsFor(2))));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [confirmMode, setConfirmMode] = useState(false);
  const preset = (n: 2 | 3) => { const x = presetShifts(opens, closes, labelsFor(n)); if (x.length) setShifts(x); };

  async function submit(force = false) {
    if (r && r.mode !== mode && !force) { setConfirmMode(true); return; }
    setBusy(true); setErr(null);
    try {
      const out = await api<GridResponse>(access.api('/rosters'), { method: 'PUT', body: {
        date: day.date, branch_id: day.branch.id, mode, opens_at: opens, closes_at: closes,
        ...(mode === 'hours' ? { slot_min: slot } : { shifts }), ...(r ? { version: r.version } : {}),
      } });
      setConfirmMode(false);
      onSaved(out);
    } catch (e) { setErr(e); setConfirmMode(false); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-col gap-4">
      {err ? <Alert tone="danger">{msg(err)}</Alert> : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t('roster.mode')}</legend>
        <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('roster.mode')}>
          {(['shifts', 'hours'] as const).map((m) => (
            <label key={m} className={cx('flex cursor-pointer items-start gap-2 rounded-xl border p-3', mode === m ? 'border-primary bg-accent-soft' : 'border-line')}>
              <input type="radio" name="roster-mode" className="mt-1 accent-primary" checked={mode === m} onChange={() => setMode(m)} />
              <span><span className="block font-medium">{t(`roster.modes.${m}`)}</span><span className="block text-xs text-ink-muted">{t(`roster.mode_hint.${m}`)}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('roster.opens')}>{(p) => <Input {...p} type="time" dir="ltr" step={1800} value={opens} onChange={(e) => setOpens(e.target.value)} />}</Field>
        <Field label={t('roster.closes')}>{(p) => <Input {...p} type="time" dir="ltr" step={1800} value={closes} onChange={(e) => setCloses(e.target.value)} />}</Field>
        {mode === 'hours' ? (
          <Field label={t('roster.slot')}>{(p) => (
            <Select {...p} value={slot} onChange={(e) => setSlot(Number(e.target.value))}>
              {SLOT_MINUTES.map((n) => <option key={n} value={n}>{n % 60 === 0 ? t('roster.hours_n', { n: n / 60 }) : t('roster.minutes', { n })}</option>)}
            </Select>
          )}</Field>
        ) : null}
      </div>
      {day.default_hours && !r ? <p className="text-xs text-ink-muted">{t('roster.default_hours_note')}</p> : null}
      {mode === 'shifts' ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t('roster.shifts')}</legend>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => preset(2)}>{t('roster.preset_two')}</Button>
            <Button size="sm" variant="outline" onClick={() => preset(3)}>{t('roster.preset_three')}</Button>
          </div>
          <ul className="flex flex-col gap-2">
            {shifts.map((s, i) => (
              <li key={s.id ?? i} className="grid grid-cols-[1fr_auto_auto_auto] items-end gap-2">
                <Field label={t('roster.shift_label')}>{(p) => <Input {...p} maxLength={40} value={s.label} onChange={(e) => setShifts(shifts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />}</Field>
                <Field label={t('roster.shift_start')}>{(p) => <Input {...p} type="time" dir="ltr" step={1800} value={s.start_time} onChange={(e) => setShifts(shifts.map((x, j) => (j === i ? { ...x, start_time: e.target.value } : x)))} className="w-28" />}</Field>
                <Field label={t('roster.shift_end')}>{(p) => <Input {...p} type="time" dir="ltr" step={1800} value={s.end_time} onChange={(e) => setShifts(shifts.map((x, j) => (j === i ? { ...x, end_time: e.target.value } : x)))} className="w-28" />}</Field>
                <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" aria-hidden />} aria-label={t('roster.remove_shift')} onClick={() => setShifts(shifts.filter((_, j) => j !== i))} />
              </li>
            ))}
          </ul>
          {shifts.length < 8 ? <Button size="sm" variant="ghost" className="self-start" icon={<Plus className="size-4" aria-hidden />}
            onClick={() => setShifts([...shifts, { label: '', start_time: opens, end_time: closes }])}>{t('roster.add_shift')}</Button> : null}
        </fieldset>
      ) : null}
      <div className="flex justify-end gap-2">
        {onCancel ? <Button variant="ghost" onClick={onCancel}>{t('actions.cancel')}</Button> : null}
        <Button loading={busy} disabled={mode === 'shifts' && (!shifts.length || shifts.some((s) => !s.label.trim()))} onClick={() => submit()}>
          {r ? t('roster.save_settings') : t('roster.create')}
        </Button>
      </div>
      <ConfirmDialog open={confirmMode} onClose={() => setConfirmMode(false)} onConfirm={() => submit(true)} loading={busy} danger
        title={t('roster.mode_change_title')} body={t('roster.mode_change_body')} confirmLabel={t('roster.mode_change_confirm')} />
    </div>
  );
}

function SetupCard({ day, onSaved }: { day: Day; onSaved: () => void }) {
  const { t } = useI18n();
  return (
    <section className="rounded-2xl border border-line bg-surface p-5" aria-labelledby="roster-setup-title">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft"><LayoutGrid className="size-5 text-brand" aria-hidden /></span>
        <div><h2 id="roster-setup-title" className="font-semibold text-heading">{t('roster.start_title')}</h2><p className="text-sm text-ink-muted">{t('roster.start_hint')}</p></div>
      </div>
      <SetupForm day={day} onSaved={onSaved} />
    </section>
  );
}

// ── The grid ────────────────────────────────────────────────────────────────
function Grid({ day, reload, toastErr, pick }: { day: Day & { roster: Roster }; reload: () => Promise<void>; toastErr: (e: unknown) => void; pick: (ar: string | null, en: string | null) => string }) {
  const { t } = useI18n();
  const access = useAccess();
  const toast = useToast();
  const [people, setPeople] = useState<string[]>(day.people);
  const [cells, setCells] = useState<Map<string, string | null>>(() => new Map(day.cells.map((c) => [key(c.staff_id, c.column), c.task_id])));
  const [meta, setMeta] = useState<Roster>(day.roster);
  const [tasks, setTasks] = useState<Task[]>(day.tasks);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState(false);
  const [menu, setMenu] = useState<{ staffId: string; col: Col } | null>(null);
  const [addPerson, setAddPerson] = useState('');
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const version = useRef(day.roster.version);
  const pending = useRef<{ people: string[]; cells: Cell[] } | null>(null);
  const inflight = useRef(false);
  const staffById = useMemo(() => new Map(day.staff.map((s) => [s.id, s])), [day.staff]);
  const taskById = useMemo(() => new Map(tasks.map((x) => [x.id, x])), [tasks]);
  const cols = day.columns;
  const activeTasks = tasks.filter((x) => !x.archived_at);

  /** Sends the latest grid; changes made while a save is in flight go in the next request (one at a time). */
  const flush = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    setSaving(true);
    while (pending.current) {
      const body = pending.current;
      pending.current = null;
      try {
        const r = await api<GridResponse>(access.api(`/rosters/${day.roster.id}/grid`), { method: 'PUT', body: { ...body, version: version.current } });
        version.current = r.roster.version;
        setMeta(r.roster);
      } catch (e) {
        pending.current = null;
        if (e instanceof ApiError && e.status === 409) toast({ tone: 'info', text: t('roster.conflict') }); else toastErr(e);
        inflight.current = false;
        setSaving(false);
        await reload(); // re-reads the server state (this grid remounts with it)
        return;
      }
    }
    inflight.current = false;
    setSaving(false);
  }, [access, day.roster.id, reload, t, toast, toastErr]);

  const commit = (nextPeople: string[], nextCells: Map<string, string | null>) => {
    setPeople(nextPeople);
    setCells(nextCells);
    pending.current = {
      people: nextPeople,
      cells: [...nextCells.entries()].map(([k, task]) => { const [staff_id, column] = k.split('|') as [string, string]; return { staff_id, column, task_id: task }; }),
    };
    void flush();
  };

  const placeable = (id: string) => { const p = staffById.get(id); return !!p && !p.on_leave; };
  const addRow = (id: string) => {
    if (!placeable(id)) { toast({ tone: 'info', text: t('errors.staff_on_leave') }); return null; }
    return people.includes(id) ? people : [...people, id];
  };
  const removeRow = (id: string) => {
    const next = new Map([...cells].filter(([k]) => !k.startsWith(`${id}|`)));
    commit(people.filter((p) => p !== id), next);
  };
  const setCell = (staffId: string, colKey: string, task: string | null | undefined, from?: string) => {
    const next = new Map(cells);
    if (from && from !== key(staffId, colKey)) next.delete(from);
    if (task === undefined) next.delete(key(staffId, colKey)); else next.set(key(staffId, colKey), task);
    const nextPeople = addRow(staffId);
    if (!nextPeople) return;
    commit(nextPeople, next);
  };

  // Drag & drop (HTML5). Each handler has a click alternative.
  const onDragStart = (type: keyof typeof DT, value: string) => (e: DragEvent) => { e.dataTransfer.setData(DT[type], value); e.dataTransfer.effectAllowed = type === 'cell' ? 'move' : 'copy'; };
  const accepts = (e: DragEvent) => [DT.person, DT.task, DT.cell].some((x) => e.dataTransfer.types.includes(x));
  const dropOnCell = (staffId: string, col: Col) => (e: DragEvent) => {
    e.preventDefault(); setDragOver(null);
    const person = e.dataTransfer.getData(DT.person);
    const task = e.dataTransfer.getData(DT.task);
    const moved = e.dataTransfer.getData(DT.cell);
    if (person) {
      // A person dropped on a column: placed there (keeps the task already in her cell, if any).
      const target = person;
      setCell(target, col.key, cells.get(key(target, col.key)) ?? null);
    } else if (task) setCell(staffId, col.key, task);
    else if (moved) setCell(staffId, col.key, cells.get(moved) ?? null, moved);
  };
  const dropOnBody = (e: DragEvent) => {
    e.preventDefault(); setDragOver(null);
    const person = e.dataTransfer.getData(DT.person);
    if (person) { const next = addRow(person); if (next && next !== people) commit(next, cells); }
  };

  async function publish() {
    setPublishing(true);
    try {
      while (inflight.current || pending.current) await new Promise((r) => setTimeout(r, 100));
      const r = await api<GridResponse>(access.api(`/rosters/${day.roster.id}/publish`), { method: 'POST', body: { version: version.current } });
      version.current = r.roster.version;
      setMeta(r.roster);
      toast({ tone: 'ok', text: t('roster.published_toast', { n: r.people.length }) });
    } catch (e) { toastErr(e); if (e instanceof ApiError && e.status === 409) await reload(); } finally { setPublishing(false); }
  }

  const statusBadge = meta.status === 'published' && meta.changed_since_publish ? <Badge tone="warn">{t('roster.status.changed')}</Badge>
    : meta.status === 'published' ? <Badge tone="ok">{t('roster.status.published')}</Badge> : <Badge>{t('roster.status.draft')}</Badge>;
  const groups = (['specialist', 'assistant', 'employee'] as const).map((k) => ({ k, rows: day.staff.filter((s) => s.staff_kind === k) })).filter((g) => g.rows.length);
  const filled = [...cells.keys()].length;
  const notInGrid = day.staff.filter((s) => !people.includes(s.id) && !s.on_leave);
  const colLabel = (c: Col) => (meta.mode === 'shifts' ? `${c.label} (${c.start}–${c.end})` : `${c.start}–${c.end}`);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <CalendarDays className="size-4 text-brand" aria-hidden />
          <span className="font-medium text-heading">{t(`roster.modes.${meta.mode}`)} · <span dir="ltr">{meta.opens_at}–{meta.closes_at}</span></span>
          {statusBadge}
          <span className="text-ink-muted">{t('roster.summary', { people: people.length, cells: filled })}</span>
          <span className="text-xs text-ink-muted" aria-live="polite">{saving ? t('roster.saving') : t('roster.saved')}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" icon={<Settings2 className="size-4" aria-hidden />} onClick={() => setSettings(true)}>{t('roster.settings')}</Button>
          {meta.status !== 'published' || meta.changed_since_publish ? (
            <Button size="sm" icon={<Send className="size-4" aria-hidden />} loading={publishing} disabled={!people.length} onClick={publish}>
              {meta.status === 'published' ? t('roster.republish') : t('roster.publish')}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        {/* Pool: people + tasks to drag */}
        <aside className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-3" aria-label={t('roster.people')}>
          <p className="text-xs text-ink-muted">{t('roster.drag_hint')}</p>
          {groups.map((g) => (
            <section key={g.k} aria-labelledby={`pool-${g.k}`}>
              <h3 id={`pool-${g.k}`} className="mb-1 text-xs font-semibold text-ink-muted">{t(`roster.groups.${g.k}`)}</h3>
              <ul className="flex flex-col gap-1">
                {g.rows.map((s) => {
                  const inGrid = people.includes(s.id);
                  const hours = s.working[0];
                  return (
                    <li key={s.id} draggable={!s.on_leave} onDragStart={onDragStart('person', s.id)} data-testid={`pool-person-${s.display_name_en ?? s.display_name}`}
                      className={cx('flex items-center gap-2 rounded-lg border px-2 py-1.5 text-sm', s.on_leave ? 'cursor-not-allowed border-line bg-surface-muted text-ink-muted' : 'cursor-grab border-line bg-surface hover:border-line-strong active:cursor-grabbing')}>
                      {!s.on_leave ? <GripVertical className="size-3.5 shrink-0 text-line-strong" aria-hidden /> : null}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{pick(s.display_name, s.display_name_en)}</span>
                        <span className="block truncate text-[11px] text-ink-muted">
                          {s.on_leave ? t('roster.on_leave') : hours ? <span dir="ltr">{t('roster.working', { from: hours.start, to: hours.end })}</span> : t('roster.not_working')}
                        </span>
                      </span>
                      {inGrid ? <Badge tone="ok" className="shrink-0">{t('roster.in_grid')}</Badge> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <TaskPalette tasks={activeTasks} onDragStart={(id) => onDragStart('task', id)} onAdded={(x) => setTasks([...tasks, x])} pick={pick} />
        </aside>

        {/* The grid itself */}
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('roster.add_person')} className="min-w-56">{(p) => (
              <Select {...p} value={addPerson} onChange={(e) => setAddPerson(e.target.value)}>
                <option value="">{t('roster.choose_person')}</option>
                {notInGrid.map((s) => <option key={s.id} value={s.id}>{pick(s.display_name, s.display_name_en)}</option>)}
              </Select>
            )}</Field>
            <Button variant="outline" size="sm" icon={<UserPlus className="size-4" aria-hidden />} disabled={!addPerson}
              onClick={() => { const n = addRow(addPerson); if (n) commit(n, cells); setAddPerson(''); }}>{t('actions.add')}</Button>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface" onDragOver={(e) => { if (accepts(e)) e.preventDefault(); }} onDrop={dropOnBody}>
            <table className="w-full min-w-max border-collapse text-sm" data-testid="roster-grid">
              <caption className="sr-only">{t('roster.title')} {day.date}</caption>
              <thead>
                <tr className="bg-surface-muted text-xs text-ink-muted">
                  <th scope="col" className="sticky start-0 z-10 min-w-40 border-b border-e border-line bg-surface-muted px-3 py-2 text-start font-medium">{t('roster.person_col')}</th>
                  {cols.map((c) => (
                    <th key={c.key} scope="col" className="min-w-28 border-b border-e border-line px-2 py-2 text-center font-medium">
                      {meta.mode === 'shifts' ? <span className="block text-heading">{c.label}</span> : null}
                      <span dir="ltr" className="block">{c.start}–{c.end}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map((id) => {
                  const s = staffById.get(id);
                  const name = s ? pick(s.display_name, s.display_name_en) : '—';
                  return (
                    <tr key={id} data-testid={`roster-row-${s?.display_name_en ?? s?.display_name ?? id}`}>
                      <th scope="row" className="sticky start-0 z-10 border-b border-e border-line bg-surface px-3 py-2 text-start font-medium">
                        <span className="flex items-center justify-between gap-2">
                          <span className="min-w-0"><span className="block truncate">{name}</span>
                            {s ? <span className="block truncate text-[11px] font-normal text-ink-muted">{s.department ? t(`team_ui.departments.${s.department}`) : t(`team_ui.kinds.${s.staff_kind}`)}</span> : null}</span>
                          <Button variant="ghost" size="sm" className="size-7 shrink-0 px-0" icon={<X className="size-3.5" aria-hidden />} aria-label={t('roster.remove_person', { name })} onClick={() => removeRow(id)} />
                        </span>
                      </th>
                      {cols.map((c) => {
                        const k = key(id, c.key);
                        const has = cells.has(k);
                        const task = has ? cells.get(k) : undefined;
                        const tk = task ? taskById.get(task) : undefined;
                        const offShift = !!s && !s.working.some((w) => overlaps(w, c));
                        const booked = s ? s.bookings.filter((b) => overlaps(b, c)).length : 0;
                        return (
                          <td key={c.key} className={cx('h-14 border-b border-e border-line p-1 align-top', offShift && 'bg-surface-muted', dragOver === k && 'outline outline-2 -outline-offset-2 outline-primary')}
                            onDragOver={(e) => { if (accepts(e)) { e.preventDefault(); setDragOver(k); } }} onDragLeave={() => setDragOver((d) => (d === k ? null : d))} onDrop={(e) => { e.stopPropagation(); dropOnCell(id, c)(e); }}>
                            <button type="button" onClick={() => setMenu({ staffId: id, col: c })} data-testid={`cell-${s?.display_name_en ?? id}-${c.start}`}
                              aria-label={`${t('roster.cell_label', { name, col: colLabel(c) })}: ${tk ? pick(tk.name_ar, tk.name_en) : has ? t('roster.cell_assigned') : t('roster.cell_empty')}`}
                              className="flex h-full w-full flex-col items-stretch gap-0.5 rounded-md text-start focus:outline-none focus-visible:ring-2 focus-visible:ring-line-strong">
                              {has ? (
                                <span draggable onDragStart={onDragStart('cell', k)}
                                  className={cx('flex cursor-grab items-center gap-1 rounded-md border px-1.5 py-1 text-xs font-medium', tk ? TONE_CLS[tk.tone] : 'border-dashed border-line-strong bg-surface text-ink-muted')}>
                                  <GripVertical className="size-3 shrink-0 opacity-60" aria-hidden />
                                  <span className="truncate">{tk ? pick(tk.name_ar, tk.name_en) : t('roster.cell_assigned')}</span>
                                </span>
                              ) : null}
                              <span className="flex flex-wrap gap-1 text-[10px] text-ink-muted">
                                {booked ? <span className="rounded bg-info-bg px-1 text-info">{t('roster.booked_n', { n: booked })}</span> : null}
                                {offShift && !has ? <span>{t('roster.outside_hours')}</span> : null}
                              </span>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                <tr>
                  <td colSpan={cols.length + 1} className={cx('px-3 py-4 text-center text-xs text-ink-muted', dragOver === 'body' && 'bg-accent-soft')}
                    onDragOver={(e) => { if (accepts(e)) { e.preventDefault(); setDragOver('body'); } }} onDragLeave={() => setDragOver(null)}>
                    {people.length ? t('roster.drop_person_here') : t('roster.empty_grid')}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {menu ? (
        <CellMenu name={pick(staffById.get(menu.staffId)?.display_name ?? '', staffById.get(menu.staffId)?.display_name_en ?? null)} col={colLabel(menu.col)}
          tasks={activeTasks} current={cells.has(key(menu.staffId, menu.col.key)) ? cells.get(key(menu.staffId, menu.col.key)) ?? null : undefined} pick={pick}
          onClose={() => setMenu(null)}
          onPick={(task) => { setCell(menu.staffId, menu.col.key, task); setMenu(null); }} />
      ) : null}
      <Drawer open={settings} onClose={() => setSettings(false)} title={t('roster.settings')} wide>
        <SetupForm day={{ ...day, roster: meta }} onCancel={() => setSettings(false)}
          onSaved={async () => { setSettings(false); await reload(); }} />
      </Drawer>
    </div>
  );
}

/** Click / keyboard alternative to dragging a task onto a cell. */
function CellMenu({ name, col, tasks, current, pick, onPick, onClose }: {
  name: string; col: string; tasks: Task[]; current: string | null | undefined; pick: (a: string | null, b: string | null) => string;
  onPick: (task: string | null | undefined) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog open onClose={onClose} title={t('roster.cell_menu_title', { name, col })}>
      <ul className="flex flex-col gap-1" aria-label={t('roster.set_task')}>
        {tasks.map((x) => (
          <li key={x.id}>
            <button type="button" onClick={() => onPick(x.id)} aria-pressed={current === x.id}
              className={cx('flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-start text-sm', TONE_CLS[x.tone], current === x.id && 'ring-2 ring-primary')}>
              {pick(x.name_ar, x.name_en)}
            </button>
          </li>
        ))}
        <li><button type="button" onClick={() => onPick(null)} aria-pressed={current === null} className={cx('w-full rounded-lg border border-dashed border-line-strong px-3 py-2 text-start text-sm', current === null && 'ring-2 ring-primary')}>{t('roster.no_task')}</button></li>
        {current !== undefined ? <li><Button variant="ghost" className="w-full justify-start" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => onPick(undefined)}>{t('roster.clear_cell')}</Button></li> : null}
      </ul>
    </Dialog>
  );
}

function TaskPalette({ tasks, onDragStart, onAdded, pick }: { tasks: Task[]; onDragStart: (id: string) => (e: DragEvent) => void; onAdded: (t: Task) => void; pick: (a: string | null, b: string | null) => string }) {
  const { t, locale } = useI18n();
  const access = useAccess();
  const msg = useErrorMessage();
  const [name, setName] = useState('');
  const [tone, setTone] = useState<TaskTone>('info');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  async function add() {
    setBusy(true); setErr(null);
    try {
      const x = await api<Task>(access.api('/roster-tasks'), { body: { [locale === 'en' ? 'name_en' : 'name_ar']: name.trim(), tone } });
      onAdded(x); setName('');
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }
  return (
    <section aria-labelledby="pool-tasks">
      <h3 id="pool-tasks" className="mb-1 text-xs font-semibold text-ink-muted">{t('roster.tasks')}</h3>
      <ul className="flex flex-wrap gap-1.5">
        {tasks.map((x) => (
          <li key={x.id} draggable onDragStart={onDragStart(x.id)} data-testid={`pool-task-${x.name_en ?? x.name_ar}`}
            className={cx('flex cursor-grab items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium active:cursor-grabbing', TONE_CLS[x.tone])}>
            <GripVertical className="size-3 opacity-60" aria-hidden />{pick(x.name_ar, x.name_en)}
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-col gap-1.5">
        {err ? <p className="text-xs text-danger" role="alert">{msg(err)}</p> : null}
        <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={t('roster.new_task')} aria-label={t('roster.task_name')} />
        <div className="flex gap-1.5">
          <Select value={tone} onChange={(e) => setTone(e.target.value as TaskTone)} aria-label={t('roster.task_tone')} className="flex-1">
            {TASK_TONES.map((x) => <option key={x} value={x}>{t(`roster.tones.${x}`)}</option>)}
          </Select>
          <Button size="sm" variant="outline" loading={busy} disabled={!name.trim()} icon={<Plus className="size-4" aria-hidden />} onClick={add}>{t('roster.add_task')}</Button>
        </div>
      </div>
    </section>
  );
}
