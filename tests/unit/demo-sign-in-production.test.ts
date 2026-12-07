import { describe, expect, it, vi } from 'vitest';

// Production settings for this file only: the guard must refuse before touching any account.
vi.mock('@/server/env', () => ({ env: () => ({ isProduction: true, isDeployed: true }) }));

describe('sign-in-as a demo account (M1)', () => {
  it('is refused in production, whatever the account', async () => {
    const { signInAsDemo } = await import('@/server/domains/platform/demo-accounts');
    await expect(signInAsDemo({ userId: '00000000-0000-4000-8000-000000000001', sessionId: 's' } as never, { userId: null, kind: 'platform' }, '00000000-0000-4000-8000-000000000002', null, null))
      .rejects.toMatchObject({ status: 404 });
  });
});
