import { sql } from 'kysely';
import { db, withCentral, withSystem } from '../../db/client';
import { env } from '../../env';
import { Errors } from '../../http/errors';
import { audit, type AuditActor } from '../../infra/audit';
import { createSession, logout, type SessionUser } from '../../auth/service';

/**
 * Ready demo accounts, one or more per role (seeded with is_demo = true), and
 * the platform owner's "sign in as" for them. Only seeded demo identities can
 * be entered this way — never a real account — and never in production (the
 * production seed creates no demo accounts and this refuses regardless).
 * Entering a platform-staff demo account still requires that account's own
 * second factor: a new session starts unverified.
 */
export type DemoAccount = {
  id: string;
  display_name: string;
  email: string | null;
  /** platform role, tenant role, 'freelancer' (expert business owner) or 'customer'. */
  role: string;
  scope: 'platform' | 'business' | 'customer';
  business_name: string | null;
  business_slug: string | null;
};

const ROLE_ORDER = ['platform_owner', 'support_admin', 'policy_reviewer', 'technical_admin', 'owner', 'freelancer', 'manager', 'receptionist', 'specialist', 'finance', 'warehouse', 'customer'];

export async function listDemoAccounts(): Promise<DemoAccount[]> {
  // System scope: a platform-owner listing across businesses (the business type decides "freelancer").
  const rows = await withSystem('platform: list demo accounts', async (trx) => ((await sql<{ id: string; display_name: string; email: string | null; platform_role: string | null; tenant_role: string | null; tenant_name: string | null; tenant_slug: string | null; business_type: string | null }>`
    select u.id, u.display_name, u.email,
      (select pr.role from platform_roles pr where pr.user_id = u.id and pr.revoked_at is null order by pr.role limit 1) as platform_role,
      m.role as tenant_role, m.tenant_name, m.tenant_slug, t.business_type
    from users u
    left join lateral (select * from app.memberships_for_user(u.id) limit 1) m on true
    left join tenants t on t.slug = m.tenant_slug
    where u.is_demo and u.status = 'active'
    order by u.created_at`.execute(trx))).rows);
  const out = rows.map((r): DemoAccount => {
    if (r.platform_role) return { id: r.id, display_name: r.display_name, email: r.email, role: r.platform_role, scope: 'platform', business_name: null, business_slug: null };
    if (r.tenant_role) {
      const role = r.tenant_role === 'owner' && r.business_type === 'expert' ? 'freelancer' : r.tenant_role;
      return { id: r.id, display_name: r.display_name, email: r.email, role, scope: 'business', business_name: r.tenant_name, business_slug: r.tenant_slug };
    }
    return { id: r.id, display_name: r.display_name, email: r.email, role: 'customer', scope: 'customer', business_name: null, business_slug: null };
  });
  return out.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
}

/** Where an account lands after signing in (same rule as the login page). */
export async function landingPathFor(userId: string) {
  const pr = await db().selectFrom('platform_roles').select('role').where('user_id', '=', userId).where('revoked_at', 'is', null).executeTakeFirst();
  if (pr) return '/platform';
  const m = (await sql<{ tenant_slug: string; role: string }>`select tenant_slug, role from app.memberships_for_user(${userId}) limit 1`.execute(db())).rows[0];
  return m ? (m.role === 'specialist' ? '/staff' : `/app/${m.tenant_slug}`) : '/account';
}

/**
 * The platform owner enters a demo account: her own session ends and a new
 * session for the demo account begins. Audited as the platform owner.
 */
export async function signInAsDemo(admin: SessionUser, actor: AuditActor, targetId: string, ip: string | null, userAgent: string | null) {
  if (env().isProduction) throw Errors.notFound('demo_account');
  const u = await db().selectFrom('users').select(['id', 'display_name']).where('id', '=', targetId).where('is_demo', '=', true).where('status', '=', 'active').executeTakeFirst();
  if (!u) throw Errors.notFound('demo_account');
  if (u.id === admin.userId) throw Errors.invalid('already_signed_in', 'You are already signed in as this account');
  await withCentral((trx) => audit(trx, actor, 'platform.demo_sign_in_as', { targetType: 'user', targetId: u.id, data: { display_name: u.display_name } }));
  const session = await createSession(u.id, ip, userAgent);
  await logout(admin.sessionId);
  return { session, redirect: await landingPathFor(u.id) };
}
