'use client';

import { useMemo, useState } from 'react';
import { DateTime } from 'luxon';
import { Armchair, ChevronLeft, ChevronRight, Package, Plug, Plus, Trash2, X } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { UNITS, convertUnits, unitsCompatible, type Unit } from '@/shared/units';
import { api, ApiError, newIdempotencyKey } from '../api';
import { useApiQuery, useErrorMessage } from '../hooks';
import { Button, IconButton } from '../components/button';
import { Field, Input, Select } from '../components/form';
import { Alert, Badge, EmptyState, ErrorState, LoadingState } from '../components/feedback';
import { Card, Tabs } from '../components/layout';
import { Dialog } from '../components/overlay';
import { useToast } from '../components/toast';
import { cx } from '../components/cx';
import { useAccess } from '../shell/access-context';
import { parseNum, useFmt } from './common';

/**
 * Task M5 — «مستهلكات المقاعد». A table of the branch's seats (rows) by the hours of the
 * day (columns). Each cell shows what was used at that seat in that hour: devices
 * assigned for a time window and products issued from stock, and by whom. «إضافة»
 * opens a popup with two tabs — devices (type, count, window) and products (item,
 * quantity, unit, cost).
 */

type Usage = {
  id: string; seat_id: string; kind: 'device' | 'product'; status: 'active' | 'cancelled'; start: string; end: string;
  device_name: string | null; item_name: string | null; quantity: number | null; unit: string | null; total_cost_minor: number | null;
  staff_id: string | null; staff_name: string | null; staff_name_en: string | null; note: string | null;
};
type Seat = { id: string; name: string; station: string | null; totals: { products_cost_minor: number | null; products: number; devices: number } };
type DeviceType = { id: string; name_ar: string | null; name_en: string | null; units: Array<{ id: string; name: string }> };
type Item = { id: string; name: string; unit: Unit; on_hand: number; avg_cost_minor: number | null };
type Staff = { id: string; display_name: string; display_name_en: string | null; staff_kind: string };
type Day = {
  branch: { id: string; name: string; timezone: string }; date: string; hours: { opens: string; closes: string } | null;
  seats: Seat[]; device_types: DeviceType[]; items: Item[]; staff: Staff[]; usages: Usage[]; can_see_costs: boolean;
};
type Prefill = { seat_id: string; start: string; end: string };

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export function SeatsTab() {
  const { t, pick } = useI18n();
  const access = useAccess();
  const { money, qty } = useFmt();
  const today = DateTime.now().setZone(access.timezone).toISODate()!;
  const [date, setDate] = useState(today);
  const q = useApiQuery<Day>(['seat-usage', date], access.api(`/seat-usage?date=${date}`));
  const canManage = access.can('inventory.manage');
  const [adding, setAdding] = useState<Prefill | null>(null);
  const [cancelling, setCancelling] = useState<Usage | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);

  const shift = (days: number) => setDate(DateTime.fromISO(date).plus({ days }).toISODate()!);
  const d = q.data;
  const hours = d?.hours ?? { opens: '09:00', closes: '21:00' };
  const cols = useMemo(() => {
    const out: string[] = [];
    for (let m = Math.floor(toMin(hours.opens) / 60) * 60; m < toMin(hours.closes); m += 60) out.push(toHm(m));
    return out;
  }, [hours.opens, hours.closes]);
  const active = (d?.usages ?? []).filter((u) => u.status === 'active');
  const inCell = (seatId: string, col: string) => active.filter((u) => u.seat_id === seatId && toMin(u.start) < toMin(col) + 60 && toMin(u.end) > toMin(col));
  const staffName = (u: Usage) => (u.staff_name ? pick(u.staff_name, u.staff_name_en) : null);
  const label = (u: Usage) => (u.kind === 'device' ? u.device_name : `${u.item_name} · ${qty(u.quantity ?? 0)} ${t(`commerce.inventory.unit.${u.unit}`)}`);
  const dayTotal = d?.seats.reduce((s, x) => s + (x.totals.products_cost_minor ?? 0), 0) ?? 0;

  return (
    <div className="space-y-4" data-testid="seats-tab">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-heading">{t('seats.title')}</h2>
          <p className="max-w-3xl text-sm text-ink-muted">{t('seats.hint')}</p>
        </div>
        {canManage && d?.seats.length ? (
          <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding({ seat_id: d.seats[0]!.id, start: cols[0] ?? '10:00', end: cols[1] ?? '11:00' })}>{t('seats.add')}</Button>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <IconButton label={t('seats.prev_day')} onClick={() => shift(-1)}><ChevronRight className="size-4 rtl:hidden" /><ChevronLeft className="hidden size-4 rtl:block" /></IconButton>
        <Input type="date" aria-label={t('seats.date')} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-44" dir="ltr" />
        <IconButton label={t('seats.next_day')} onClick={() => shift(1)}><ChevronLeft className="size-4 rtl:hidden" /><ChevronRight className="hidden size-4 rtl:block" /></IconButton>
        {date !== today ? <Button variant="ghost" size="sm" onClick={() => setDate(today)}>{t('seats.today')}</Button> : null}
        {d ? <span className="text-sm text-ink-muted">{d.branch.name}</span> : null}
      </div>

      {q.isLoading ? <LoadingState rows={4} />
        : q.error ? <ErrorState error={q.error} onRetry={q.refetch} />
        : !d ? null
        : !d.seats.length ? <EmptyState icon={<Armchair className="size-6" />} title={t('seats.no_seats')} hint={t('seats.no_seats_hint')} />
        : (
          <>
            {!d.hours ? <Alert tone="info">{t('seats.closed_day')}</Alert> : null}
            {!d.device_types.length ? <Alert tone="info">{t('seats.no_devices')}</Alert> : null}
            <div className="overflow-x-auto rounded-xl border border-line bg-surface">
              <table className="w-full min-w-[720px] border-collapse text-sm" data-testid="seats-grid">
                <caption className="sr-only">{t('seats.grid_caption', { date })}</caption>
                <thead>
                  <tr className="bg-accent-soft/60">
                    <th scope="col" className="sticky start-0 z-10 min-w-44 border-b border-line bg-surface px-3 py-2 text-start font-medium">{t('seats.seat')}</th>
                    {cols.map((c) => <th key={c} scope="col" className="min-w-28 border-b border-s border-line px-2 py-2 text-start font-medium" dir="ltr">{c}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {d.seats.map((s) => (
                    <tr key={s.id} data-testid={`seat-row-${s.name}`}>
                      <th scope="row" className="sticky start-0 z-10 border-b border-line bg-surface px-3 py-2 text-start align-top font-normal">
                        <span className="block font-medium text-heading">{s.name}</span>
                        {s.station ? <span className="block text-xs text-ink-muted">{t('seats.station', { name: s.station })}</span> : null}
                        <span className="mt-1 flex flex-wrap gap-1 text-xs">
                          <Badge tone="info">{t('seats.n_devices', { n: s.totals.devices })}</Badge>
                          <Badge tone="neutral">{t('seats.n_products', { n: s.totals.products })}</Badge>
                          {s.totals.products_cost_minor !== null ? <Badge tone="neutral">{money(s.totals.products_cost_minor)}</Badge> : null}
                        </span>
                      </th>
                      {cols.map((c) => {
                        const us = inCell(s.id, c);
                        return (
                          <td key={c} className="border-b border-s border-line p-1 align-top" data-testid={`seat-cell-${s.name}-${c}`}>
                            <div className="flex min-h-14 flex-col gap-1">
                              {us.map((u) => (
                                <span key={u.id} title={`${u.start}–${u.end}${staffName(u) ? ` · ${staffName(u)}` : ''}`}
                                  className={cx('inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs',
                                    u.kind === 'device' ? 'border-info/30 bg-info-bg text-info' : 'border-line-strong bg-accent-soft text-heading')}>
                                  {u.kind === 'device' ? <Plug className="size-3 shrink-0" aria-hidden /> : <Package className="size-3 shrink-0" aria-hidden />}
                                  <span className="truncate">{label(u)}</span>
                                </span>
                              ))}
                              {canManage ? (
                                <button type="button" onClick={() => setAdding({ seat_id: s.id, start: c, end: toHm(Math.min(toMin(c) + 60, 23 * 60 + 59)) })}
                                  className="mt-auto inline-flex items-center justify-center rounded-md border border-dashed border-line py-0.5 text-ink-muted opacity-60 hover:opacity-100 focus-visible:opacity-100"
                                  aria-label={t('seats.add_at', { seat: s.name, time: c })}>
                                  <Plus className="size-3.5" aria-hidden />
                                </button>
                              ) : null}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-heading">{t('seats.list_title')}</h3>
                <div className="flex items-center gap-3 text-sm">
                  {d.can_see_costs ? <span>{t('seats.day_cost')}: <strong>{money(dayTotal)}</strong></span> : null}
                  <label className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} />{t('seats.show_cancelled')}
                  </label>
                </div>
              </div>
              {!d.usages.length ? <p className="text-sm text-ink-muted">{t('seats.empty_day')}</p> : (
                <ul className="divide-y divide-line" data-testid="seat-usages">
                  {d.usages.filter((u) => showCancelled || u.status === 'active').map((u) => (
                    <li key={u.id} className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm', u.status === 'cancelled' && 'text-ink-muted line-through')}>
                      {u.kind === 'device' ? <Plug className="size-4 text-info" aria-hidden /> : <Package className="size-4" aria-hidden />}
                      <span className="font-medium">{label(u)}</span>
                      <span className="text-ink-muted">{d.seats.find((s) => s.id === u.seat_id)?.name}</span>
                      <span dir="ltr" className="text-ink-muted">{u.start}–{u.end}</span>
                      {staffName(u) ? <span className="text-ink-muted">{t('seats.by', { name: staffName(u)! })}</span> : null}
                      {u.kind === 'product' && u.total_cost_minor !== null ? <span>{money(u.total_cost_minor)}</span> : null}
                      {u.status === 'cancelled' ? <Badge tone="danger">{t('seats.cancelled')}</Badge> : null}
                      {canManage && u.status === 'active' ? (
                        <Button variant="ghost" size="sm" className="ms-auto" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setCancelling(u)}>
                          {u.kind === 'device' ? t('seats.release') : t('seats.return')}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}

      {adding && d ? <AddDialog day={d} prefill={adding} onClose={() => setAdding(null)} onDone={() => { setAdding(null); q.refetch(); }} /> : null}
      {cancelling ? <CancelDialog usage={cancelling} onClose={() => setCancelling(null)} onDone={() => { setCancelling(null); q.refetch(); }} /> : null}
    </div>
  );
}

type DeviceLine = { resource_type_id: string; count: string };
type ProductLine = { inventory_item_id: string; quantity: string; unit: Unit };

function AddDialog({ day, prefill, onClose, onDone }: { day: Day; prefill: Prefill; onClose: () => void; onDone: () => void }) {
  const { t, pick } = useI18n();
  const access = useAccess();
  const toast = useToast();
  const msg = useErrorMessage();
  const { money, qty } = useFmt();
  const [key] = useState(newIdempotencyKey);
  const [tab, setTab] = useState<'devices' | 'products'>(day.device_types.length ? 'devices' : 'products');
  const [seat, setSeat] = useState(prefill.seat_id);
  const [start, setStart] = useState(prefill.start);
  const [end, setEnd] = useState(prefill.end);
  const [staff, setStaff] = useState('');
  const [note, setNote] = useState('');
  const [devices, setDevices] = useState<DeviceLine[]>(day.device_types.length ? [{ resource_type_id: day.device_types[0]!.id, count: '1' }] : []);
  const [products, setProducts] = useState<ProductLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const itemOf = (id: string) => day.items.find((i) => i.id === id);
  const lineCost = (l: ProductLine) => {
    const it = itemOf(l.inventory_item_id);
    const n = parseNum(l.quantity);
    if (!it || it.avg_cost_minor === null || n === null || n <= 0) return null;
    const base = convertUnits(n, l.unit, it.unit);
    return base === null ? null : Math.round(base * it.avg_cost_minor);
  };
  const validDevices = devices.filter((l) => l.resource_type_id && (parseNum(l.count) ?? 0) >= 1);
  const validProducts = products.filter((l) => l.inventory_item_id && (parseNum(l.quantity) ?? 0) > 0);
  const total = validProducts.reduce((s, l) => s + (lineCost(l) ?? 0), 0);
  const windowOk = toMin(end) > toMin(start);

  const submit = async () => {
    setErr(null);
    if (!windowOk) { setErr(t('errors.invalid_window')); return; }
    if (!validDevices.length && !validProducts.length) { setErr(t('errors.nothing_to_add')); return; }
    setBusy(true);
    try {
      await api(access.api('/seat-usage'), { idempotencyKey: key, body: {
        seat_id: seat, date: day.date, start, end, staff_id: staff || null, note: note.trim() || null,
        ...(validDevices.length ? { devices: validDevices.map((l) => ({ resource_type_id: l.resource_type_id, count: parseNum(l.count)! })) } : {}),
        ...(validProducts.length ? { products: validProducts.map((l) => ({ inventory_item_id: l.inventory_item_id, quantity: parseNum(l.quantity)!, unit: l.unit })) } : {}),
      } });
      toast({ tone: 'ok', text: t('seats.added') });
      onDone();
    } catch (e) {
      setErr(e instanceof ApiError && e.code === 'device_unavailable' ? t('seats.device_unavailable', { free: String((e.details as { free?: number } | undefined)?.free ?? 0) }) : msg(e));
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onClose={onClose} title={t('seats.add_title')} footer={<>
      <Button variant="secondary" onClick={onClose}>{t('actions.cancel')}</Button>
      <Button onClick={submit} loading={busy} disabled={busy}>{t('seats.save')}</Button>
    </>}>
      <div className="max-h-[65vh] space-y-3 overflow-y-auto pe-1">
        <Field label={t('seats.seat')} required>{(p) => (
          <Select {...p} value={seat} onChange={(e) => setSeat(e.target.value)}>{day.seats.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>
        )}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('seats.from')} required>{(p) => <Input {...p} type="time" dir="ltr" value={start} onChange={(e) => setStart(e.target.value)} />}</Field>
          <Field label={t('seats.to')} required error={windowOk ? null : t('errors.invalid_window')}>{(p) => <Input {...p} type="time" dir="ltr" value={end} onChange={(e) => setEnd(e.target.value)} />}</Field>
        </div>
        <Field label={t('seats.used_by')}>{(p) => (
          <Select {...p} value={staff} onChange={(e) => setStaff(e.target.value)}>
            <option value="">{t('seats.nobody')}</option>
            {day.staff.map((s) => <option key={s.id} value={s.id}>{pick(s.display_name, s.display_name_en)}</option>)}
          </Select>
        )}</Field>

        <Tabs value={tab} onChange={setTab} items={[
          { value: 'devices', label: t('seats.tab_devices'), count: validDevices.length || undefined },
          { value: 'products', label: t('seats.tab_products'), count: validProducts.length || undefined },
        ]} />

        {tab === 'devices' ? (
          <section aria-label={t('seats.tab_devices')} className="space-y-2">
            {!day.device_types.length ? <p className="text-sm text-ink-muted">{t('seats.no_devices')}</p> : null}
            {devices.map((l, i) => {
              const type = day.device_types.find((x) => x.id === l.resource_type_id);
              return (
                <div key={i} className="flex items-end gap-2">
                  <Field className="flex-1" label={t('seats.device_type')}>{(p) => (
                    <Select {...p} value={l.resource_type_id} onChange={(e) => setDevices(devices.map((x, j) => (j === i ? { ...x, resource_type_id: e.target.value } : x)))}>
                      {day.device_types.map((d) => <option key={d.id} value={d.id} disabled={devices.some((x, j) => j !== i && x.resource_type_id === d.id)}>{pick(d.name_ar, d.name_en)} ({t('seats.units_n', { n: d.units.length })})</option>)}
                    </Select>
                  )}</Field>
                  <Field className="w-24" label={t('seats.count')}>{(p) => (
                    <Input {...p} type="number" min={1} max={type?.units.length ?? 10} inputMode="numeric" dir="ltr" value={l.count}
                      onChange={(e) => setDevices(devices.map((x, j) => (j === i ? { ...x, count: e.target.value } : x)))} />
                  )}</Field>
                  <IconButton label={t('seats.remove_line')} onClick={() => setDevices(devices.filter((_, j) => j !== i))}><X className="size-4" /></IconButton>
                </div>
              );
            })}
            {day.device_types.length > devices.length ? (
              <Button variant="outline" size="sm" icon={<Plus className="size-4" aria-hidden />}
                onClick={() => setDevices([...devices, { resource_type_id: day.device_types.find((d) => !devices.some((x) => x.resource_type_id === d.id))!.id, count: '1' }])}>
                {t('seats.add_device')}
              </Button>
            ) : null}
            <p className="text-xs text-ink-muted">{t('seats.devices_hint')}</p>
          </section>
        ) : (
          <section aria-label={t('seats.tab_products')} className="space-y-2">
            {!day.items.length ? <p className="text-sm text-ink-muted">{t('seats.no_items')}</p> : null}
            {products.map((l, i) => {
              const it = itemOf(l.inventory_item_id);
              const cost = lineCost(l);
              return (
                <div key={i} className="rounded-lg border border-line p-2">
                  <div className="flex items-end gap-2">
                    <Field className="flex-1" label={t('seats.product')}>{(p) => (
                      <Select {...p} value={l.inventory_item_id} onChange={(e) => {
                        const nx = itemOf(e.target.value);
                        setProducts(products.map((x, j) => (j === i ? { ...x, inventory_item_id: e.target.value, unit: nx?.unit ?? x.unit } : x)));
                      }}>
                        {day.items.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </Select>
                    )}</Field>
                    <IconButton label={t('seats.remove_line')} onClick={() => setProducts(products.filter((_, j) => j !== i))}><X className="size-4" /></IconButton>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Field label={t('seats.quantity')}>{(p) => (
                      <Input {...p} inputMode="decimal" dir="ltr" value={l.quantity} onChange={(e) => setProducts(products.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
                    )}</Field>
                    <Field label={t('seats.unit')}>{(p) => (
                      <Select {...p} value={l.unit} onChange={(e) => setProducts(products.map((x, j) => (j === i ? { ...x, unit: e.target.value as Unit } : x)))}>
                        {UNITS.filter((u) => !it || unitsCompatible(u, it.unit)).map((u) => <option key={u} value={u}>{t(`commerce.inventory.unit.${u}`)}</option>)}
                      </Select>
                    )}</Field>
                  </div>
                  {it ? (
                    <p className="mt-1 text-xs text-ink-muted">
                      {t('seats.in_stock', { n: qty(it.on_hand), unit: t(`commerce.inventory.unit.${it.unit}`) })}
                      {cost !== null ? <> · {t('seats.est_cost')}: <strong className="text-ink">{money(cost)}</strong></> : null}
                    </p>
                  ) : null}
                </div>
              );
            })}
            {day.items.length ? (
              <Button variant="outline" size="sm" icon={<Plus className="size-4" aria-hidden />}
                onClick={() => setProducts([...products, { inventory_item_id: day.items[0]!.id, quantity: '', unit: day.items[0]!.unit }])}>
                {t('seats.add_product')}
              </Button>
            ) : null}
            <p className="text-xs text-ink-muted">{t('seats.products_hint')}</p>
          </section>
        )}

        <Field label={t('seats.note')}>{(p) => <Input {...p} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <div className="rounded-lg bg-accent-soft px-3 py-2 text-sm" data-testid="seat-add-summary">
          {t('seats.summary', { devices: validDevices.reduce((s, l) => s + (parseNum(l.count) ?? 0), 0), products: validProducts.length })}
          {day.can_see_costs && validProducts.length ? <> · {t('seats.est_cost')}: <strong>{money(total)}</strong></> : null}
        </div>
        {err ? <Alert tone="danger">{err}</Alert> : null}
      </div>
    </Dialog>
  );
}

function CancelDialog({ usage, onClose, onDone }: { usage: Usage; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const access = useAccess();
  const toast = useToast();
  const msg = useErrorMessage();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try {
      await api(access.api(`/seat-usage/${usage.id}/cancel`), { body: { reason: reason.trim() } });
      toast({ tone: 'ok', text: usage.kind === 'device' ? t('seats.released') : t('seats.returned') });
      onDone();
    } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={usage.kind === 'device' ? t('seats.release_title') : t('seats.return_title')} footer={<>
      <Button variant="secondary" onClick={onClose}>{t('actions.cancel')}</Button>
      <Button variant="danger" onClick={go} loading={busy} disabled={busy || reason.trim().length < 3}>{usage.kind === 'device' ? t('seats.release') : t('seats.return')}</Button>
    </>}>
      <p className="mb-3 text-ink-muted">{usage.kind === 'device' ? t('seats.release_body') : t('seats.return_body')}</p>
      <Field label={t('seats.reason')} required hint={t('seats.reason_hint')}>{(p) => <Input {...p} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />}</Field>
      {err ? <Alert tone="danger" className="mt-3">{err}</Alert> : null}
    </Dialog>
  );
}
