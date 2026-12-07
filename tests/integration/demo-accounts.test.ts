import { describe, expect, it } from 'vitest';
import { signup } from '../helpers/factory';
import { TestClient } from '../helpers/http';
import { platformUser, userIdOf } from '../helpers/platform';
import { createBusinessFor } from '../helpers/factory';
import { withSystem } from '@/server/db/client';
import * as list from '@/app/api/v1/platform/demo-accounts/route';
import * as signInAs from '@/app/api/v1/platform/demo-accounts/[id]/sign-in/route';
import * as session from '@/app/api/v1/auth/session/route';

/**
 * Task M1: ready demo accounts for every role, and the platform owner's
 * "sign in as" for them. Demo accounts only, platform owner only, audited,
 * never in production; the admin's own session ends.
 */
async function demoAccount(name: string) {
  const c = await signup(name);
  const id = await userIdOf(c.identifier);
  await withSystem('test: mark demo', (trx) => trx.updateTable('users').set({ is_demo: true }).where('id', '=', id).execute());
  return { c, id };
}

const whoAmI = async (c: TestClient) => (await c.call(session.GET)).body.data.user as { id: string } | null;

describe('demo accounts and sign-in-as (M1)', () => {
  it('only the platform owner can list demo accounts and enter one', async () => {
    const owner = await platformUser('platform_owner');
    const support = await platformUser('support_admin');
    const plain = await signup('Plain user');
    const { id } = await demoAccount('Demo receptionist');

    const listed = await owner.call(list.GET);
    expect(listed.status).toBe(200);
    expect(listed.body.data.map((a: { id: string }) => a.id)).toContain(id);

    // Other platform staff and ordinary users cannot use it (a missing platform capability reads as 404, like every admin route).
    expect((await support.call(list.GET)).status).toBe(404);
    expect((await support.call(signInAs.POST, { params: { id }, body: {} })).status).toBe(404);
    expect((await whoAmI(support))?.id).toBe(await userIdOf(support.identifier));
    expect((await plain.call(signInAs.POST, { params: { id }, body: {} })).status).toBe(404);
    const anon = new TestClient();
    expect((await anon.call(signInAs.POST, { params: { id }, body: {} })).status).toBe(401);
  });

  it('signing in as a demo account switches the session, ends the admin session, and is audited', async () => {
    const owner = await platformUser('platform_owner', 'Platform owner');
    const ownerId = await userIdOf(owner.identifier);
    const { id } = await demoAccount('Demo finance');
    const before = new TestClient();
    before.cookies = new Map(owner.cookies); // the admin's original session cookie

    const r = await owner.call(signInAs.POST, { params: { id }, body: {} });
    expect(r.status).toBe(200);
    expect(r.body.data.redirect).toBe('/account');
    expect((await whoAmI(owner))?.id).toBe(id);
    // The platform owner's previous session no longer works.
    expect(await whoAmI(before)).toBeNull();
    const a = await withSystem('test', (trx) => trx.selectFrom('audit_logs').select(['actor_user_id', 'action']).where('action', '=', 'platform.demo_sign_in_as').where('target_id', '=', id).execute());
    expect(a).toEqual([{ actor_user_id: ownerId, action: 'platform.demo_sign_in_as' }]);
  });

  it('a real (non-demo) account can never be entered', async () => {
    const owner = await platformUser('platform_owner');
    const real = await signup('Real person');
    const r = await owner.call(signInAs.POST, { params: { id: await userIdOf(real.identifier) }, body: {} });
    expect(r.status).toBe(404);
    expect((await whoAmI(owner))?.id).toBe(await userIdOf(owner.identifier));
  });

  it('lands each role on its own dashboard', async () => {
    const owner = await platformUser('platform_owner');
    const biz = await createBusinessFor(await signup('Biz owner'));
    const bizOwnerId = (await withSystem('test: tenant owner', (trx) => trx.selectFrom('tenants').select('created_by').where('id', '=', biz.tenantId).executeTakeFirstOrThrow())).created_by;
    await withSystem('test: mark demo', (trx) => trx.updateTable('users').set({ is_demo: true }).where('id', '=', bizOwnerId).execute());
    const r = await owner.call(signInAs.POST, { params: { id: bizOwnerId }, body: {} });
    expect(r.body.data.redirect).toBe(`/app/${biz.slug}`);
  });

  it('an independent expert is listed as a freelancer, not as a salon owner', async () => {
    const owner = await platformUser('platform_owner');
    const biz = await createBusinessFor(await signup('Freelance artist'), { business_type: 'expert', plan_code: 'sanaa' });
    const expertId = (await withSystem('test: tenant owner', (trx) => trx.selectFrom('tenants').select('created_by').where('id', '=', biz.tenantId).executeTakeFirstOrThrow())).created_by;
    await withSystem('test: mark demo', (trx) => trx.updateTable('users').set({ is_demo: true }).where('id', '=', expertId).execute());
    const row = (await owner.call(list.GET)).body.data.find((a: { id: string }) => a.id === expertId);
    expect(row).toMatchObject({ role: 'freelancer', scope: 'business', business_slug: biz.slug });
  });
});
