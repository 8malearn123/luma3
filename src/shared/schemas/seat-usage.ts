import { z } from 'zod';
import { UNITS } from '@/shared/units';

/** Task M5: devices and products used at one seat during one time window. */
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const seatUsageInput = z.object({
  seat_id: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  start: hhmm,
  end: hhmm,
  staff_id: z.string().uuid().nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  devices: z.array(z.object({ resource_type_id: z.string().uuid(), count: z.number().int().min(1).max(10) })).max(10).optional(),
  products: z.array(z.object({ inventory_item_id: z.string().uuid(), quantity: z.number().positive().max(100000), unit: z.enum(UNITS).optional() })).max(20).optional(),
}).superRefine((v, ctx) => {
  if (v.end <= v.start) ctx.addIssue({ code: 'custom', path: ['end'], message: 'The end must be after the start' });
  if (!v.devices?.length && !v.products?.length) ctx.addIssue({ code: 'custom', path: ['devices'], message: 'Choose at least one device or product' });
  const types = (v.devices ?? []).map((d) => d.resource_type_id);
  if (new Set(types).size !== types.length) ctx.addIssue({ code: 'custom', path: ['devices'], message: 'Each device type once' });
});

export const seatDayQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), branch_id: z.string().uuid().optional() });
export const seatUsageCancel = z.object({ reason: z.string().trim().min(3).max(300) });
export const resourceTypeRole = z.object({ role: z.enum(['seat', 'device', 'other']) });
