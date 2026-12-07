import { platformRoute } from '@/server/domains/platform/guard';
import { signInAsDemo } from '@/server/domains/platform/demo-accounts';
import { requireUuidParam } from '@/server/http/params';
import { sessionCookie } from '@/server/http/route';

/** POST /api/v1/platform/demo-accounts/{id}/sign-in — the platform owner enters a demo account (audited; never production). */
export const POST = platformRoute({
  platformCapability: 'platform.users.manage',
  rateLimit: { scope: 'user', limit: 30, windowSec: 600, name: 'demo-sign-in-as' },
  handler: async ({ params, user, actor, ip, userAgent, responseInit }) => {
    const r = await signInAsDemo(user, actor, requireUuidParam(params, 'id'), ip, userAgent);
    responseInit.cookies.push(sessionCookie(r.session.token, r.session.expiresAt));
    return { data: { redirect: r.redirect } };
  },
});
