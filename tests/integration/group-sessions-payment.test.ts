import { describe, expect, it } from 'vitest';
import { at, customer, futureDate, makeSalon, type Salon } from '../helpers/salon';
import { withSystem, withTenant } from '@/server/db/client';
import { expireStaleHolds } from '@/server/domains/booking/service';
import { getDraftStorefront } from '@/server/domains/storefront/service';
import { me, relationshipFor } from '../helpers/policy';
import * as services from '@/app/api/v1/t/[tenantSlug]/services/route';
import * as groups from '@/app/api/v1/t/[tenantSlug]/group-sessions/route';
import * as bookGroup from '@/app/api/v1/s/[slug]/group-sessions/[id]/book/route';
import * as checkout from '@/app/api/v1/s/[slug]/bookings/[id]/checkout/route';
import * as sandboxPay from '@/app/api/v1/sandbox/checkout/[providerPaymentId]/route';

/**
 * LUMA-AUDIT-032: group-session seats were always confirmed with on-site
 * payment, whatever the business's payment setup or the customer's payment
 * restrictions. Seats are now a held booking with the same payment
 * eligibility as an individual booking, paid on the booking checkout.
 */
async function session(s: Salon, capacity = 3) {
  const svc = await s.owner.call(services.POST, { params: { tenantSlug: s.slug }, body: { name_ar: 'ورشة مكياج', price_minor: 20000, duration_min: 120, booking_mode: 'group', staff: [{ staff_id: s.staff.huda }] } });
  const g = await s.owner.call(groups.POST, { params: { tenantSlug: s.slug }, body: { branch_id: s.branchId, service_id: svc.body.data.id, staff_id: s.staff.huda, starts_at: at(futureDate(6), '12:00'), capacity } });
  expect(g.status).toBe(201);
  return g.body.data.id as string;
}

const seatsTaken = (s: Salon, id: string) => withTenant(s.tenantId, (trx) => trx.selectFrom('group_sessions').select('seats_taken').where('id', '=', id).executeTakeFirstOrThrow()).then((r) => r.seats_taken);
const bookingRow = (s: Salon, id: string) => withTenant(s.tenantId, (trx) => trx.selectFrom('bookings').select(['status', 'payment_status', 'paid_minor', 'total_minor']).where('id', '=', id).executeTakeFirstOrThrow());
const providerRef = (s: Salon, paymentId: string) => withTenant(s.tenantId, (trx) => trx.selectFrom('payments').select('provider_payment_id').where('id', '=', paymentId).executeTakeFirstOrThrow()).then((r) => r.provider_payment_id!);

describe('group sessions: payment (LUMA-AUDIT-032)', () => {
  it('a seat is held with the business\'s real payment options; paying on site confirms it', async () => {
    const s = await makeSalon();
    const id = await session(s);
    const c = await customer('Seat on site');
    const r = await c.call(bookGroup.POST, { params: { slug: s.slug, id }, body: { seats: 1 }, idempotencyKey: true });
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('held');
    expect(r.body.data.payment_terms.allowed).toContain('on_site');
    expect(r.body.data.payment_terms.allowed).toContain('full'); // the sandbox account is a real online path
    expect(await seatsTaken(s, id)).toBe(1); // a held seat counts against capacity
    const co = await c.call(checkout.POST, { params: { slug: s.slug, id: r.body.data.booking_id }, body: { option: 'on_site' }, idempotencyKey: true });
    expect(co.status).toBe(200);
    expect((await bookingRow(s, r.body.data.booking_id)).status).toBe('confirmed');
  });

  it('online only: on-site is refused and the seat is confirmed by the captured payment', async () => {
    const s = await makeSalon({ settings: { allow_pay_on_site: false } });
    const id = await session(s);
    const c = await customer('Seat online');
    const r = await c.call(bookGroup.POST, { params: { slug: s.slug, id }, body: { seats: 1 }, idempotencyKey: true });
    expect(r.status).toBe(201);
    expect(r.body.data.payment_terms.allowed).not.toContain('on_site');
    const bookingId = r.body.data.booking_id as string;
    // A manipulated option the terms do not allow.
    expect((await c.call(checkout.POST, { params: { slug: s.slug, id: bookingId }, body: { option: 'on_site' }, idempotencyKey: true })).status).toBe(422);
    const co = await c.call(checkout.POST, { params: { slug: s.slug, id: bookingId }, body: { option: 'full' }, idempotencyKey: true });
    expect(co.status).toBe(201);
    expect(co.body.data.payment.amount_minor).toBe(r.body.data.totals.total);
    expect((await bookingRow(s, bookingId)).status).toBe('pending_payment');
    const done = await c.call(sandboxPay.POST, { params: { providerPaymentId: await providerRef(s, co.body.data.payment.id) }, body: { outcome: 'captured' } });
    expect(done.body.data.webhook).toBe('processed');
    const b = await bookingRow(s, bookingId);
    expect(b).toMatchObject({ status: 'confirmed', payment_status: 'paid' });
    expect(b.paid_minor).toBe(b.total_minor);
    expect(await seatsTaken(s, id)).toBe(1);
  });

  it('no usable payment path: nothing is reserved or created', async () => {
    const s = await makeSalon({ settings: { allow_pay_on_site: false } });
    const id = await session(s);
    await withSystem('test: disconnect payments', (trx) => trx.updateTable('payment_accounts').set({ status: 'disconnected' }).where('tenant_id', '=', s.tenantId).execute());
    const c = await customer('No path');
    const r = await c.call(bookGroup.POST, { params: { slug: s.slug, id }, body: { seats: 1 }, idempotencyKey: true });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('payment_blocked');
    expect(await seatsTaken(s, id)).toBe(0);
    const n = await withTenant(s.tenantId, (trx) => trx.selectFrom('group_session_bookings').select('id').where('group_session_id', '=', id).execute());
    expect(n).toHaveLength(0);
  });

  it('an unpaid hold expires and frees the seat; a late payment takes it back only if there is room', async () => {
    const s = await makeSalon({ settings: { allow_pay_on_site: false } });
    const id = await session(s, 1);
    const a = await customer('Late payer');
    const r = await a.call(bookGroup.POST, { params: { slug: s.slug, id }, body: { seats: 1 }, idempotencyKey: true });
    const bookingId = r.body.data.booking_id as string;
    const co = await a.call(checkout.POST, { params: { slug: s.slug, id: bookingId }, body: { option: 'full' }, idempotencyKey: true });
    expect(co.status).toBe(201);
    // Full session: a second customer cannot take the held seat.
    const b = await customer('Second');
    expect((await b.call(bookGroup.POST, { params: { slug: s.slug, id }, body: { seats: 1 }, idempotencyKey: true })).status).toBe(409);

    await withTenant(s.tenantId, (trx) => trx.updateTable('bookings').set({ hold_expires_at: new Date(Date.now() - 1000) }).where('id', '=', bookingId).execute());
    await expireStaleHolds();
    expect((await bookingRow(s, bookingId)).status).toBe('expired');
    expect(await seatsTaken(s, id)).toBe(0);

    // The provider confirms after expiry while the seat is still free: the seat is taken again.
    await a.call(sandboxPay.POST, { params: { providerPaymentId: await providerRef(s, co.body.data.payment.id) }, body: { outcome: 'captured' } });
    expect((await bookingRow(s, bookingId)).status).toBe('confirmed');
    expect(await seatsTaken(s, id)).toBe(1);
  });

  it('a late payment for a seat that someone else took meanwhile is refunded, never overbooked', async () => {
    const s = await makeSalon({ settings: { allow_pay_on_site: false } });
    const id = await session(s, 1);
    const a = await customer('Too late');
    const r = await a.call(bookGroup.POST, { params: { slug: s.slug, id }, body: { seats: 1 }, idempotencyKey: true });
    const bookingId = r.body.data.booking_id as string;
    const co = await a.call(checkout.POST, { params: { slug: s.slug, id: bookingId }, body: { option: 'full' }, idempotencyKey: true });
    await withTenant(s.tenantId, (trx) => trx.updateTable('bookings').set({ hold_expires_at: new Date(Date.now() - 1000) }).where('id', '=', bookingId).execute());
    await expireStaleHolds();
    const b = await customer('Took it');
    expect((await b.call(bookGroup.POST, { params: { slug: s.slug, id }, body: { seats: 1 }, idempotencyKey: true })).status).toBe(201);

    await a.call(sandboxPay.POST, { params: { providerPaymentId: await providerRef(s, co.body.data.payment.id) }, body: { outcome: 'captured' } });
    // Same as an individual booking whose time was taken: cancelled and refunded.
    expect((await bookingRow(s, bookingId)).status).toBe('cancelled');
    expect(await seatsTaken(s, id)).toBe(1); // capacity 1: still one seat taken (B's)
    const refunds = await withTenant(s.tenantId, (trx) => trx.selectFrom('refunds').select('amount_minor').where('payment_id', '=', co.body.data.payment.id).execute());
    expect(refunds).toHaveLength(1);
  });

  it('the storefront links group sessions only while a public session is open', async () => {
    const s = await makeSalon();
    expect((await getDraftStorefront(s.tenantId, 'preview'))!.features.group_sessions).toBe(false);
    await session(s);
    expect((await getDraftStorefront(s.tenantId, 'preview'))!.features.group_sessions).toBe(true);
  });

  it('a customer restriction (full payment required) removes paying on site for a seat', async () => {
    const s = await makeSalon();
    const id = await session(s);
    const c = await customer('Restricted seat');
    const tcId = await relationshipFor(s.tenantId, c);
    const reviewer = await me(s.owner);
    await withSystem('test: tenant decision', (trx) => trx.insertInto('policy_decisions').values({
      tenant_id: s.tenantId, scope: 'tenant', tenant_customer_id: tcId, action: 'require_full_payment', status: 'active',
      reason: 'repeated no-show', customer_explanation_ar: 'مطلوب الدفع المسبق', customer_explanation_en: 'Prepayment required', reviewer_id: reviewer.id,
    }).execute());
    const r = await c.call(bookGroup.POST, { params: { slug: s.slug, id }, body: { seats: 1 }, idempotencyKey: true });
    expect(r.status).toBe(201);
    expect(r.body.data.payment_terms.allowed).toEqual(['full']);
    // Before the fix this seat was confirmed at once as pay-on-site.
    expect((await c.call(checkout.POST, { params: { slug: s.slug, id: r.body.data.booking_id }, body: { option: 'on_site' }, idempotencyKey: true })).status).toBe(422);
    expect((await bookingRow(s, r.body.data.booking_id)).status).toBe('held');
  });
});
