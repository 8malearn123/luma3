import { describe, expect, it } from 'vitest';
import { futureDate, makeSalon } from '../helpers/salon';
import { createBusinessFor, signup } from '../helpers/factory';
import { addMember, movements, stock } from '../helpers/commerce';
import { withSystem, withTenant } from '@/server/db/client';
import * as resourceTypes from '@/app/api/v1/t/[tenantSlug]/resource-types/route';
import * as resourceTypeOne from '@/app/api/v1/t/[tenantSlug]/resource-types/[id]/route';
import * as resources from '@/app/api/v1/t/[tenantSlug]/resources/route';
import * as items from '@/app/api/v1/t/[tenantSlug]/inventory/items/route';
import * as seatUsage from '@/app/api/v1/t/[tenantSlug]/seat-usage/route';
import * as seatCancel from '@/app/api/v1/t/[tenantSlug]/seat-usage/[id]/cancel/route';
import * as schedule from '@/app/api/v1/t/[tenantSlug]/staff/[id]/schedule/route';
import * as accounts from '@/app/api/v1/t/[tenantSlug]/payment-accounts/route';
import * as reauth from '@/app/api/v1/auth/reauth/route';
import * as listings from '@/app/api/v1/t/[tenantSlug]/hosting/listings/route';
import * as listingStatus from '@/app/api/v1/t/[tenantSlug]/hosting/listings/[id]/status/route';
import * as wsBookings from '@/app/api/v1/t/[tenantSlug]/workspace/bookings/route';

type Usage = { id: string; seat_id: string; kind: 'device' | 'product'; status: string; device_name: string | null; item_name: string | null; quantity: number | null; total_cost_minor: number | null; start: string; end: string; staff_id: string | null };
type Day = {
  seats: Array<{ id: string; name: string; totals: { products_cost_minor: number | null; products: number; devices: number } }>;
  device_types: Array<{ id: string; name_en: string | null; units: Array<{ id: string; name: string }> }>;
  items: Array<{ id: string; name: string; avg_cost_minor: number | null; on_hand: number }>;
  usages: Usage[]; can_see_costs: boolean;
};

const WEEK = Array.from({ length: 7 }, (_, d) => ({ weekday: d, start_time: '08:00', end_time: '22:00' }));

async function setup() {
  const s = await makeSalon();
  const p = { tenantSlug: s.slug };
  const type = async (body: Record<string, unknown>) => {
    const r = await s.owner.call(resourceTypes.POST, { params: p, body });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.data as { id: string; role: string };
  };
  const chairT = await type({ name_en: 'Chair' });
  const dryerT = await type({ name_ar: 'سشوار', name_en: 'Hair dryer' });
  const otherT = await type({ name_en: 'Mirror wall' });
  expect([chairT.role, dryerT.role, otherT.role]).toEqual(['seat', 'device', 'other']);
  const mk = async (typeId: string, name: string) => (await s.owner.call(resources.POST, { params: p, body: { branch_id: s.branchId, resource_type_id: typeId, name } })).body.data.id as string;
  const chair1 = await mk(chairT.id, 'Chair 1'), chair2 = await mk(chairT.id, 'Chair 2');
  const dryer1 = await mk(dryerT.id, 'Dryer 1'), dryer2 = await mk(dryerT.id, 'Dryer 2');
  const mirror = await mk(otherT.id, 'Mirror');
  const dye = await s.owner.call(items.POST, { params: p, body: { name: 'Hair dye', unit: 'ml', initial_quantity: 500, cost_per_unit_minor: 30 } });
  expect(dye.status, JSON.stringify(dye.body)).toBe(201);
  return { ...s, p, chairT, dryerT, otherT, chair1, chair2, dryer1, dryer2, mirror, dye: dye.body.data.id as string };
}

const add = (h: Awaited<ReturnType<typeof setup>>, body: Record<string, unknown>, idempotencyKey: string | true = true) =>
  h.owner.call(seatUsage.POST, { params: h.p, body, idempotencyKey });

describe('seat consumables (task M5)', () => {
  it('lists seats, devices and products, then assigns devices and issues stock to a seat for a time window', async () => {
    const h = await setup();
    const date = futureDate(6);
    const d0 = (await h.owner.call(seatUsage.GET, { params: h.p, query: { date } })).body.data as Day;
    expect(d0.seats.map((x) => x.name)).toEqual(['Chair 1', 'Chair 2']);
    expect(d0.device_types.map((x) => [x.name_en, x.units.length])).toEqual([['Hair dryer', 2]]);
    expect(d0.items.find((i) => i.id === h.dye)).toMatchObject({ avg_cost_minor: 30, on_hand: 500 });
    expect(d0.can_see_costs).toBe(true);

    // Two dryers + 40 ml of dye on chair 1, 10:00–11:00, used by Sara.
    const r1 = await add(h, { seat_id: h.chair1, date, start: '10:00', end: '11:00', staff_id: h.staff.sara,
      devices: [{ resource_type_id: h.dryerT.id, count: 2 }], products: [{ inventory_item_id: h.dye, quantity: 40 }] }, 'seat-usage-key-0001');
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    const created = r1.body.data.created as Usage[];
    expect(created).toHaveLength(3);
    expect(created.filter((u) => u.kind === 'device').map((u) => u.device_name).sort()).toEqual(['Dryer 1', 'Dryer 2']);
    expect(created.find((u) => u.kind === 'product')).toMatchObject({ item_name: 'Hair dye', quantity: 40, total_cost_minor: 1200, start: '10:00', end: '11:00', staff_id: h.staff.sara });
    expect(await stock(h.tenantId, h.dye)).toEqual({ on_hand: 460, reserved: 0 });
    expect((await movements(h.tenantId, h.dye)).filter((m) => m.kind === 'consumption')).toHaveLength(1);
    const mc = await withTenant(h.tenantId, (trx) => trx.selectFrom('material_consumptions').select(['resource_id', 'status', 'total_cost_minor']).where('inventory_item_id', '=', h.dye).executeTakeFirstOrThrow());
    expect(mc).toMatchObject({ resource_id: h.chair1, status: 'posted' });

    // The same operation replayed: no second issue.
    const again = await add(h, { seat_id: h.chair1, date, start: '10:00', end: '11:00', staff_id: h.staff.sara,
      devices: [{ resource_type_id: h.dryerT.id, count: 2 }], products: [{ inventory_item_id: h.dye, quantity: 40 }] }, 'seat-usage-key-0001');
    expect(again.status).toBe(201);
    expect(await stock(h.tenantId, h.dye)).toEqual({ on_hand: 460, reserved: 0 });

    // Both dryers are busy 10–11: a second seat cannot take one at 10:30, but can at 11:00 (adjacent).
    const busy = await add(h, { seat_id: h.chair2, date, start: '10:30', end: '11:30', devices: [{ resource_type_id: h.dryerT.id, count: 1 }] });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe('device_unavailable');
    const next = await add(h, { seat_id: h.chair2, date, start: '11:00', end: '12:00', devices: [{ resource_type_id: h.dryerT.id, count: 1 }] });
    expect(next.status, JSON.stringify(next.body)).toBe(201);

    // All or nothing: devices fine but too much dye → nothing recorded, no stock moved.
    const short = await add(h, { seat_id: h.chair2, date, start: '15:00', end: '16:00', devices: [{ resource_type_id: h.dryerT.id, count: 1 }], products: [{ inventory_item_id: h.dye, quantity: 1000 }] });
    expect(short.status).toBe(409);
    expect(short.body.error.code).toBe('insufficient_stock');
    expect(await stock(h.tenantId, h.dye)).toEqual({ on_hand: 460, reserved: 0 });

    // Unit conversion: 0.01 l = 10 ml.
    const litres = await add(h, { seat_id: h.chair2, date, start: '15:00', end: '16:00', products: [{ inventory_item_id: h.dye, quantity: 0.01, unit: 'l' }] });
    expect(litres.status, JSON.stringify(litres.body)).toBe(201);
    expect(await stock(h.tenantId, h.dye)).toEqual({ on_hand: 450, reserved: 0 });

    // Invalid inputs.
    expect((await add(h, { seat_id: h.dryer1, date, start: '10:00', end: '11:00', products: [{ inventory_item_id: h.dye, quantity: 1 }] })).body.error.code).toBe('not_a_seat');
    expect((await add(h, { seat_id: h.chair2, date, start: '17:00', end: '18:00', devices: [{ resource_type_id: h.chairT.id, count: 1 }] })).body.error.code).toBe('not_a_device');
    expect((await add(h, { seat_id: h.chair2, date, start: '12:00', end: '11:00', products: [{ inventory_item_id: h.dye, quantity: 1 }] })).status).toBe(422);
    expect((await add(h, { seat_id: h.chair2, date, start: '12:00', end: '13:00' })).status).toBe(422);

    // The day view: per-seat totals.
    const d1 = (await h.owner.call(seatUsage.GET, { params: h.p, query: { date } })).body.data as Day;
    expect(d1.seats.find((x) => x.id === h.chair1)!.totals).toEqual({ products_cost_minor: 1200, products: 1, devices: 2 });
    expect(d1.seats.find((x) => x.id === h.chair2)!.totals).toEqual({ products_cost_minor: 300, products: 1, devices: 1 });
    expect(d1.usages.filter((u) => u.status === 'active')).toHaveLength(5);

    // Cancelling: the product goes back to stock at the same cost; a device is freed.
    const product = created.find((u) => u.kind === 'product')!;
    const c1 = await h.owner.call(seatCancel.POST, { params: { ...h.p, id: product.id }, body: { reason: 'Recorded by mistake' } });
    expect(c1.status, JSON.stringify(c1.body)).toBe(200);
    expect(await stock(h.tenantId, h.dye)).toEqual({ on_hand: 490, reserved: 0 });
    expect((await movements(h.tenantId, h.dye)).filter((m) => m.kind === 'return_from_use')).toHaveLength(1);
    const twice = await h.owner.call(seatCancel.POST, { params: { ...h.p, id: product.id }, body: { reason: 'Again please' } });
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe('already_cancelled');

    const dev = created.find((u) => u.kind === 'device' && u.device_name === 'Dryer 2')!;
    expect((await h.owner.call(seatCancel.POST, { params: { ...h.p, id: dev.id }, body: { reason: 'Not needed' } })).status).toBe(200);
    const freed = await add(h, { seat_id: h.chair2, date, start: '10:30', end: '11:00', devices: [{ resource_type_id: h.dryerT.id, count: 1 }] });
    expect(freed.status, JSON.stringify(freed.body)).toBe(201);
    expect((freed.body.data.created as Usage[])[0]!.device_name).toBe('Dryer 2');

    // The DB backstop: one unit can never be in two places at once.
    await expect(withTenant(h.tenantId, (trx) => trx.insertInto('seat_usages').values({
      tenant_id: h.tenantId, branch_id: h.branchId, seat_id: h.chair1, kind: 'device', on_date: date, device_resource_id: h.dryer2,
      during: `[${date}T07:40:00Z,${date}T07:50:00Z)`,
    }).execute())).rejects.toThrow();

    // The owner can re-classify a type: «Mirror wall» becomes a seat.
    const role = await h.owner.call(resourceTypeOne.PATCH, { method: 'PATCH', params: { ...h.p, id: h.otherT.id }, body: { role: 'seat' } });
    expect(role.status).toBe(200);
    const d2 = (await h.owner.call(seatUsage.GET, { params: h.p, query: { date } })).body.data as Day;
    expect(d2.seats.map((x) => x.name)).toContain('Mirror');
  });

  it('a device assigned to a seat cannot be rented with a space at that time, and the reverse', async () => {
    const h = await setup();
    const date = futureDate(8);
    const l = await h.owner.call(listings.POST, { params: h.p, body: {
      branch_id: h.branchId, resource_id: h.chair2, code: 'C-2', price_model: 'fixed_hour', price_minor: 5000, booking_mode: 'instant', windows: WEEK,
      addons: [{ kind: 'equipment', resource_id: h.dryer1, name_en: 'Dryer 1', rental_price_minor: 1000, rental_unit: 'booking' }],
    } });
    expect(l.status, JSON.stringify(l.body)).toBe(201);
    const pub = await h.owner.call(listingStatus.POST, { params: { ...h.p, id: l.body.data.id }, body: { status: 'published', version: l.body.data.version } });
    expect(pub.status).toBe(200);
    const addonId = pub.body.data.addons[0].id as string;

    // An expert (independent professional) who rents spaces.
    const owner = await signup('Expert');
    const biz = await createBusinessFor(owner, { business_type: 'expert', plan_code: 'sanaa' });
    const xp = { tenantSlug: biz.slug };
    await owner.call(schedule.PUT, { params: { ...xp, id: biz.staffProfileId! }, body: { branch_id: biz.branchId, ranges: Array.from({ length: 7 }, (_, d) => ({ weekday: d, start_time: '08:00', end_time: '23:00' })), breaks: [] } });
    await owner.call(reauth.POST, { body: { password: 'correct horse battery' } });
    await owner.call(accounts.POST, { params: xp, body: { provider: 'sandbox' } });
    await withSystem('test: activate expert', (trx) => trx.updateTable('tenants').set({ status: 'active' }).where('id', '=', biz.tenantId).execute());
    const rent = (hhmm: string) => owner.call(wsBookings.POST, { params: xp, body: {
      listing_id: l.body.data.id, start: new Date(`${date}T${hhmm}:00+03:00`).toISOString(), duration_min: 60, addons: [{ addon_id: addonId, quantity: 1 }],
    }, idempotencyKey: true });

    // Dryer 1 (the only free first unit) goes to chair 1 at 10:00–11:00; renting it then fails.
    const seat = await add(h, { seat_id: h.chair1, date, start: '10:00', end: '11:00', devices: [{ resource_type_id: h.dryerT.id, count: 1 }] });
    expect((seat.body.data.created as Usage[])[0]!.device_name).toBe('Dryer 1');
    const clash = await rent('10:00');
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('slot_unavailable');

    // Rented at 14:00 → the seat page picks the other unit, and with one needed of two, refuses two.
    const ok = await rent('14:00');
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const one = await add(h, { seat_id: h.chair1, date, start: '14:00', end: '15:00', devices: [{ resource_type_id: h.dryerT.id, count: 1 }] });
    expect((one.body.data.created as Usage[])[0]!.device_name).toBe('Dryer 2');
    const two = await add(h, { seat_id: h.chair2, date, start: '14:30', end: '15:00', devices: [{ resource_type_id: h.dryerT.id, count: 1 }] });
    expect(two.status).toBe(409);
    expect(two.body.error.code).toBe('device_unavailable');
  });

  it('follows roles: a receptionist sees the day without costs and cannot issue; a warehouse keeper can', async () => {
    const h = await setup();
    const date = futureDate(6);
    const rec = await addMember(h.owner, h.slug, 'receptionist');
    const view = await rec.call(seatUsage.GET, { params: h.p, query: { date } });
    if (view.status === 200) {
      const d = view.body.data as Day;
      expect(d.can_see_costs).toBe(false);
      expect(d.items.every((i) => i.avg_cost_minor === null)).toBe(true);
    } else {
      expect(view.status).toBe(403);
    }
    const post = await rec.call(seatUsage.POST, { params: h.p, body: { seat_id: h.chair1, date, start: '10:00', end: '11:00', products: [{ inventory_item_id: h.dye, quantity: 1 }] }, idempotencyKey: true });
    expect(post.status).toBe(403);
    const wh = await addMember(h.owner, h.slug, 'warehouse');
    const issue = await wh.call(seatUsage.POST, { params: h.p, body: { seat_id: h.chair1, date, start: '10:00', end: '11:00', products: [{ inventory_item_id: h.dye, quantity: 5 }] }, idempotencyKey: true });
    expect(issue.status, JSON.stringify(issue.body)).toBe(201);
    // Without an Idempotency-Key the write is refused.
    const nokey = await h.owner.call(seatUsage.POST, { params: h.p, body: { seat_id: h.chair1, date, start: '12:00', end: '13:00', products: [{ inventory_item_id: h.dye, quantity: 1 }] } });
    expect(nokey.status).toBe(422);
  });
});
