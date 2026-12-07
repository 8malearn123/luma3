import { describe, expect, it } from 'vitest';
import { makeSalon } from '../helpers/salon';
import { addMember } from '../helpers/commerce';
import * as layout from '@/app/api/v1/t/[tenantSlug]/dashboard/layout/route';

/**
 * Task N4: each member keeps her own dashboard layout. A missing layout means the
 * default for her role; layouts are validated, private to the member, and reset
 * by deleting them.
 */
describe('dashboard layouts (task N4)', () => {
  it('stores a layout per member, validates it, and resets to the default', async () => {
    const s = await makeSalon();
    const p = { tenantSlug: s.slug };
    const reception = await addMember(s.owner, s.slug, 'receptionist');

    const none = await s.owner.call(layout.GET, { params: p });
    expect(none.status).toBe(200);
    expect(none.body.data.layout).toBeNull();

    const mine = { version: 1, widgets: [
      { id: 'finance-structure', type: 'finance.structure', size: 'xl', view: 'bar' },
      { id: 'kpi-bookings-today', type: 'kpi.bookings_today', size: 's' },
    ] };
    const saved = await s.owner.call(layout.PUT, { method: 'PUT', params: p, body: mine });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await s.owner.call(layout.GET, { params: p })).body.data.layout).toEqual(mine);

    // Another member's dashboard is untouched: each keeps her own.
    expect((await reception.call(layout.GET, { params: p })).body.data.layout).toBeNull();
    const hers = { version: 1, widgets: [{ id: 'list-next-appointments', type: 'list.next_appointments', size: 'xl', view: 'list' }] };
    expect((await reception.call(layout.PUT, { method: 'PUT', params: p, body: hers })).status).toBe(200);
    expect((await s.owner.call(layout.GET, { params: p })).body.data.layout).toEqual(mine);
    expect((await reception.call(layout.GET, { params: p })).body.data.layout).toEqual(hers);

    // Unknown widgets, sizes and duplicate ids are refused.
    for (const bad of [
      { version: 1, widgets: [{ id: 'x', type: 'secret.admin', size: 's' }] },
      { version: 1, widgets: [{ id: 'x', type: 'kpi.occupancy', size: 'huge' }] },
      { version: 1, widgets: [{ id: 'a', type: 'kpi.occupancy', size: 's' }, { id: 'a', type: 'kpi.profile', size: 's' }] },
      { version: 2, widgets: [] },
    ]) {
      expect((await s.owner.call(layout.PUT, { method: 'PUT', params: p, body: bad })).status).toBe(422);
    }

    // Restore the default.
    expect((await s.owner.call(layout.DELETE, { method: 'DELETE', params: p })).status).toBe(200);
    expect((await s.owner.call(layout.GET, { params: p })).body.data.layout).toBeNull();
    expect((await reception.call(layout.GET, { params: p })).body.data.layout).toEqual(hers);
  });
});
