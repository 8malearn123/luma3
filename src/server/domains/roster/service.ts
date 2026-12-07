import { sql } from 'kysely';
import type { z } from 'zod';
import { DateTime } from 'luxon';
import { withTenant, type Tx } from '../../db/client';
import { AppError, Errors } from '../../http/errors';
import { audit, type AuditActor } from '../../infra/audit';
import { notifyStaff } from '../../infra/notify';
import type { TenantAccess } from '../../tenancy/access';
import { hourColumns, type rosterGridInput, type rosterSetupInput, type rosterTaskInput, type rosterTaskPatch } from '@/shared/schemas/roster';

/**
 * Task M4 — the daily work grid («جدول العمل اليومي»).
 * One roster per branch and date. It starts EMPTY between the business's opening
 * and closing hours; the owner splits it by shifts or by hourly slots, places
 * people (rows) and the tasks they do (cells). It is a work plan only: booking
 * availability stays with working hours / leave / bookings, which the grid shows
 * as context so the owner sees conflicts while planning.
 */

const hm = (t: string) => t.slice(0, 5);

/** Starter tasks, created the first time a business opens the grid (the owner can rename / archive them). */
const DEFAULT_TASKS: Array<{ name_ar: string; name_en: string; tone: string }> = [
  { name_ar: 'خدمة العميلات', name_en: 'Serving clients', tone: 'brand' },
  { name_ar: 'الاستقبال', name_en: 'Reception', tone: 'info' },
  { name_ar: 'تنظيف وتعقيم', name_en: 'Cleaning & sterilising', tone: 'ok' },
  { name_ar: 'ترتيب المخزون', name_en: 'Stock & shelves', tone: 'warn' },
  { name_ar: 'تدريب', name_en: 'Training', tone: 'neutral' },
  { name_ar: 'استراحة', name_en: 'Break', tone: 'neutral' },
];

async function ensureDefaultTasks(trx: Tx, tenantId: string) {
  const any = await trx.selectFrom('roster_tasks').select('id').limit(1).executeTakeFirst();
  if (any) return;
  await trx.insertInto('roster_tasks').values(DEFAULT_TASKS.map((t, i) => ({ tenant_id: tenantId, ...t, sort: i }))).execute();
}

async function resolveBranch(trx: Tx, branchId?: string) {
  const b = branchId
    ? await trx.selectFrom('branches').select(['id', 'name', 'timezone']).where('id', '=', branchId).where('status', '=', 'active').executeTakeFirst()
    : await trx.selectFrom('branches').select(['id', 'name', 'timezone']).where('status', '=', 'active').orderBy('is_primary', 'desc').orderBy('created_at').executeTakeFirst();
  if (!b) throw Errors.notFound('branch');
  return b;
}

/** Columns of a roster: its shifts, or hourly slots between opening and closing. */
function columnsOf(r: { mode: string; opens_at: string; closes_at: string; slot_min: number | null }, shifts: Array<{ id: string; label: string; start_time: string; end_time: string }>) {
  if (r.mode === 'shifts') return shifts.map((s) => ({ key: s.id, label: s.label, start: hm(s.start_time), end: hm(s.end_time), shift_id: s.id as string | null }));
  return hourColumns(hm(r.opens_at), hm(r.closes_at), r.slot_min ?? 60).map((c) => ({ key: c.key, label: `${c.start}–${c.end}`, start: c.start, end: c.end, shift_id: null as string | null }));
}

async function loadRoster(trx: Tx, rosterId: string) {
  const r = await trx.selectFrom('day_rosters').selectAll().where('id', '=', rosterId).executeTakeFirst();
  if (!r) throw Errors.notFound('roster');
  const [shifts, people, cells] = await Promise.all([
    trx.selectFrom('roster_shifts').selectAll().where('roster_id', '=', r.id).orderBy('sort').orderBy('start_time').execute(),
    trx.selectFrom('roster_people').selectAll().where('roster_id', '=', r.id).orderBy('sort').execute(),
    trx.selectFrom('roster_cells').selectAll().where('roster_id', '=', r.id).execute(),
  ]);
  const columns = columnsOf(r, shifts);
  const colOf = (c: { shift_id: string | null; start_time: string; end_time: string }) =>
    c.shift_id ?? columns.find((x) => x.start === hm(c.start_time))?.key ?? hm(c.start_time);
  return {
    roster: {
      id: r.id, branch_id: r.branch_id, date: r.on_date, mode: r.mode, opens_at: hm(r.opens_at), closes_at: hm(r.closes_at), slot_min: r.slot_min,
      status: r.status, version: r.version, notes: r.notes, published_at: r.published_at,
      changed_since_publish: !!r.published_at && r.updated_at > r.published_at,
    },
    shifts: shifts.map((s) => ({ id: s.id, label: s.label, start_time: hm(s.start_time), end_time: hm(s.end_time) })),
    columns,
    people: people.map((p) => p.staff_id),
    cells: cells.map((c) => ({ staff_id: c.staff_id, column: colOf(c), start: hm(c.start_time), end: hm(c.end_time), task_id: c.task_id, note: c.note })),
  };
}

/** Local-day context per staff member: leave, working hours, bookings (as HH:MM ranges). */
async function dayContext(trx: Tx, tz: string, branchId: string, date: string) {
  const day = DateTime.fromISO(date, { zone: tz });
  const from = day.startOf('day').toJSDate();
  const to = day.plus({ days: 1 }).startOf('day').toJSDate();
  const weekday = day.weekday % 7; // luxon: Monday=1 … Sunday=7 → 0 = Sunday
  const local = (d: Date) => DateTime.fromJSDate(d, { zone: tz });
  const clip = (d: Date) => (d < from ? '00:00' : d >= to ? '24:00' : local(d).toFormat('HH:mm'));
  const [leave, hours, overrides, bookings] = await Promise.all([
    sql<{ staff_id: string; leave_type: string }>`
      select staff_id, leave_type from leave_requests
      where status = 'approved' and during && tstzrange(${from}, ${to}, '[)')`.execute(trx),
    trx.selectFrom('working_hours').select(['staff_id', 'start_time', 'end_time']).where('branch_id', '=', branchId).where('weekday', '=', weekday)
      .where((eb) => eb.or([eb('effective_from', 'is', null), eb('effective_from', '<=', date)]))
      .where((eb) => eb.or([eb('effective_to', 'is', null), eb('effective_to', '>=', date)])).execute(),
    trx.selectFrom('shift_overrides').select(['staff_id', 'kind', 'start_time', 'end_time']).where('on_date', '=', date).execute(),
    trx.selectFrom('booking_items as i').innerJoin('bookings as b', 'b.id', 'i.booking_id')
      .select(['i.staff_id', 'i.starts_at', 'i.ends_at'])
      .where('i.starts_at', '<', to).where('i.ends_at', '>', from).where('i.superseded_at', 'is', null)
      .where('b.status', 'in', ['held', 'pending_approval', 'pending_payment', 'confirmed', 'checked_in', 'in_service', 'completed']).execute(),
  ]);
  const ctx = new Map<string, { on_leave: string | null; working: Array<{ start: string; end: string }>; bookings: Array<{ start: string; end: string }> }>();
  const get = (id: string) => { let v = ctx.get(id); if (!v) { v = { on_leave: null, working: [], bookings: [] }; ctx.set(id, v); } return v; };
  for (const l of leave.rows) get(l.staff_id).on_leave = l.leave_type;
  for (const h of hours) get(h.staff_id).working.push({ start: hm(h.start_time), end: hm(h.end_time) });
  for (const o of overrides) {
    const c = get(o.staff_id);
    if (o.kind === 'off') c.working = [];
    else if (o.kind === 'replace' && o.start_time && o.end_time) c.working = [{ start: hm(o.start_time), end: hm(o.end_time) }];
    else if (o.start_time && o.end_time) c.working.push({ start: hm(o.start_time), end: hm(o.end_time) });
  }
  for (const b of bookings) if (b.staff_id) get(b.staff_id).bookings.push({ start: clip(b.starts_at), end: clip(b.ends_at) });
  return { weekday, ctx };
}

export async function getRosterDay(access: TenantAccess, input: { date: string; branch_id?: string }) {
  return withTenant(access.tenantId, async (trx) => {
    const branch = await resolveBranch(trx, input.branch_id);
    const tz = branch.timezone ?? access.timezone;
    const { weekday, ctx } = await dayContext(trx, tz, branch.id, input.date);
    const open = await trx.selectFrom('branch_hours').select(['opens', 'closes']).where('branch_id', '=', branch.id).where('weekday', '=', weekday).orderBy('opens').execute();
    const existing = await trx.selectFrom('day_rosters').select('id').where('branch_id', '=', branch.id).where('on_date', '=', input.date).executeTakeFirst();
    const [staff, tasks] = await Promise.all([
      trx.selectFrom('staff_profiles').select(['id', 'display_name', 'display_name_en', 'title_ar', 'title_en', 'staff_kind', 'department', 'photo_asset_id'])
        .where('archived_at', 'is', null).where('is_active', '=', true).orderBy('staff_kind').orderBy('sort').orderBy('created_at').execute(),
      trx.selectFrom('roster_tasks').select(['id', 'name_ar', 'name_en', 'tone', 'archived_at']).orderBy('sort').orderBy('created_at').execute(),
    ]);
    const grid = existing ? await loadRoster(trx, existing.id) : null;
    const used = new Set(grid?.cells.map((c) => c.task_id).filter(Boolean));
    return {
      branch: { id: branch.id, name: branch.name, timezone: tz },
      date: input.date,
      default_hours: open.length ? { opens_at: hm(open[0]!.opens), closes_at: hm(open[open.length - 1]!.closes) } : null,
      ...(grid ?? { roster: null, shifts: [], columns: [], people: [], cells: [] }),
      tasks: tasks.filter((t) => !t.archived_at || used.has(t.id)),
      staff: staff.map((s) => ({ ...s, ...(ctx.get(s.id) ?? { on_leave: null, working: [], bookings: [] }) })),
    };
  });
}

/** Creates the day's empty grid, or changes its hours / split. Placements that no longer fit are removed. */
export async function setupRoster(access: TenantAccess, actor: AuditActor, input: z.infer<typeof rosterSetupInput>) {
  return withTenant(access.tenantId, async (trx) => {
    const branch = await resolveBranch(trx, input.branch_id);
    await ensureDefaultTasks(trx, access.tenantId);
    const cur = await trx.selectFrom('day_rosters').selectAll().where('branch_id', '=', branch.id).where('on_date', '=', input.date).forUpdate().executeTakeFirst();
    if (cur && input.version !== undefined && input.version !== cur.version) throw Errors.conflict('concurrent_update', 'Someone else changed this day. Reload it.');
    const fields = { mode: input.mode, opens_at: input.opens_at, closes_at: input.closes_at, slot_min: input.mode === 'hours' ? input.slot_min! : null, notes: input.notes ?? null, updated_by: actor.userId };
    let rosterId: string;
    if (!cur) {
      rosterId = (await trx.insertInto('day_rosters').values({ tenant_id: access.tenantId, branch_id: branch.id, on_date: input.date, ...fields, created_by: actor.userId })
        .returning('id').executeTakeFirstOrThrow()).id;
    } else {
      rosterId = cur.id;
      await trx.updateTable('day_rosters').set({ ...fields, version: cur.version + 1, updated_at: new Date() }).where('id', '=', cur.id).execute();
      if (cur.mode !== input.mode) {
        // A different split: the people stay, their placements are cleared (the grid is rebuilt).
        await trx.deleteFrom('roster_cells').where('roster_id', '=', cur.id).execute();
        await trx.deleteFrom('roster_shifts').where('roster_id', '=', cur.id).execute();
      }
    }
    if (input.mode === 'shifts') {
      const keep = (input.shifts ?? []).filter((s) => s.id).map((s) => s.id!);
      let q = trx.deleteFrom('roster_shifts').where('roster_id', '=', rosterId);
      if (keep.length) q = q.where('id', 'not in', keep);
      await q.execute();
      for (const [i, s] of (input.shifts ?? []).entries()) {
        if (s.id) {
          const u = await trx.updateTable('roster_shifts').set({ label: s.label, start_time: s.start_time, end_time: s.end_time, sort: i })
            .where('id', '=', s.id).where('roster_id', '=', rosterId).executeTakeFirst();
          if (!Number(u.numUpdatedRows)) throw Errors.invalid('invalid_shift', 'Unknown shift');
          await trx.updateTable('roster_cells').set({ start_time: s.start_time, end_time: s.end_time }).where('shift_id', '=', s.id).execute();
        } else {
          await trx.insertInto('roster_shifts').values({ tenant_id: access.tenantId, roster_id: rosterId, label: s.label, start_time: s.start_time, end_time: s.end_time, sort: i }).execute();
        }
      }
    } else {
      // Hour mode: keep cells that still match a column exactly.
      const cols = hourColumns(input.opens_at, input.closes_at, input.slot_min!);
      const cells = await trx.selectFrom('roster_cells').select(['id', 'start_time', 'end_time']).where('roster_id', '=', rosterId).execute();
      const stale = cells.filter((c) => !cols.some((k) => k.start === hm(c.start_time) && k.end === hm(c.end_time))).map((c) => c.id);
      if (stale.length) await trx.deleteFrom('roster_cells').where('id', 'in', stale).execute();
    }
    await audit(trx, actor, cur ? 'roster.updated' : 'roster.created', { tenantId: access.tenantId, targetType: 'roster', targetId: rosterId, data: { date: input.date, mode: input.mode } });
    return loadRoster(trx, rosterId);
  });
}

/** Saves the whole grid after a drag & drop. The version prevents overwriting someone else's change. */
export async function saveRosterGrid(access: TenantAccess, actor: AuditActor, rosterId: string, input: z.infer<typeof rosterGridInput>) {
  return withTenant(access.tenantId, async (trx) => {
    const r = await trx.selectFrom('day_rosters').selectAll().where('id', '=', rosterId).forUpdate().executeTakeFirst();
    if (!r) throw Errors.notFound('roster');
    if (r.version !== input.version) throw Errors.conflict('concurrent_update', 'Someone else changed this day. Reload it.');
    const people = [...new Set(input.people)];
    if (people.length !== input.people.length) throw Errors.invalid('duplicate_person', 'A person appears twice in the grid');
    const shifts = await trx.selectFrom('roster_shifts').select(['id', 'label', 'start_time', 'end_time']).where('roster_id', '=', r.id).execute();
    const columns = columnsOf(r, shifts);

    if (people.length) {
      const staff = await trx.selectFrom('staff_profiles').select(['id', 'display_name']).where('id', 'in', people)
        .where('archived_at', 'is', null).where('is_active', '=', true).execute();
      if (staff.length !== people.length) throw Errors.invalid('staff_unavailable', 'Someone in the grid is not an active staff member');
      const tz = (await resolveBranch(trx, r.branch_id)).timezone ?? access.timezone;
      const { ctx } = await dayContext(trx, tz, r.branch_id, r.on_date);
      const onLeave = people.filter((id) => ctx.get(id)?.on_leave);
      if (onLeave.length) throw new AppError(422, 'staff_on_leave', 'Someone in the grid is on approved leave that day', { staff_ids: onLeave });
    }

    const seen = new Set<string>();
    const rows = input.cells.map((c) => {
      if (!people.includes(c.staff_id)) throw Errors.invalid('cell_without_person', 'A task is placed for someone not in the grid');
      const col = columns.find((k) => k.key === c.column);
      if (!col) throw Errors.invalid('invalid_column', 'That column is not part of this day');
      const k = `${c.staff_id}|${col.key}`;
      if (seen.has(k)) throw Errors.invalid('duplicate_cell', 'Two placements in the same cell');
      seen.add(k);
      return { tenant_id: access.tenantId, roster_id: r.id, staff_id: c.staff_id, shift_id: col.shift_id, start_time: col.start, end_time: col.end, task_id: c.task_id, note: c.note ?? null };
    });
    const taskIds = [...new Set(rows.map((x) => x.task_id).filter((x): x is string => !!x))];
    if (taskIds.length) {
      const prev = new Set((await trx.selectFrom('roster_cells').select('task_id').where('roster_id', '=', r.id).execute()).map((x) => x.task_id));
      const tasks = await trx.selectFrom('roster_tasks').select(['id', 'archived_at']).where('id', 'in', taskIds).execute();
      // An archived task may stay where it already was, but cannot be placed anew.
      if (tasks.length !== taskIds.length || tasks.some((t) => t.archived_at && !prev.has(t.id))) throw Errors.invalid('invalid_task', 'Unknown or archived task');
    }

    await trx.deleteFrom('roster_cells').where('roster_id', '=', r.id).execute();
    let del = trx.deleteFrom('roster_people').where('roster_id', '=', r.id);
    if (people.length) del = del.where('staff_id', 'not in', people);
    await del.execute();
    for (const [i, id] of people.entries()) {
      await trx.insertInto('roster_people').values({ tenant_id: access.tenantId, roster_id: r.id, staff_id: id, sort: i })
        .onConflict((oc) => oc.columns(['tenant_id', 'roster_id', 'staff_id']).doUpdateSet({ sort: i })).execute();
    }
    if (rows.length) await trx.insertInto('roster_cells').values(rows).execute();
    await trx.updateTable('day_rosters').set({ version: r.version + 1, updated_at: new Date(), updated_by: actor.userId }).where('id', '=', r.id).execute();
    await audit(trx, actor, 'roster.grid_saved', { tenantId: access.tenantId, targetType: 'roster', targetId: r.id, data: { people: people.length, cells: rows.length } });
    return loadRoster(trx, r.id);
  });
}

/** Publishes the day: everyone placed in it is notified (in-app) with their own tasks. */
export async function publishRoster(access: TenantAccess, actor: AuditActor, rosterId: string, version: number) {
  return withTenant(access.tenantId, async (trx) => {
    const r = await trx.selectFrom('day_rosters').selectAll().where('id', '=', rosterId).forUpdate().executeTakeFirst();
    if (!r) throw Errors.notFound('roster');
    if (r.version !== version) throw Errors.conflict('concurrent_update', 'Someone else changed this day. Reload it.');
    const people = await trx.selectFrom('roster_people').select('staff_id').where('roster_id', '=', r.id).execute();
    if (!people.length) throw Errors.invalid('roster_empty', 'Place at least one person before publishing');
    const now = new Date();
    await trx.updateTable('day_rosters').set({ status: 'published', published_at: now, updated_at: now, version: r.version + 1, updated_by: actor.userId }).where('id', '=', r.id).execute();
    for (const p of people) {
      await notifyStaff(trx, access.tenantId, p.staff_id, {
        kind: 'roster.published',
        title_ar: `جدول العمل ليوم ${r.on_date} جاهز`, title_en: `Your work plan for ${r.on_date} is ready`,
        target_path: `/app/${access.slug}/me?roster=${r.on_date}`,
        data: { roster_id: r.id, date: r.on_date }, dedupe_key: `roster:${r.id}:${p.staff_id}:${now.getTime()}`,
      });
    }
    await audit(trx, actor, 'roster.published', { tenantId: access.tenantId, targetType: 'roster', targetId: r.id, data: { date: r.on_date, people: people.length } });
    return loadRoster(trx, r.id);
  });
}

/** The caller's own placements on a date (published days only), for the staff portal. */
export async function myRoster(access: TenantAccess, date: string) {
  if (!access.staffProfileId) throw Errors.notFound('staff');
  return withTenant(access.tenantId, async (trx) => {
    const rows = await trx.selectFrom('roster_cells as c').innerJoin('day_rosters as r', 'r.id', 'c.roster_id')
      .leftJoin('roster_tasks as t', 't.id', 'c.task_id').leftJoin('roster_shifts as s', 's.id', 'c.shift_id')
      .innerJoin('branches as b', 'b.id', 'r.branch_id')
      .select(['c.start_time', 'c.end_time', 'c.note', 't.name_ar', 't.name_en', 't.tone', 's.label as shift_label', 'b.name as branch_name'])
      .where('c.staff_id', '=', access.staffProfileId).where('r.on_date', '=', date).where('r.status', '=', 'published')
      .orderBy('c.start_time').execute();
    return { date, items: rows.map((x) => ({ ...x, start_time: hm(x.start_time), end_time: hm(x.end_time) })) };
  });
}

export async function listRosterTasks(access: TenantAccess) {
  return withTenant(access.tenantId, async (trx) => {
    await ensureDefaultTasks(trx, access.tenantId);
    return trx.selectFrom('roster_tasks').select(['id', 'name_ar', 'name_en', 'tone', 'archived_at']).orderBy('sort').orderBy('created_at').execute();
  });
}

export async function createRosterTask(access: TenantAccess, actor: AuditActor, input: z.infer<typeof rosterTaskInput>) {
  return withTenant(access.tenantId, async (trx) => {
    const n = await trx.selectFrom('roster_tasks').select(sql<number>`count(*)::int`.as('n')).where('archived_at', 'is', null).executeTakeFirstOrThrow();
    if (n.n >= 40) throw Errors.invalid('too_many_tasks', 'Archive a task before adding another');
    const max = await trx.selectFrom('roster_tasks').select(sql<number>`coalesce(max(sort), -1)::int`.as('m')).executeTakeFirstOrThrow();
    const t = await trx.insertInto('roster_tasks').values({ tenant_id: access.tenantId, name_ar: input.name_ar ?? null, name_en: input.name_en ?? null, tone: input.tone, sort: max.m + 1 })
      .returning(['id', 'name_ar', 'name_en', 'tone', 'archived_at']).executeTakeFirstOrThrow();
    await audit(trx, actor, 'roster.task_created', { tenantId: access.tenantId, targetType: 'roster_task', targetId: t.id });
    return t;
  });
}

export async function updateRosterTask(access: TenantAccess, actor: AuditActor, id: string, patch: z.infer<typeof rosterTaskPatch>) {
  return withTenant(access.tenantId, async (trx) => {
    const cur = await trx.selectFrom('roster_tasks').selectAll().where('id', '=', id).executeTakeFirst();
    if (!cur) throw Errors.notFound('roster_task');
    const { archived, ...fields } = patch;
    const next = { ...fields, ...(archived === undefined ? {} : { archived_at: archived ? new Date() : null }), updated_at: new Date() };
    if ((next.name_ar === undefined ? cur.name_ar : next.name_ar) === null && (next.name_en === undefined ? cur.name_en : next.name_en) === null) throw Errors.invalid('name_required');
    const t = await trx.updateTable('roster_tasks').set(next).where('id', '=', id).returning(['id', 'name_ar', 'name_en', 'tone', 'archived_at']).executeTakeFirstOrThrow();
    await audit(trx, actor, 'roster.task_updated', { tenantId: access.tenantId, targetType: 'roster_task', targetId: id, data: { fields: Object.keys(patch) } });
    return t;
  });
}
