'use client';

import { useState } from 'react';
import { LogIn } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '../api';
import { useApiQuery, useErrorMessage } from '../hooks';
import { Button } from '../components/button';
import { Alert, Badge, EmptyState, ErrorState, LoadingState } from '../components/feedback';
import { Card, DataTable, PageHeader } from '../components/layout';
import { ConfirmDialog } from '../components/overlay';

type Account = { id: string; display_name: string; email: string | null; role: string; scope: 'platform' | 'business' | 'customer'; business_name: string | null; business_slug: string | null };

/** Ready demo accounts for every role; the platform owner signs in as any of them (audited, demo accounts only). */
export function DemoAccountsPage() {
  const { t } = useI18n();
  const msg = useErrorMessage();
  const list = useApiQuery<Account[]>(['platform', 'demo-accounts'], '/api/v1/platform/demo-accounts');
  const [target, setTarget] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  async function enter() {
    if (!target) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<{ redirect: string }>(`/api/v1/platform/demo-accounts/${target.id}/sign-in`, { body: {} });
      // A full navigation: the session cookie changed, every cached query belongs to the previous account.
      window.location.assign(r.redirect);
    } catch (e) { setErr(e); setBusy(false); setTarget(null); }
  }

  if (list.isLoading) return <LoadingState rows={6} />;
  if (list.error) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  const rows = list.data ?? [];
  const role = (r: string) => t(`platform.demo_accounts.role_names.${r}`);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('platform.demo_accounts.title')} subtitle={t('platform.demo_accounts.subtitle')} />
      <Alert tone="info">{t('platform.demo_accounts.note')}</Alert>
      {err ? <Alert tone="danger">{msg(err)}</Alert> : null}
      {!rows.length ? <EmptyState title={t('platform.demo_accounts.empty')} /> : (['platform', 'business', 'customer'] as const).map((scope) => {
        const group = rows.filter((r) => r.scope === scope);
        if (!group.length) return null;
        return (
          <Card key={scope} title={t(`platform.demo_accounts.groups.${scope}`)}>
            <DataTable
              rows={group}
              rowKey={(r) => r.id}
              caption={t(`platform.demo_accounts.groups.${scope}`)}
              columns={[
                { key: 'role', header: t('platform.demo_accounts.role'), cell: (r) => <Badge tone="info">{role(r.role)}</Badge> },
                { key: 'account', header: t('platform.demo_accounts.account'), cell: (r) => <div><p className="font-medium">{r.display_name}</p><p dir="ltr" className="text-xs text-ink-muted">{r.email}</p></div> },
                ...(scope === 'business' ? [{ key: 'business', header: t('platform.demo_accounts.business'), cell: (r: Account) => r.business_name ?? '—' }] : []),
                { key: 'action', header: <span className="sr-only">{t('platform.demo_accounts.sign_in_as')}</span>, className: 'text-end', cell: (r) => (
                  <Button size="sm" variant="secondary" icon={<LogIn className="size-4" />} aria-label={`${t('platform.demo_accounts.sign_in_as')}: ${r.display_name}`} onClick={() => setTarget(r)}>
                    {t('platform.demo_accounts.sign_in_as')}
                  </Button>
                ) },
              ]}
            />
          </Card>
        );
      })}
      <ConfirmDialog
        open={!!target}
        onClose={() => setTarget(null)}
        onConfirm={() => void enter()}
        loading={busy}
        title={t('platform.demo_accounts.confirm_title', { name: target?.display_name ?? '' })}
        body={t('platform.demo_accounts.confirm_body', { name: target?.display_name ?? '' })}
        confirmLabel={t('platform.demo_accounts.sign_in_as')}
      />
    </div>
  );
}
