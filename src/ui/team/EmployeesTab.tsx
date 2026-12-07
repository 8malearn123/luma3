'use client';

import { useMemo, useState } from 'react';
import { Briefcase, KeyRound, Plus } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { DEPARTMENTS } from '@/shared/schemas/team';
import { Button } from '../components/button';
import { Checkbox, Input, Select } from '../components/form';
import { Badge, EmptyState, ErrorState, LoadingState } from '../components/feedback';
import { DataTable, type Column } from '../components/layout';
import type { StaffRow } from './TeamPage';

/**
 * «إدارة الموظفين» (task M3): every staff member of the business who is not a
 * beauty specialist or assistant — reception, IT, cleaning, maintenance, ... —
 * as a full record. They are never bookable (the server and the database refuse
 * services / public profiles for them).
 */
export function EmployeesTab({ rows, loading, error, onRetry, onOpen, onNew, canEdit }: {
  rows: StaffRow[]; loading: boolean; error: unknown; onRetry: () => void; onOpen: (id: string) => void; onNew: () => void; canEdit: boolean;
}) {
  const { t, pick } = useI18n();
  const [dept, setDept] = useState('');
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const employees = useMemo(() => rows.filter((s) => s.staff_kind === 'employee'), [rows]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of employees) if (e.is_active) m.set(e.department ?? 'other', (m.get(e.department ?? 'other') ?? 0) + 1);
    return m;
  }, [employees]);
  const needle = q.trim().toLowerCase();
  const shown = employees.filter((e) => (showInactive || e.is_active) && (!dept || e.department === dept)
    && (!needle || `${e.display_name} ${e.display_name_en ?? ''}`.toLowerCase().includes(needle)));

  const cols: Column<StaffRow>[] = [
    { key: 'name', header: t('fields.name'), cell: (r) => <span className="font-medium">{pick(r.display_name, r.display_name_en)}</span> },
    { key: 'department', header: t('team_ui.department'), cell: (r) => (r.department ? t(`team_ui.departments.${r.department}`) : '—') },
    { key: 'title', header: t('team_ui.title_field'), cell: (r) => pick(r.title_ar, r.title_en) || '—' },
    { key: 'phone', header: t('team_ui.job_phone'), cell: (r) => (r.job_phone ? <span dir="ltr">{r.job_phone}</span> : '—') },
    { key: 'email', header: t('team_ui.job_email'), cell: (r) => (r.job_email ? <span dir="ltr" className="break-all">{r.job_email}</span> : '—'), className: 'hidden lg:table-cell' },
    { key: 'type', header: t('team_ui.employment_type'), cell: (r) => (r.employment_type ? t(`team_ui.employment_types.${r.employment_type}`) : '—'), className: 'hidden md:table-cell' },
    { key: 'hired', header: t('team_ui.hire_date'), cell: (r) => (r.hire_date ? <span dir="ltr">{r.hire_date}</span> : '—'), className: 'hidden md:table-cell' },
    { key: 'login', header: t('team_ui.login'), cell: (r) => <Badge tone={r.has_login ? 'ok' : 'neutral'}><KeyRound className="size-3" aria-hidden />{r.has_login ? t('team_ui.has_login') : t('team_ui.no_login')}</Badge> },
    { key: 'status', header: t('team_ui.status'), cell: (r) => (r.is_active ? <Badge tone="ok">{t('team_ui.active')}</Badge> : <Badge tone="danger">{t('fields.inactive')}</Badge>) },
  ];

  if (loading) return <LoadingState rows={4} />;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (!employees.length) {
    return (
      <EmptyState icon={<Briefcase className="size-8" aria-hidden />} title={t('team_ui.employees_empty')} hint={t('team_ui.employees_empty_hint')}
        action={canEdit ? <Button size="sm" icon={<Plus className="size-4" />} onClick={onNew}>{t('team_ui.new_employee')}</Button> : undefined} />
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid="employees-tab">
      <ul className="flex flex-wrap gap-2" aria-label={t('team_ui.department')}>
        <li><Button size="sm" variant={dept === '' ? 'secondary' : 'outline'} aria-pressed={dept === ''} onClick={() => setDept('')}>{t('team_ui.all_departments')} · {employees.filter((e) => e.is_active).length}</Button></li>
        {DEPARTMENTS.filter((d) => counts.get(d)).map((d) => (
          <li key={d}><Button size="sm" variant={dept === d ? 'secondary' : 'outline'} aria-pressed={dept === d} onClick={() => setDept(d)}>{t(`team_ui.departments.${d}`)} · {counts.get(d)}</Button></li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input className="max-w-xs" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('team_ui.search')} aria-label={t('team_ui.search')} />
        <div className="flex items-center gap-3">
          <Select value={dept} onChange={(e) => setDept(e.target.value)} aria-label={t('team_ui.department')} className="sm:hidden">
            <option value="">{t('team_ui.all_departments')}</option>
            {DEPARTMENTS.map((d) => <option key={d} value={d}>{t(`team_ui.departments.${d}`)}</option>)}
          </Select>
          <Checkbox label={t('catalog_team.team.show_inactive')} checked={showInactive} onChange={setShowInactive} />
        </div>
      </div>
      <DataTable rows={shown} columns={cols} rowKey={(r) => r.id} onRowClick={(r) => onOpen(r.id)} caption={t('team_ui.employees_tab')} />
    </div>
  );
}
