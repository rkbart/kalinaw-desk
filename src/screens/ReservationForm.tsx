import { useEffect, useMemo, useState } from 'react';
import { UserPlus, Search } from 'lucide-react';
import { can } from '../lib/auth';
import { formatMoney, parseMoney } from '../lib/money';
import { useDesk } from '../app/Shell';
import { addDays, formatDay, isDay, nightsBetween, today } from '../modules/dates';
import { searchGuests, findByPhone, type Guest } from '../modules/guests/service';
import { listRoomTypes } from '../modules/rooms/service';
import { availability, createReservation, freeRooms, quote, SOURCES, sourceLabels, updateReservation, type Source, type Stay } from '../modules/stays/service';
import { PAYMENT_METHODS, methodLabels, type PaymentMethod } from '../modules/folio/service';
import { Button, Dialog, Field, FormError, Select, TextArea, useAction, useLoad } from '../ui/kit';

export type ReservationPrefill = { checkIn?: string; roomTypeId?: string; roomId?: string; stay?: Stay };

export function ReservationDialog({ prefill, onClose, onCreated }: { prefill: ReservationPrefill | null; onClose: () => void; onCreated: (id: string) => void }) {
  return (
    <Dialog open={!!prefill} onClose={onClose} title={prefill?.stay ? `Change reservation ${prefill.stay.number}` : 'New reservation'} wide>
      {prefill && <ReservationForm prefill={prefill} onDone={(id) => (prefill.stay ? onClose() : onCreated(id))} onCancel={onClose} />}
    </Dialog>
  );
}

function ReservationForm({ prefill, onDone, onCancel }: { prefill: ReservationPrefill; onDone: (id: string) => void; onCancel: () => void }) {
  const { user } = useDesk();
  const editing = prefill.stay;
  const start = prefill.checkIn && prefill.checkIn >= today() ? prefill.checkIn : today();
  const [checkIn, setCheckIn] = useState(editing?.check_in ?? start);
  const [checkOut, setCheckOut] = useState(editing?.check_out ?? addDays(start, 1));
  const [adults, setAdults] = useState(editing?.adults ?? 2);
  const [children, setChildren] = useState(editing?.children ?? 0);
  const [roomTypeId, setRoomTypeId] = useState(editing?.room_type_id ?? prefill.roomTypeId ?? '');
  const [roomId, setRoomId] = useState(editing?.room_id ?? prefill.roomId ?? '');
  const [source, setSource] = useState<Source>(editing?.source ?? 'walk_in');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [override, setOverride] = useState(editing?.rate_override_minor != null);
  const [overrideRate, setOverrideRate] = useState(editing?.rate_override_minor != null ? String(editing.rate_override_minor / 100) : '');
  const [overrideReason, setOverrideReason] = useState(editing?.rate_override_reason ?? '');
  const [guest, setGuest] = useState<Pick<Guest, 'id' | 'name' | 'phone'> | null>(editing ? { id: editing.customer_id, name: editing.guest_name, phone: editing.guest_phone } : null);
  const [newGuest, setNewGuest] = useState({ name: '', phone: '', email: '' });
  const [deposit, setDeposit] = useState({ amount: '', method: 'cash' as PaymentMethod, reference: '' });
  const { run, busy, error, fields } = useAction();

  const datesOk = isDay(checkIn) && isDay(checkOut) && checkOut > checkIn;
  const nights = datesOk ? nightsBetween(checkIn, checkOut) : 0;
  const types = useLoad(() => listRoomTypes(), []);
  const avail = useLoad(() => (datesOk ? availability(checkIn, checkOut, editing?.id) : Promise.resolve([])), [checkIn, checkOut]);
  const rooms = useLoad(() => (datesOk && roomTypeId ? freeRooms(roomTypeId, checkIn, checkOut, editing?.id) : Promise.resolve([])), [roomTypeId, checkIn, checkOut]);
  const overrideMinor = override ? parseMoney(overrideRate) : null;
  const q = useLoad(() => (datesOk && roomTypeId ? quote(roomTypeId, checkIn, checkOut, overrideMinor) : Promise.resolve(null)), [roomTypeId, checkIn, checkOut, overrideMinor]);

  // Keep the chosen room valid when dates or type change.
  useEffect(() => {
    if (roomId && rooms.data && !rooms.data.some((r) => r.id === roomId)) setRoomId('');
  }, [rooms.data, roomId]);

  const submit = () =>
    run(async () => {
      const base = {
        roomTypeId, roomId: roomId || null, checkIn, checkOut, adults, children, source, notes,
        rateOverride: override ? overrideMinor ?? -1 : null, rateOverrideReason: overrideReason,
      };
      if (editing) {
        await updateReservation(editing.id, editing.version, base);
        onDone(editing.id);
        return;
      }
      const depositMinor = deposit.amount ? parseMoney(deposit.amount) : null;
      if (deposit.amount && depositMinor == null) throw new Error('Enter the deposit as an amount, e.g. 1,500');
      const id = await createReservation({
        ...base,
        guestId: guest?.id,
        newGuest: guest ? undefined : newGuest,
        deposit: depositMinor ? { method: deposit.method, amount: depositMinor, reference: deposit.reference, isDeposit: true } : null,
      });
      onDone(id);
    }, editing ? 'Reservation updated' : 'Reservation saved');

  return (
    <form onSubmit={(e) => (e.preventDefault(), void submit())} className="space-y-5">
      {!editing && <GuestPicker guest={guest} setGuest={setGuest} newGuest={newGuest} setNewGuest={setNewGuest} error={fields.guest || fields.name || fields.phone} />}
      {editing && <p><span className="text-tide">Guest:</span> <strong>{editing.guest_name}</strong></p>}

      <fieldset className="grid grid-cols-4 gap-3">
        <legend className="sr-only">Dates and guests</legend>
        <Field label="Arrival" type="date" value={checkIn} min={editing?.status === 'reserved' ? addDays(today(), -1) : undefined} required
          onChange={(e) => { setCheckIn(e.target.value); if (e.target.value >= checkOut) setCheckOut(addDays(e.target.value, 1)); }} error={fields.checkIn} />
        <Field label="Departure" type="date" value={checkOut} min={isDay(checkIn) ? addDays(checkIn, 1) : undefined} required
          onChange={(e) => setCheckOut(e.target.value)} error={fields.checkOut} hint={nights ? `${nights} ${nights === 1 ? 'night' : 'nights'}` : undefined} />
        <Field label="Adults" type="number" min={1} max={20} value={adults} onChange={(e) => setAdults(Number(e.target.value))} error={fields.adults || fields.guests} />
        <Field label="Children" type="number" min={0} max={20} value={children} onChange={(e) => setChildren(Number(e.target.value))} error={fields.children} />
      </fieldset>

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Room type</legend>
        {fields.roomTypeId && <p role="alert" className="mb-2 text-sm text-danger">{fields.roomTypeId}</p>}
        <div className="grid grid-cols-2 gap-2">
          {types.data?.map((t) => {
            const a = avail.data?.find((x) => x.room_type_id === t.id);
            const free = a ? Math.max(0, a.free) : null;
            const tooSmall = adults + children > t.max_guests;
            const disabled = free === 0;
            return (
              <label key={t.id} className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 has-[:checked]:border-ink has-[:checked]:bg-pearl ${disabled ? 'cursor-not-allowed border-shallows opacity-60' : 'border-edge'}`}>
                <input type="radio" name="roomType" value={t.id} checked={roomTypeId === t.id} disabled={disabled} onChange={() => setRoomTypeId(t.id)} className="mt-1 accent-ink" />
                <span className="min-w-0 flex-1">
                  <span className="flex justify-between gap-2 font-semibold">
                    {t.name}
                    <span className={`text-sm font-normal ${free === 0 ? 'text-danger' : 'text-tide'}`}>{free == null ? '' : free === 0 ? 'Full' : `${free} free`}</span>
                  </span>
                  <span className="block text-sm text-tide">
                    {formatMoney(t.weekday_rate_minor)} weekdays, {formatMoney(t.weekend_rate_minor)} Fri–Sat. Sleeps {t.max_guests}
                    {tooSmall && <span className="text-danger">. Too small for {adults + children}</span>}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <Select label="Room" value={roomId} onChange={(e) => setRoomId(e.target.value)} disabled={!roomTypeId} error={fields.roomId}
          hint="Optional now. You can assign it at check-in.">
          <option value="">Assign later</option>
          {rooms.data?.map((r) => <option key={r.id} value={r.id}>Room {r.number}{r.hk_status === 'dirty' ? ' (needs cleaning)' : ''}</option>)}
        </Select>
        <Select label="Booked via" value={source} onChange={(e) => setSource(e.target.value as Source)} error={fields.source}>
          {SOURCES.map((s) => <option key={s} value={s}>{sourceLabels[s]}</option>)}
        </Select>
      </div>

      {q.data && (
        <div className="rounded-md bg-pearl px-4 py-3">
          <div className="flex items-baseline justify-between">
            <span className="font-medium">{nights} {nights === 1 ? 'night' : 'nights'}</span>
            <span className="font-serif text-2xl">{formatMoney(q.data.total)}</span>
          </div>
          <p className="mt-1 text-sm text-tide">{q.data.nights.map((n) => `${formatDay(n.night)} ${formatMoney(n.rate)}`).join(', ')}</p>
        </div>
      )}

      {can(user.role, 'stays.rate_override') && (
        <div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} className="size-4 accent-ink" /> Use a different nightly rate
          </label>
          {override && (
            <div className="mt-2 grid grid-cols-[180px_1fr] gap-3">
              <Field label="Rate per night" inputMode="decimal" value={overrideRate} onChange={(e) => setOverrideRate(e.target.value)} error={fields.rateOverride} placeholder="2,500" />
              <Field label="Reason" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} error={fields.rateOverrideReason} placeholder="Repeat guest, corporate rate…" />
            </div>
          )}
        </div>
      )}

      {!editing && (
        <fieldset className="grid grid-cols-[180px_180px_1fr] gap-3">
          <legend className="mb-1.5 text-sm font-medium">Deposit (optional)</legend>
          <Field label="Amount" inputMode="decimal" value={deposit.amount} onChange={(e) => setDeposit({ ...deposit, amount: e.target.value })} error={fields.amount} placeholder="0.00" />
          <Select label="Paid by" value={deposit.method} onChange={(e) => setDeposit({ ...deposit, method: e.target.value as PaymentMethod })}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{methodLabels[m]}</option>)}
          </Select>
          <Field label="Reference" value={deposit.reference} onChange={(e) => setDeposit({ ...deposit, reference: e.target.value })} error={fields.reference}
            hint={deposit.method === 'cash' ? undefined : 'Approval or reference number, never a full card number'} />
        </fieldset>
      )}

      <TextArea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Late arrival, anniversary, ground floor please…" rows={2} />

      <FormError error={error} />
      <div className="flex justify-end gap-2 border-t border-shallows pt-4">
        <Button onClick={onCancel}>Cancel</Button>
        <Button tone="primary" type="submit" disabled={busy || !roomTypeId}>{editing ? 'Save changes' : 'Reserve'}</Button>
      </div>
    </form>
  );
}

function GuestPicker({ guest, setGuest, newGuest, setNewGuest, error }: {
  guest: Pick<Guest, 'id' | 'name' | 'phone'> | null;
  setGuest: (g: Pick<Guest, 'id' | 'name' | 'phone'> | null) => void;
  newGuest: { name: string; phone: string; email: string };
  setNewGuest: (g: { name: string; phone: string; email: string }) => void;
  error?: string;
}) {
  const [mode, setMode] = useState<'find' | 'new'>('find');
  const [term, setTerm] = useState('');
  const results = useLoad(() => (term.trim().length >= 2 ? searchGuests(term, 6) : Promise.resolve([])), [term]);
  const dupes = useLoad(() => (mode === 'new' && newGuest.phone ? findByPhone(newGuest.phone) : Promise.resolve([])), [mode, newGuest.phone]);
  const dupe = useMemo(() => dupes.data?.[0], [dupes.data]);

  if (guest)
    return (
      <div className="flex items-center justify-between rounded-md border border-edge bg-pane px-3 py-2">
        <span><span className="text-tide">Guest:</span> <strong>{guest.name}</strong>{guest.phone && <span className="text-tide">, {guest.phone}</span>}</span>
        <Button size="sm" tone="plain" onClick={() => setGuest(null)}>Change</Button>
      </div>
    );

  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Guest</legend>
      <div className="mb-2 flex gap-1" role="tablist">
        <Button size="sm" tone={mode === 'find' ? 'quiet' : 'plain'} role="tab" aria-selected={mode === 'find'} onClick={() => setMode('find')}><Search size={15} aria-hidden /> Returning guest</Button>
        <Button size="sm" tone={mode === 'new' ? 'quiet' : 'plain'} role="tab" aria-selected={mode === 'new'} onClick={() => setMode('new')}><UserPlus size={15} aria-hidden /> New guest</Button>
      </div>
      {mode === 'find' ? (
        <div>
          <Field label="Name, phone or email" value={term} onChange={(e) => setTerm(e.target.value)} autoFocus error={error} placeholder="Type at least 2 letters" />
          {results.data && results.data.length > 0 && (
            <ul className="mt-1 max-h-48 divide-y divide-shallows overflow-auto rounded-md border border-shallows bg-pane">
              {results.data.map((g) => (
                <li key={g.id}>
                  <button type="button" onClick={() => setGuest(g)} className="flex w-full justify-between px-3 py-2 text-left hover:bg-pearl">
                    <span className="font-medium">{g.name}</span>
                    <span className="text-sm text-tide">{g.phone ?? g.email ?? ''}{g.stays ? `, ${g.stays} ${g.stays === 1 ? 'stay' : 'stays'}` : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {term.trim().length >= 2 && results.data?.length === 0 && (
            <p className="mt-1 text-sm text-tide">No guest found. <button type="button" className="font-medium text-ink underline" onClick={() => (setMode('new'), setNewGuest({ ...newGuest, name: term }))}>Add “{term}” as a new guest</button></p>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          <Field label="Full name" value={newGuest.name} onChange={(e) => setNewGuest({ ...newGuest, name: e.target.value })} autoFocus required error={error} autoComplete="off" />
          <Field label="Mobile" type="tel" value={newGuest.phone} onChange={(e) => setNewGuest({ ...newGuest, phone: e.target.value })} placeholder="0917 123 4567" />
          <Field label="Email" type="email" value={newGuest.email} onChange={(e) => setNewGuest({ ...newGuest, email: e.target.value })} />
          {dupe && (
            <p className="col-span-3 text-sm text-dirty">
              {dupe.name} already has this number.{' '}
              <button type="button" className="font-semibold underline" onClick={() => setGuest(dupe)}>Use {dupe.name}</button>
            </p>
          )}
        </div>
      )}
    </fieldset>
  );
}
