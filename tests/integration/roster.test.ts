import { describe, expect, it } from 'vitest';
import { withTenant } from '@/server/db/client';
import { makeSalon, futureDate } from '../helpers/salon';
import { book, member } from '../helpers/hr';
import * as staff from '@/app/api/v1/t/[tenantSlug]/staff/route';
import * as rosters from '@/app/api/v1/t/[tenantSlug]/rosters/route';
import * as grid from '@/app/api/v1/t/[tenantSlug]/rosters/[id]/grid/route';
import * as publish from '@/app/api/v1/t/[tenantSlug]/rosters/[id]/publish/route';
import * as mine from '@/app/api/v1/t/[tenantSlug]/rosters/mine/route';
import * as tasks from '@/app/api/v1/t/[tenantSlug]/roster-tasks/route';
import * as taskOne from '@/app/api/v1/t/[tenantSlug]/roster-tasks/[id]/route';

type Day = {
  roster: { id: string; version: number; mode: string; status: string; changed_since_publish: boolean } | null;
  columns: Array<{ key: string; start: string; end: string }>; people: string[];
  cells: Array<{ staff_id: string; column: string; task_id: string | null }>;
  tasks: Array<{ id: string; name_en: string | null }>;
  staff: Array<{ id: string; staff_kind: string; on_leave: string | null; working: Array<{ start: string; end: string }>; bookings: Array<{ start: string; end: string }> }>;
  default_hours: { opens_at: string; closes_at: string } | null;
};

/** Task M4: the interactive daily work grid. */
describe('daily work grid (task M4)', () => {
  it('starts empty, splits by hours, takes people and tasks, and refuses invalid placements', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const date = futureDate(5);
    const reem = (await s.owner.call(staff.POST, { params: p, body: { display_name: 'Reem', staff_kind: 'employee', department: 'reception' } })).body.data.id as string;

    const empty = await s.owner.call(rosters.GET, { params: p, query: { date } });
    expect(empty.status).toBe(200);
    const d0 = empty.body.data as Day;
    expect(d0.roster).toBeNull();
    expect(d0.people).toEqual([]);
    // Specialists AND employees can be placed; context shows Sara's working hours.
    expect(d0.staff.map((x) => x.id)).toEqual(expect.arrayContaining([s.staff.sara, s.staff.huda, reem]));
    expect(d0.staff.find((x) => x.id === s.staff.sara)!.working).toEqual([{ start: '10:00', end: '18:00' }]);

    const bad = await s.owner.call(rosters.PUT, { method: 'PUT', params: p, body: { date, branch_id: s.branchId, mode: 'hours', opens_at: '18:00', closes_at: '10:00', slot_min: 60 } });
    expect(bad.status).toBe(422);
    const setup = await s.owner.call(rosters.PUT, { method: 'PUT', params: p, body: { date, branch_id: s.branchId, mode: 'hours', opens_at: '10:00', closes_at: '18:00', slot_min: 120 } });
    expect(setup.status).toBe(200);
    const g = setup.body.data as Day & { roster: NonNullable<Day['roster']> };
    expect(g.columns.map((c) => c.key)).toEqual(['10:00', '12:00', '14:00', '16:00']);
    expect(g.people).toEqual([]);
    expect(g.cells).toEqual([]);

    const t = (await s.owner.call(tasks.GET, { params: p })).body.data as Array<{ id: string; name_en: string }>;
    const serving = t.find((x) => x.name_en === 'Serving clients')!.id;
    const reception = t.find((x) => x.name_en === 'Reception')!.id;

    const save = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: g.roster.id }, body: {
      version: g.roster.version, people: [s.staff.sara, reem],
      cells: [{ staff_id: s.staff.sara, column: '10:00', task_id: serving }, { staff_id: reem, column: '10:00', task_id: reception }, { staff_id: reem, column: '12:00', task_id: null }],
    } });
    expect(save.status).toBe(200);
    const g2 = save.body.data as Day & { roster: NonNullable<Day['roster']> };
    expect(g2.roster.version).toBe(g.roster.version + 1);
    expect(g2.people).toEqual([s.staff.sara, reem]);
    expect(g2.cells).toEqual(expect.arrayContaining([
      expect.objectContaining({ staff_id: s.staff.sara, column: '10:00', task_id: serving }),
      expect.objectContaining({ staff_id: reem, column: '12:00', task_id: null }),
    ]));

    // Stale version (someone else saved meanwhile) → 409, nothing lost.
    const stale = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: g.roster.id }, body: { version: g.roster.version, people: [], cells: [] } });
    expect(stale.status).toBe(409);
    const v = g2.roster.version;
    const wrongCol = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: g.roster.id }, body: { version: v, people: [reem], cells: [{ staff_id: reem, column: '11:00', task_id: null }] } });
    expect(wrongCol.status).toBe(422);
    expect(wrongCol.body.error.code).toBe('invalid_column');
    const noPerson = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: g.roster.id }, body: { version: v, people: [reem], cells: [{ staff_id: s.staff.huda, column: '10:00', task_id: null }] } });
    expect(noPerson.body.error.code).toBe('cell_without_person');
    const dup = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: g.roster.id }, body: { version: v, people: [reem], cells: [{ staff_id: reem, column: '10:00', task_id: null }, { staff_id: reem, column: '10:00', task_id: serving }] } });
    expect(dup.body.error.code).toBe('duplicate_cell');

    // An archived task cannot be placed anew, but stays where it already was.
    await s.owner.call(taskOne.PATCH, { method: 'PATCH', params: { ...p, id: reception }, body: { archived: true } });
    const keepArchived = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: g.roster.id }, body: { version: v, people: [s.staff.sara, reem], cells: [{ staff_id: reem, column: '10:00', task_id: reception }] } });
    expect(keepArchived.status).toBe(200);
    const v2 = (keepArchived.body.data as Day & { roster: { version: number } }).roster.version;
    const removeIt = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: g.roster.id }, body: { version: v2, people: [reem], cells: [] } });
    expect(removeIt.status).toBe(200);
    const v3 = (removeIt.body.data as Day & { roster: { version: number } }).roster.version;
    const placeArchived = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: g.roster.id }, body: { version: v3, people: [reem], cells: [{ staff_id: reem, column: '10:00', task_id: reception }] } });
    expect(placeArchived.body.error.code).toBe('invalid_task');

    // Another tenant cannot read or write this grid.
    const other = await makeSalon();
    const foreign = await other.owner.call(grid.PUT, { method: 'PUT', params: { tenantSlug: other.slug, id: g.roster.id }, body: { version: v3, people: [], cells: [] } });
    expect(foreign.status).toBe(404);
  });

  it('switching to shifts clears placements; resizing a shift keeps them; leave and bookings show as context', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const date = futureDate(6);
    await book(s, s.services.nails, s.staff.huda, date, '11:00');
    const h = await s.owner.call(rosters.PUT, { method: 'PUT', params: p, body: { date, branch_id: s.branchId, mode: 'hours', opens_at: '10:00', closes_at: '18:00', slot_min: 60 } });
    const r0 = (h.body.data as Day & { roster: NonNullable<Day['roster']> }).roster;
    const g1 = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: r0.id }, body: { version: r0.version, people: [s.staff.sara, s.staff.huda], cells: [{ staff_id: s.staff.sara, column: '10:00', task_id: null }] } });
    const r1 = (g1.body.data as Day & { roster: NonNullable<Day['roster']> }).roster;

    const sh = await s.owner.call(rosters.PUT, { method: 'PUT', params: p, body: {
      date, branch_id: s.branchId, mode: 'shifts', opens_at: '10:00', closes_at: '18:00', version: r1.version,
      shifts: [{ label: 'Morning', start_time: '10:00', end_time: '14:00' }, { label: 'Evening', start_time: '14:00', end_time: '18:00' }],
    } });
    expect(sh.status).toBe(200);
    const d = sh.body.data as Day & { roster: NonNullable<Day['roster']>; shifts: Array<{ id: string; label: string }> };
    expect(d.roster.mode).toBe('shifts');
    expect(d.people).toEqual([s.staff.sara, s.staff.huda]); // people stay
    expect(d.cells).toEqual([]); // placements cleared
    const [morning, evening] = d.shifts;
    const g2 = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: d.roster.id }, body: { version: d.roster.version, people: [s.staff.sara, s.staff.huda], cells: [{ staff_id: s.staff.sara, column: morning!.id, task_id: null }, { staff_id: s.staff.huda, column: evening!.id, task_id: null }] } });
    expect(g2.status).toBe(200);
    const r2 = (g2.body.data as Day & { roster: NonNullable<Day['roster']> }).roster;
    // Resize the morning shift and drop the evening one: Sara's cell follows; Huda's goes with the shift.
    const resized = await s.owner.call(rosters.PUT, { method: 'PUT', params: p, body: {
      date, branch_id: s.branchId, mode: 'shifts', opens_at: '10:00', closes_at: '18:00', version: r2.version,
      shifts: [{ id: morning!.id, label: 'Morning', start_time: '10:00', end_time: '15:00' }],
    } });
    expect(resized.status).toBe(200);
    expect((resized.body.data as Day).cells).toEqual([expect.objectContaining({ staff_id: s.staff.sara, column: morning!.id, start: '10:00', end: '15:00' })]);

    // Context: Huda's booking at 11:00 is visible; approved leave blocks placing Sara.
    const day = (await s.owner.call(rosters.GET, { params: p, query: { date } })).body.data as Day & { roster: NonNullable<Day['roster']> };
    expect(day.staff.find((x) => x.id === s.staff.huda)!.bookings).toEqual([{ start: '11:00', end: '11:30' }]);
    await withTenant(s.tenantId, (trx) => trx.insertInto('leave_requests').values({
      tenant_id: s.tenantId, staff_id: s.staff.sara, status: 'approved', leave_type: 'sick',
      during: `[${date}T00:00:00+03:00,${date}T23:59:00+03:00)`,
    }).execute());
    const day2 = (await s.owner.call(rosters.GET, { params: p, query: { date } })).body.data as Day & { roster: NonNullable<Day['roster']> };
    expect(day2.staff.find((x) => x.id === s.staff.sara)!.on_leave).toBe('sick');
    const blocked = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: day2.roster.id }, body: { version: day2.roster.version, people: [s.staff.sara], cells: [] } });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe('staff_on_leave');
  });

  it('publishing notifies the people placed, who then see their own tasks; only managers edit', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const date = futureDate(7);
    const sp = await member(s, 'specialist', s.staff.sara);
    const rec = await member(s, 'receptionist');
    const h = await s.owner.call(rosters.PUT, { method: 'PUT', params: p, body: { date, branch_id: s.branchId, mode: 'hours', opens_at: '10:00', closes_at: '14:00', slot_min: 60 } });
    const r0 = (h.body.data as Day & { roster: NonNullable<Day['roster']> }).roster;
    const t = (await s.owner.call(tasks.GET, { params: p })).body.data as Array<{ id: string; name_en: string }>;
    const cleaning = t.find((x) => x.name_en === 'Cleaning & sterilising')!.id;

    const emptyPublish = await s.owner.call(publish.POST, { params: { ...p, id: r0.id }, body: { version: r0.version } });
    expect(emptyPublish.body.error.code).toBe('roster_empty');
    const g = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: r0.id }, body: { version: r0.version, people: [s.staff.sara], cells: [{ staff_id: s.staff.sara, column: '12:00', task_id: cleaning }] } });
    const r1 = (g.body.data as Day & { roster: NonNullable<Day['roster']> }).roster;

    // Not published yet: the specialist sees nothing.
    expect(((await sp.call(mine.GET, { params: p, query: { date } })).body.data as { items: unknown[] }).items).toEqual([]);
    const pub = await s.owner.call(publish.POST, { params: { ...p, id: r0.id }, body: { version: r1.version } });
    expect(pub.status).toBe(200);
    expect((pub.body.data as Day & { roster: NonNullable<Day['roster']> }).roster).toMatchObject({ status: 'published', changed_since_publish: false });
    const my = (await sp.call(mine.GET, { params: p, query: { date } })).body.data as { items: Array<{ start_time: string; end_time: string; name_en: string }> };
    expect(my.items).toEqual([expect.objectContaining({ start_time: '12:00', end_time: '13:00', name_en: 'Cleaning & sterilising' })]);
    const notes = await withTenant(s.tenantId, (trx) => trx.selectFrom('notifications').select(['kind', 'target_path']).where('kind', '=', 'roster.published').execute());
    expect(notes).toHaveLength(1);
    expect(notes[0]!.target_path).toBe(`/app/${s.slug}/me?roster=${date}`);

    // Edits after publishing are flagged until published again.
    const r2 = (pub.body.data as Day & { roster: NonNullable<Day['roster']> }).roster;
    const edit = await s.owner.call(grid.PUT, { method: 'PUT', params: { ...p, id: r0.id }, body: { version: r2.version, people: [s.staff.sara], cells: [] } });
    expect((edit.body.data as Day & { roster: NonNullable<Day['roster']> }).roster.changed_since_publish).toBe(true);

    // A specialist or receptionist cannot read or change the management grid.
    expect((await sp.call(rosters.GET, { params: p, query: { date } })).status).toBe(403);
    expect((await rec.call(grid.PUT, { method: 'PUT', params: { ...p, id: r0.id }, body: { version: 99, people: [], cells: [] } })).status).toBe(403);
  });
});
