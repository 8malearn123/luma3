import { sql } from 'kysely';
import type { z } from 'zod';
import { DateTime } from 'luxon';
import { withTenant, type Tx } from '../../db/client';
import { AppError, Errors } from '../../http/errors';
import { audit, type AuditActor } from '../../infra/audit';
import { idempotent, requestHash } from '../../infra/idempotency';
import { hasCapability, type TenantAccess } from '../../tenancy/access';
import { defaultLocationId, moveStock } from './stock';
import { convertUnits, type Unit } from '@/shared/units';
import type { seatUsageInput } from '@/shared/schemas/seat-usage';

/**
 * Task M5 — «مستهلكات المقاعد». For each seat and time window: the devices assigned
 * to it and the products issued to it from stock, and who used them.
 *  - devices: N free units of a device type are assigned (each unit at most one place
 *    at a time — DB exclusion; and never while rented with a space booking — checked
 *    here and by a trigger on booking_allocations, under the same advisory lock);
 *  - products: a `consumption` movement from the seat's station (or the branch's
 *    default location) at the weighted-average cost, recorded as a manual
 *    material_consumptions row that carries the seat.
 * Cancelling frees the device, or returns the product to stock at the same cost.
 */

const hm = (d: Date, tz: string) => DateTime.fromJSDate(d, { zone: tz }).toFormat('HH:mm');

async function branchOf(trx: Tx, branchId?: string) {
  const b = branchId
    ? await trx.selectFrom('branches').select(['id', 'name', 'timezone']).where('id', '=', branchId).where('status', '=', 'active').executeTakeFirst()
    : await trx.selectFrom('branches').select(['id', 'name', 'timezone']).where('status', '=', 'active').orderBy('is_primary', 'desc').orderBy('created_at').executeTakeFirst();
  if (!b) throw Errors.notFound('branch');
  return b;
}

export async function seatDay(access: TenantAccess, input: { date: string; branch_id?: string }) {
  const costs = hasCapability(access, 'costs.view');
  return withTenant(access.tenantId, async (trx) => {
    const branch = await branchOf(trx, input.branch_id);
    const tz = branch.timezone ?? access.timezone;
    const weekday = DateTime.fromISO(input.date, { zone: tz }).weekday % 7;
    const [types, resources, hours, items, staff, usages] = await Promise.all([
      trx.selectFrom('resource_types').select(['id', 'name_ar', 'name_en', 'role']).orderBy('created_at').execute(),
      trx.selectFrom('resources').select(['id', 'name', 'resource_type_id', 'is_active']).where('branch_id', '=', branch.id).where('is_active', '=', true).orderBy('sort').orderBy('created_at').execute(),
      trx.selectFrom('branch_hours').select(['opens', 'closes']).where('branch_id', '=', branch.id).where('weekday', '=', weekday).orderBy('opens').execute(),
      trx.selectFrom('inventory_items').select(['id', 'name', 'unit', 'kind', 'avg_cost_minor', 'on_hand'])
        .where('branch_id', '=', branch.id).where('is_active', '=', true).where('archived_at', 'is', null).where('is_tool', '=', false).where('kind', 'in', ['material', 'both'])
        .orderBy('name').execute(),
      trx.selectFrom('staff_profiles').select(['id', 'display_name', 'display_name_en', 'staff_kind']).where('archived_at', 'is', null).where('is_active', '=', true).orderBy('sort').execute(),
      listDay(trx, branch.id, input.date, tz, costs),
    ]);
    const roleOf = new Map(types.map((t) => [t.id, t.role]));
    const stations = await trx.selectFrom('stock_location_resources as slr').innerJoin('stock_locations as l', 'l.id', 'slr.location_id')
      .select(['slr.resource_id', 'l.name']).where('l.branch_id', '=', branch.id).execute();
    const seats = resources.filter((r) => roleOf.get(r.resource_type_id) === 'seat')
      .map((r) => ({ id: r.id, name: r.name, station: stations.find((s) => s.resource_id === r.id)?.name ?? null }));
    const deviceTypes = types.filter((t) => t.role === 'device').map((t) => ({
      ...t, units: resources.filter((r) => r.resource_type_id === t.id).map((r) => ({ id: r.id, name: r.name })),
    })).filter((t) => t.units.length);
    const totals = new Map<string, { products_cost_minor: number; products: number; devices: number }>();
    for (const u of usages) {
      if (u.status !== 'active') continue;
      const v = totals.get(u.seat_id) ?? { products_cost_minor: 0, products: 0, devices: 0 };
      if (u.kind === 'device') v.devices += 1; else { v.products += 1; v.products_cost_minor += Number(u.total_cost_minor ?? 0); }
      totals.set(u.seat_id, v);
    }
    return {
      branch: { id: branch.id, name: branch.name, timezone: tz }, date: input.date,
      hours: hours.length ? { opens: hours[0]!.opens.slice(0, 5), closes: hours[hours.length - 1]!.closes.slice(0, 5) } : null,
      seats: seats.map((s) => ({ ...s, totals: costs ? totals.get(s.id) ?? { products_cost_minor: 0, products: 0, devices: 0 } : { ...(totals.get(s.id) ?? { products: 0, devices: 0 }), products_cost_minor: null } })),
      device_types: deviceTypes,
      items: items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, on_hand: Number(i.on_hand), avg_cost_minor: costs && i.avg_cost_minor !== null ? Number(i.avg_cost_minor) : null })),
      staff,
      usages,
      can_see_costs: costs,
    };
  });
}

async function listDay(trx: Tx, branchId: string, date: string, tz: string, costs: boolean) {
  const rows = await trx.selectFrom('seat_usages as u')
    .leftJoin('resources as d', 'd.id', 'u.device_resource_id')
    .leftJoin('inventory_items as i', 'i.id', 'u.inventory_item_id')
    .leftJoin('staff_profiles as s', 's.id', 'u.staff_id')
    .select(['u.id', 'u.seat_id', 'u.kind', 'u.status', 'u.quantity', 'u.unit', 'u.unit_cost_minor', 'u.total_cost_minor', 'u.note', 'u.staff_id',
      'u.device_resource_id', 'u.inventory_item_id', 'd.name as device_name', 'i.name as item_name', 's.display_name as staff_name', 's.display_name_en as staff_name_en',
      sql<Date>`lower(u.during)`.as('starts_at'), sql<Date>`upper(u.during)`.as('ends_at')])
    .where('u.branch_id', '=', branchId).where('u.on_date', '=', date).orderBy(sql`lower(u.during)`).orderBy('u.created_at').execute();
  return rows.map((r) => ({
    ...r, start: hm(r.starts_at, tz), end: hm(r.ends_at, tz), quantity: r.quantity === null ? null : Number(r.quantity),
    unit_cost_minor: costs && r.unit_cost_minor !== null ? Number(r.unit_cost_minor) : null, total_cost_minor: costs && r.total_cost_minor !== null ? Number(r.total_cost_minor) : null,
  }));
}

/** Adds devices and/or products to one seat for one time window (all or nothing). */
export async function addSeatUsage(access: TenantAccess, actor: AuditActor, input: z.infer<typeof seatUsageInput>, idempotencyKey: string) {
  return withTenant(access.tenantId, async (trx) => {
    const r = await idempotent(trx, { scope: `tenant:${access.tenantId}`, operation: 'inventory.seat_usage', key: idempotencyKey, hash: requestHash(input) },
      async () => ({ status: 201, body: await addIn(trx, access, actor, input) }));
    return r.body;
  });
}

async function addIn(trx: Tx, access: TenantAccess, actor: AuditActor, input: z.infer<typeof seatUsageInput>) {
  const seat = await trx.selectFrom('resources as r').innerJoin('resource_types as t', 't.id', 'r.resource_type_id')
    .select(['r.id', 'r.name', 'r.branch_id', 'r.is_active', 't.role']).where('r.id', '=', input.seat_id).executeTakeFirst();
  if (!seat || !seat.is_active) throw Errors.notFound('seat');
  if (seat.role !== 'seat') throw Errors.invalid('not_a_seat', 'Choose a seat (a chair, station or room)');
  const branch = await branchOf(trx, seat.branch_id);
  const tz = branch.timezone ?? access.timezone;
  const start = DateTime.fromISO(`${input.date}T${input.start}`, { zone: tz });
  const end = DateTime.fromISO(`${input.date}T${input.end}`, { zone: tz });
  if (!start.isValid || !end.isValid || end <= start) throw Errors.invalid('invalid_window', 'The end must be after the start');
  const during = `[${start.toISO()},${end.toISO()})`;
  if (input.staff_id) {
    const st = await trx.selectFrom('staff_profiles').select('id').where('id', '=', input.staff_id).where('archived_at', 'is', null).executeTakeFirst();
    if (!st) throw Errors.notFound('staff');
  }
  const base = { tenant_id: access.tenantId, branch_id: seat.branch_id, seat_id: seat.id, on_date: input.date, during, staff_id: input.staff_id ?? null, note: input.note ?? null, created_by: actor.userId };
  const created: string[] = [];

  // Devices: pick free units of each type (stable order), under a per-unit advisory lock.
  for (const d of input.devices ?? []) {
    const type = await trx.selectFrom('resource_types').select(['id', 'role', 'name_ar', 'name_en']).where('id', '=', d.resource_type_id).executeTakeFirst();
    if (!type || type.role !== 'device') throw Errors.invalid('not_a_device', 'Choose a device type');
    const units = await trx.selectFrom('resources').select(['id', 'name']).where('resource_type_id', '=', type.id).where('branch_id', '=', seat.branch_id)
      .where('is_active', '=', true).orderBy('sort').orderBy('created_at').orderBy('id').execute();
    const free: Array<{ id: string; name: string }> = [];
    for (const u of units) {
      if (free.length >= d.count) break;
      await sql`select pg_advisory_xact_lock(hashtextextended(${'device:' + u.id}, 0))`.execute(trx);
      const busy = await sql<{ x: number }>`
        select 1 as x from seat_usages where tenant_id = ${access.tenantId} and device_resource_id = ${u.id} and kind = 'device' and status = 'active' and during && ${during}::tstzrange
        union all
        select 1 from booking_allocations where tenant_id = ${access.tenantId} and resource_id = ${u.id} and during && ${during}::tstzrange
          and (state = 'confirmed' or (state = 'held' and expires_at > now()))
        limit 1`.execute(trx);
      if (!busy.rows.length) free.push(u);
    }
    if (free.length < d.count) throw new AppError(409, 'device_unavailable', 'Not enough free devices of that type at that time', { resource_type_id: type.id, requested: d.count, free: free.length });
    for (const u of free) {
      const row = await trx.insertInto('seat_usages').values({ ...base, kind: 'device', device_resource_id: u.id }).returning('id').executeTakeFirstOrThrow();
      created.push(row.id);
    }
  }

  // Products: issued from the seat's station, else the branch default location.
  const station = await trx.selectFrom('stock_location_resources as slr').innerJoin('stock_locations as l', 'l.id', 'slr.location_id')
    .select('l.id').where('slr.resource_id', '=', seat.id).where('l.is_active', '=', true).executeTakeFirst();
  const locationId = station?.id ?? await defaultLocationId(trx, access.tenantId, seat.branch_id);
  for (const p of input.products ?? []) {
    const it = await trx.selectFrom('inventory_items').select(['id', 'name', 'unit', 'is_tool', 'kind', 'branch_id', 'is_active']).where('id', '=', p.inventory_item_id).forUpdate().executeTakeFirst();
    if (!it || !it.is_active || it.branch_id !== seat.branch_id) throw Errors.notFound('inventory_item');
    if (it.is_tool) throw Errors.invalid('tool_not_consumable', 'Tools are reused, not consumed');
    let qty = p.quantity;
    if (p.unit && p.unit !== it.unit) {
      const c = convertUnits(qty, p.unit as Unit, it.unit as Unit);
      if (c === null) throw Errors.invalid('incompatible_units');
      qty = c;
    }
    const reason = `Seat ${seat.name} ${input.date} ${input.start}–${input.end}${input.note ? ` — ${input.note}` : ''}`.slice(0, 500);
    const mc = await trx.insertInto('material_consumptions').values({
      tenant_id: access.tenantId, source: 'manual', inventory_item_id: it.id, location_id: locationId, resource_id: seat.id, unit: it.unit, expected_qty: 0, actual_qty: qty,
      performer_staff_id: input.staff_id ?? null, performer_user_id: actor.userId, status: 'pending', reason, created_by: actor.userId,
    }).returning('id').executeTakeFirstOrThrow();
    const m = await moveStock(trx, access.tenantId, it.id, {
      kind: 'consumption', quantity: -qty, dOnHand: -qty, dReserved: 0, reason, refType: 'material_consumption', refId: mc.id,
      actorUserId: actor.userId, locationId, performerStaffId: input.staff_id ?? null, documentType: 'material_consumption', documentId: mc.id,
    });
    if (!m) throw new AppError(409, 'insufficient_stock', 'The stock location does not hold that quantity', { inventory_item_id: it.id, name: it.name });
    const cost = m.totalCostMinor === null ? null : -m.totalCostMinor;
    await trx.updateTable('material_consumptions').set({ posted_qty: qty, total_cost_minor: cost ?? 0, status: 'posted', posted_at: new Date(), posted_by: actor.userId, movement_ids: [m.movementId] }).where('id', '=', mc.id).execute();
    const row = await trx.insertInto('seat_usages').values({
      ...base, kind: 'product', inventory_item_id: it.id, quantity: qty, unit: it.unit, unit_cost_minor: m.unitCostMinor, total_cost_minor: cost, consumption_id: mc.id, movement_id: m.movementId,
    }).returning('id').executeTakeFirstOrThrow();
    created.push(row.id);
  }
  if (!created.length) throw Errors.invalid('nothing_to_add', 'Choose at least one device or product');
  await audit(trx, actor, 'inventory.seat_usage_added', { tenantId: access.tenantId, targetType: 'resource', targetId: seat.id, data: { date: input.date, start: input.start, end: input.end, usages: created.length } });
  const all = await listDay(trx, seat.branch_id, input.date, tz, hasCapability(access, 'costs.view'));
  return { created: all.filter((u) => created.includes(u.id)) };
}

/** Frees a device, or returns an issued product to the same location at the same cost. */
export async function cancelSeatUsage(access: TenantAccess, actor: AuditActor, id: string, reason: string) {
  return withTenant(access.tenantId, async (trx) => {
    const u = await trx.selectFrom('seat_usages').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
    if (!u) throw Errors.notFound('seat_usage');
    if (u.status !== 'active') throw Errors.conflict('already_cancelled', 'Already cancelled');
    if (u.kind === 'product' && u.consumption_id && u.inventory_item_id) {
      const c = await trx.selectFrom('material_consumptions').select(['id', 'location_id', 'posted_qty', 'total_cost_minor', 'performer_staff_id']).where('id', '=', u.consumption_id).forUpdate().executeTakeFirstOrThrow();
      const qty = Number(c.posted_qty);
      if (qty > 0) {
        const unit = u.unit_cost_minor === null ? null : Number(u.unit_cost_minor);
        const m = await moveStock(trx, access.tenantId, u.inventory_item_id, {
          kind: 'return_from_use', quantity: qty, dOnHand: qty, dReserved: 0, reason: `Seat usage cancelled: ${reason}`.slice(0, 500), refType: 'seat_usage_cancel', refId: u.id,
          actorUserId: actor.userId, locationId: c.location_id, unitCostMinor: unit, documentType: 'material_consumption', documentId: c.id, performerStaffId: c.performer_staff_id, reversalOf: u.movement_id,
        });
        if (!m) throw Errors.conflict('concurrent_update');
        await trx.updateTable('material_consumptions').set({ posted_qty: 0, actual_qty: 0, total_cost_minor: 0, status: 'cancelled',
          movement_ids: sql`array_append(movement_ids, ${m.movementId}::uuid)` }).where('id', '=', c.id).execute();
      }
    }
    await trx.updateTable('seat_usages').set({ status: 'cancelled', cancelled_at: new Date(), cancelled_by: actor.userId, cancel_reason: reason }).where('id', '=', id).execute();
    await audit(trx, actor, 'inventory.seat_usage_cancelled', { tenantId: access.tenantId, targetType: 'seat_usage', targetId: id, data: { kind: u.kind, reason } });
    return { id, status: 'cancelled' };
  });
}

/** Marks what a resource type is (seat / device / other) so it shows in the right place. */
export async function setResourceTypeRole(access: TenantAccess, actor: AuditActor, typeId: string, role: 'seat' | 'device' | 'other') {
  return withTenant(access.tenantId, async (trx) => {
    const r = await trx.updateTable('resource_types').set({ role }).where('id', '=', typeId).returning(['id', 'name_ar', 'name_en', 'role']).executeTakeFirst();
    if (!r) throw Errors.notFound('resource_type');
    await audit(trx, actor, 'resources.type_role_set', { tenantId: access.tenantId, targetType: 'resource_type', targetId: typeId, data: { role } });
    return r;
  });
}
