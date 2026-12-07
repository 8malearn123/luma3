'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, FileText, KeyRound, Power, UserPlus } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '../api';
import { useApiQuery, useUnsavedChangesWarning } from '../hooks';
import { Button } from '../components/button';
import { Checkbox, Field, Input, LocalizedInput, Select } from '../components/form';
import { DEPARTMENTS, EMPLOYMENT_TYPES, STAFF_KINDS, type StaffKind } from '@/shared/schemas/team';
import { Alert, Badge, ErrorState, LoadingState } from '../components/feedback';
import { ConfirmDialog, Drawer } from '../components/overlay';
import { useToast } from '../components/toast';
import { useAccess } from '../shell/access-context';
import { ImageUpload } from '../workspace/ImageUpload';
import { ApiErrorBox } from '../catalog/common';
import type { StaffRow } from './TeamPage';

type L = { ar?: string; en?: string };
type Member = { id: string; role: string; status: string; staff_profile_id: string | null; user: { display_name: string | null; email: string | null; phone: string | null } | null };

type Links = { onOpenSchedule?: (id: string) => void; onInvite?: (id: string) => void; onOpenFile?: (id: string) => void };

export function StaffDrawer({ staffId, row, loading, onClose, newKind = 'specialist', ...links }: {
  staffId: string; row: StaffRow | undefined; loading: boolean; onClose: () => void; newKind?: StaffKind;
} & Links) {
  const { t } = useI18n();
  const isNew = staffId === 'new';
  if (!isNew && !row) {
    return (
      <Drawer open onClose={onClose} title={t('catalog_team.team.profile')} wide>
        {loading ? <LoadingState rows={5} /> : <Alert tone="warn">{t('catalog_team.team.not_found')}</Alert>}
      </Drawer>
    );
  }
  return <StaffForm row={row} onClose={onClose} newKind={newKind} {...links} />;
}

function StaffForm({ row, onClose, newKind, onOpenSchedule, onInvite, onOpenFile }: { row: StaffRow | undefined; onClose: () => void; newKind: StaffKind } & Links) {
  const { t, pick } = useI18n();
  const access = useAccess();
  const qc = useQueryClient();
  const toast = useToast();
  const isNew = !row;
  const canEdit = access.can('staff.edit') && !access.readOnly;
  const services = useApiQuery<Array<{ id: string; name_ar: string | null; name_en: string | null; archived_at: string | null }>>(['services', access.slug, ''], access.can('catalog.edit', 'bookings.view_all', 'bookings.manage') ? access.api('/services') : null);
  const branches = useApiQuery<{ items: Array<{ id: string; name: string; status: string }> }>(['branches', access.slug], access.can('business.manage', 'schedule.manage', 'bookings.view_all', 'bookings.manage') ? access.api('/branches') : null);
  const members = useApiQuery<{ members: Member[] }>(['members', access.slug], !isNew && access.can('team.manage') ? access.api('/members') : null);

  const [name, setName] = useState<L>({ ar: row?.display_name ?? '', en: row?.display_name_en ?? '' });
  const [title, setTitle] = useState<L>({ ar: row?.title_ar ?? '', en: row?.title_en ?? '' });
  const [bio, setBio] = useState<L>({ ar: row?.bio_ar ?? '', en: row?.bio_en ?? '' });
  const [photo, setPhoto] = useState<string | null>(row?.photo_asset_id ?? null);
  const [kind, setKind] = useState<StaffKind>(row?.staff_kind ?? newKind);
  const [job, setJob] = useState({
    department: row?.department ?? '', job_phone: row?.job_phone ?? '', job_email: row?.job_email ?? '', hire_date: row?.hire_date ?? '', employment_type: row?.employment_type ?? '',
  });
  const isEmployee = kind === 'employee';
  const [isPublic, setIsPublic] = useState(row?.is_public ?? newKind !== 'employee');
  const [branchIds, setBranchIds] = useState<string[]>(row?.branch_ids ?? []);
  const [serviceIds, setServiceIds] = useState<string[]>(row?.service_ids ?? []);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [affected, setAffected] = useState<number | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  useUnsavedChangesWarning(dirty);
  const touch = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setDirty(true); };
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
  const readOnly = !canEdit;
  const activeBranches = (branches.data?.items ?? []).filter((b) => b.status !== 'archived');
  const member = (members.data?.members ?? []).find((m) => m.staff_profile_id === row?.id && m.status !== 'removed');

  async function save() {
    setBusy(true); setErr(null);
    const body = {
      display_name: name.ar?.trim() || name.en?.trim() || '', display_name_en: name.en?.trim() || null,
      title_ar: title.ar?.trim() || null, title_en: title.en?.trim() || null, bio_ar: bio.ar?.trim() || null, bio_en: bio.en?.trim() || null,
      photo_asset_id: photo, is_public: isEmployee ? false : isPublic, staff_kind: kind,
      department: isEmployee ? job.department || null : null,
      job_phone: job.job_phone.trim() || null, job_email: job.job_email.trim() || null, hire_date: job.hire_date || null, employment_type: job.employment_type || null,
      ...(branches.data ? { branch_ids: branchIds } : {}),
      // Employees perform no services (the server refuses them); converting drops the links server-side.
      ...(isEmployee ? {} : services.data ? { service_ids: serviceIds } : {}),
    };
    try {
      if (isNew) await api(access.api('/staff'), { body });
      else await api(access.api(`/staff/${row!.id}`), { method: 'PATCH', body });
      setDirty(false);
      toast({ tone: 'ok', text: isNew ? t('catalog_team.team.created') : t('states.saved') });
      await qc.invalidateQueries({ queryKey: ['staff', access.slug] });
      qc.invalidateQueries({ queryKey: ['services', access.slug] });
      if (isNew) onClose();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  async function setActive(active: boolean) {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ affected_booking_ids: string[] }>(access.api(`/staff/${row!.id}`), { method: 'PATCH', body: { is_active: active } });
      setConfirmOff(false);
      setAffected(r.affected_booking_ids?.length || null);
      toast({ tone: 'ok', text: active ? t('catalog_team.team.activated') : t('catalog_team.team.deactivated') });
      await qc.invalidateQueries({ queryKey: ['staff', access.slug] });
    } catch (e) { setErr(e); setConfirmOff(false); } finally { setBusy(false); }
  }

  return (
    <Drawer open onClose={onClose} wide title={isNew ? (newKind === 'employee' ? t('team_ui.new_employee') : t('team_ui.new_staff')) : pick(row!.display_name, row!.display_name_en)} footer={readOnly ? undefined : (
      <>
        {!isNew ? (
          <Button variant="ghost" icon={<Power className="size-4" />} loading={busy} onClick={() => (row!.is_active ? setConfirmOff(true) : setActive(true))}>
            {row!.is_active ? t('team_ui.deactivate') : t('team_ui.activate')}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={onClose}>{t('actions.cancel')}</Button>
        <Button loading={busy} disabled={!(name.ar?.trim() || name.en?.trim()) || (isEmployee && !job.department)} onClick={save}>{t('actions.save')}</Button>
      </>
    )}>
      <div className="flex flex-col gap-6">
        <ApiErrorBox err={err} />
        {affected ? <Alert tone="warn" title={t('team_ui.future_bookings_alert', { n: affected })}>{t('catalog_team.team.reassign_hint')}</Alert> : null}
        {!isNew && !row!.is_active ? <Alert tone="warn">{t('catalog_team.team.inactive_note')}</Alert> : null}

        {!isNew ? (
          <div className="flex flex-wrap gap-2">
            {onOpenSchedule ? <Button size="sm" variant="outline" icon={<CalendarClock className="size-4" />} onClick={() => onOpenSchedule(row!.id)}>{t('team_ui.schedule')}</Button> : null}
            {onOpenFile ? <Button size="sm" variant="outline" icon={<FileText className="size-4" />} onClick={() => onOpenFile(row!.id)}>{t('team_ui.hr_file')}</Button> : null}
          </div>
        ) : null}

        <fieldset disabled={readOnly} className="flex flex-col gap-4">
          <legend className="mb-2 font-semibold">{t('catalog_team.team.section_profile')}</legend>
          <Field label={t('team_ui.kind')} hint={t('team_ui.kind_hint')}>{(p) => (
            <Select {...p} value={kind} onChange={(e) => { setKind(e.target.value as StaffKind); setDirty(true); }}>
              {STAFF_KINDS.map((k) => <option key={k} value={k}>{t(`team_ui.kinds.${k}`)}</option>)}
            </Select>
          )}</Field>
          <LocalizedInput label={t('fields.name')} required maxLength={120} value={name} onChange={touch(setName)} />
          <LocalizedInput label={t('team_ui.title_field')} maxLength={120} value={title} onChange={touch(setTitle)} />
          {!isEmployee ? <LocalizedInput label={t('team_ui.bio')} multiline maxLength={2000} value={bio} onChange={touch(setBio)} /> : null}
          <ImageUpload slug={access.slug} purpose="staff" value={photo} onChange={touch(setPhoto)} label={t('catalog_team.team.photo')} />
          {isEmployee ? <Alert tone="info">{t('team_ui.employee_note')}</Alert>
            : <Checkbox label={t('team_ui.public_profile')} description={t('catalog_team.team.public_hint')} checked={isPublic} onChange={touch(setIsPublic)} disabled={readOnly} />}
          {activeBranches.length > 1 ? (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">{t('catalog_team.team.branches')}</span>
              {activeBranches.map((b) => <Checkbox key={b.id} label={b.name} checked={branchIds.includes(b.id)} onChange={(on) => { setBranchIds(toggle(branchIds, b.id, on)); setDirty(true); }} disabled={readOnly} />)}
            </div>
          ) : null}
        </fieldset>

        <fieldset disabled={readOnly} className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">{t('team_ui.section_job')}</legend>
          {isEmployee ? (
            <Field label={t('team_ui.department')} required>{(p) => (
              <Select {...p} value={job.department} onChange={(e) => { setJob({ ...job, department: e.target.value }); setDirty(true); }}>
                <option value="">—</option>
                {DEPARTMENTS.map((d) => <option key={d} value={d}>{t(`team_ui.departments.${d}`)}</option>)}
              </Select>
            )}</Field>
          ) : null}
          <Field label={t('team_ui.employment_type')}>{(p) => (
            <Select {...p} value={job.employment_type} onChange={(e) => { setJob({ ...job, employment_type: e.target.value }); setDirty(true); }}>
              <option value="">—</option>
              {EMPLOYMENT_TYPES.map((d) => <option key={d} value={d}>{t(`team_ui.employment_types.${d}`)}</option>)}
            </Select>
          )}</Field>
          <Field label={t('team_ui.job_phone')}>{(p) => <Input {...p} dir="ltr" type="tel" inputMode="tel" maxLength={20} value={job.job_phone} onChange={(e) => { setJob({ ...job, job_phone: e.target.value }); setDirty(true); }} />}</Field>
          <Field label={t('team_ui.job_email')}>{(p) => <Input {...p} dir="ltr" type="email" maxLength={254} value={job.job_email} onChange={(e) => { setJob({ ...job, job_email: e.target.value }); setDirty(true); }} />}</Field>
          <Field label={t('team_ui.hire_date')}>{(p) => <Input {...p} dir="ltr" type="date" value={job.hire_date} onChange={(e) => { setJob({ ...job, hire_date: e.target.value }); setDirty(true); }} />}</Field>
        </fieldset>

        {!isEmployee ? <fieldset disabled={readOnly} className="flex flex-col gap-2">
          <legend className="mb-1 font-semibold">{t('catalog_team.team.services_performed')}</legend>
          <p className="text-xs text-ink-muted">{t('catalog_team.team.services_hint')}</p>
          {services.isLoading ? <LoadingState rows={2} /> : services.error ? <ErrorState error={services.error} onRetry={() => services.refetch()} /> : !services.data ? null : !services.data.length ? (
            <p className="text-sm text-ink-muted">{t('catalog_ui.no_services')}</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {services.data.filter((s) => !s.archived_at || serviceIds.includes(s.id)).map((s) => (
                <Checkbox key={s.id} label={pick(s.name_ar, s.name_en)} checked={serviceIds.includes(s.id)} onChange={(on) => { setServiceIds(toggle(serviceIds, s.id, on)); setDirty(true); }} disabled={readOnly} />
              ))}
            </div>
          )}
        </fieldset> : null}

        {!isNew ? (
          <section className="flex flex-col gap-2">
            <h3 className="inline-flex items-center gap-2 font-semibold"><KeyRound className="size-4 text-brand" aria-hidden />{t('catalog_team.team.login')}</h3>
            {member ? (
              <p className="text-sm">
                <span className="font-medium">{member.user?.display_name ?? '—'}</span>
                <span className="ms-2 text-ink-muted" dir="ltr">{member.user?.email ?? member.user?.phone ?? ''}</span>
                <Badge className="ms-2">{t(`roles.${member.role}`)}</Badge>
              </p>
            ) : row!.has_login ? <p className="text-sm">{t('team_ui.has_login')}</p> : (
              <div className="flex flex-col items-start gap-2">
                <p className="text-sm text-ink-muted">{t('catalog_team.team.no_login_hint')}</p>
                {onInvite ? <Button size="sm" variant="outline" icon={<UserPlus className="size-4" />} onClick={() => onInvite(row!.id)}>{t('catalog_team.team.invite_login')}</Button> : null}
              </div>
            )}
          </section>
        ) : null}
        {isNew ? <p className="text-xs text-ink-muted">{t('catalog_team.team.after_create_hint')}</p> : null}
      </div>
      <ConfirmDialog open={confirmOff} onClose={() => setConfirmOff(false)} onConfirm={() => setActive(false)} loading={busy} danger
        title={t('catalog_team.team.deactivate_title')} body={t('catalog_team.team.deactivate_body')} confirmLabel={t('team_ui.deactivate')} />
    </Drawer>
  );
}
