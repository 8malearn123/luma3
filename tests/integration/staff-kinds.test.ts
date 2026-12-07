import { describe, expect, it } from 'vitest';
import { sql } from 'kysely';
import { withTenant } from '@/server/db/client';
import { loadLiveCatalog } from '@/server/domains/storefront/service';
import { makeSalon, futureDate } from '../helpers/salon';
import { book } from '../helpers/hr';
import { addMember } from '../helpers/commerce';
import * as staff from '@/app/api/v1/t/[tenantSlug]/staff/route';
import * as staffOne from '@/app/api/v1/t/[tenantSlug]/staff/[id]/route';
import * as services from '@/app/api/v1/t/[tenantSlug]/services/route';

type Row = { id: string; staff_kind: string; department: string | null; is_public: boolean; service_ids: string[]; job_phone: string | null; job_email: string | null };

/** Task M3: «إدارة الأخصائيات» (specialists, assistants) vs «إدارة الموظفين» (non-bookable employees). */
describe('staff kinds: specialists vs employees (task M3)', () => {
  it('an employee needs a department, is never public and is listed with full job details', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const noDept = await s.owner.call(staff.POST, { params: p, body: { display_name: 'Reem', staff_kind: 'employee' } });
    expect(noDept.status).toBe(422);
    expect(noDept.body.error.code).toBe('department_required');

    const e = await s.owner.call(staff.POST, { params: p, body: {
      display_name: 'ريم', staff_kind: 'employee', department: 'reception', is_public: true,
      job_phone: '+966500000101', job_email: 'reem@example.test', hire_date: '2026-02-01', employment_type: 'full_time',
    } });
    expect(e.status).toBe(201);
    const list = await s.owner.call(staff.GET, { params: p });
    const row = (list.body.data as Row[]).find((x) => x.id === e.body.data.id)!;
    expect(row).toMatchObject({ staff_kind: 'employee', department: 'reception', is_public: false, job_phone: '+966500000101', job_email: 'reem@example.test', hire_date: '2026-02-01', employment_type: 'full_time', service_ids: [] });
    // Existing staff stay specialists.
    expect((list.body.data as Row[]).find((x) => x.id === s.staff.sara)!.staff_kind).toBe('specialist');

    // Bad contact data is refused.
    const bad = await s.owner.call(staff.POST, { params: p, body: { display_name: 'X', staff_kind: 'employee', department: 'it', job_email: 'not-an-email' } });
    expect(bad.status).toBe(422);
    // A receptionist may list staff for bookings but not see work contacts / employment terms.
    const rec = await addMember(s.owner, s.slug, 'receptionist');
    const recList = await rec.call(staff.GET, { params: p });
    expect(recList.status).toBe(200);
    expect((recList.body.data as Row[]).find((x) => x.id === e.body.data.id)).toMatchObject({ job_phone: null, job_email: null });
  });

  it('an employee can never perform services, be public, or appear on the storefront', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const e = await s.owner.call(staff.POST, { params: p, body: { display_name: 'Latifa', staff_kind: 'employee', department: 'cleaning' } });
    const id = e.body.data.id as string;

    const viaStaff = await s.owner.call(staffOne.PATCH, { method: 'PATCH', params: { ...p, id }, body: { service_ids: [s.services.haircut] } });
    expect(viaStaff.status).toBe(422);
    expect(viaStaff.body.error.code).toBe('employee_no_services');
    const viaService = await s.owner.call(services.POST, { params: p, body: { name_ar: 'تنظيف', price_minor: 1000, duration_min: 30, staff: [{ staff_id: id }] } });
    expect(viaService.status).toBe(422);
    expect(viaService.body.error.code).toBe('employee_no_services');
    const pub = await s.owner.call(staffOne.PATCH, { method: 'PATCH', params: { ...p, id }, body: { is_public: true } });
    expect(pub.status).toBe(422);
    expect(pub.body.error.code).toBe('employee_not_public');

    // Database backstop: even a direct insert is refused.
    await expect(withTenant(s.tenantId, (trx) => trx.insertInto('service_staff').values({ tenant_id: s.tenantId, service_id: s.services.nails, staff_id: id }).execute()))
      .rejects.toThrow(/Employees cannot perform services/);
    await expect(withTenant(s.tenantId, (trx) => sql`update staff_profiles set is_public = true where id = ${id}`.execute(trx)))
      .rejects.toThrow(/staff_employee_private/);

    const cat = await withTenant(s.tenantId, (trx) => loadLiveCatalog(trx, s.tenantId, { productsEnabled: false }));
    expect(cat.staff.map((x: { id: string }) => x.id)).not.toContain(id);
    expect(cat.staff.map((x: { id: string }) => x.id)).toContain(s.staff.sara);
  });

  it('turning a specialist into an employee drops her services, but not while she has upcoming appointments', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    // Huda has an upcoming booking: refused, nothing changes.
    await book(s, s.services.nails, s.staff.huda, futureDate(4), '11:00');
    const refused = await s.owner.call(staffOne.PATCH, { method: 'PATCH', params: { ...p, id: s.staff.huda }, body: { staff_kind: 'employee', department: 'administration' } });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('staff_has_upcoming_bookings');

    // A new specialist with services but no bookings can be converted; her services are removed.
    const n = await s.owner.call(staff.POST, { params: p, body: { display_name: 'Noor', service_ids: [s.services.haircut] } });
    const nid = n.body.data.id as string;
    const missingDept = await s.owner.call(staffOne.PATCH, { method: 'PATCH', params: { ...p, id: nid }, body: { staff_kind: 'employee' } });
    expect(missingDept.status).toBe(422);
    const ok = await s.owner.call(staffOne.PATCH, { method: 'PATCH', params: { ...p, id: nid }, body: { staff_kind: 'employee', department: 'administration' } });
    expect(ok.status).toBe(200);
    const list = (await s.owner.call(staff.GET, { params: p })).body.data as Row[];
    expect(list.find((x) => x.id === nid)).toMatchObject({ staff_kind: 'employee', department: 'administration', is_public: false, service_ids: [] });
    expect(list.find((x) => x.id === s.staff.huda)).toMatchObject({ staff_kind: 'specialist', department: null });

    // And back to an assistant: department cleared, services can be linked again.
    const back = await s.owner.call(staffOne.PATCH, { method: 'PATCH', params: { ...p, id: nid }, body: { staff_kind: 'assistant', service_ids: [s.services.nails] } });
    expect(back.status).toBe(200);
    const list2 = (await s.owner.call(staff.GET, { params: p })).body.data as Row[];
    expect(list2.find((x) => x.id === nid)).toMatchObject({ staff_kind: 'assistant', department: null, service_ids: [s.services.nails] });
  });
});
