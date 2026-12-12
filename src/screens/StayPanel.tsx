import { useState } from 'react';
import { ArrowRightLeft, BedDouble, CalendarPlus, LogIn, LogOut, Pencil, Plus, Printer, Undo2, Wallet, X, XCircle, UserX } from 'lucide-react';
import { appConfig } from '../app.config';
import { can } from '../lib/auth';
import { formatMoney, parseMoney } from '../lib/money';
import { useDesk } from '../app/Shell';
import { addDays, formatDay, formatDayLong, formatStamp, nightsBetween, today } from '../modules/dates';
import { getSettings } from '../modules/admin/service';
import { listExtras } from '../modules/rooms/service';
import {
  cancelReservation, changeDeparture, checkIn, checkOut, checkOutPreview, freeRooms, getStay, markNoShow, moveRoom, sourceLabels, type Stay,
} from '../modules/stays/service';
import { getFolio, methodLabels, PAYMENT_METHODS, postExtra, refund, takePayment, voidCharge, voidPayment, type PaymentMethod } from '../modules/folio/service';
import { Button, Dialog, Drawer, Field, FormError, HkChip, LoadError, Loading, Money, PrintPortal, RoomPane, Select, StayChip, useAction, useLoad } from '../ui/kit';
import { ReservationDialog } from './ReservationForm';

type Modal = null | 'checkin' | 'checkout' | 'pay' | 'charge' | 'extend' | 'move' | 'cancel' | 'edit' | 'refund' | { void: 'charge' | 'payment'; id: string; label: string };

export function StayPanel({ stayId, onClose }: { stayId: string | null; onClose: () => void }) {
  return (
    <Drawer open={!!stayId} onClose={onClose} label="Stay details">
      {stayId && <StayDetail id={stayId} onClose={onClose} />}
    </Drawer>
  );
}

function StayDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { user } = useDesk();
  const stay = useLoad(() => getStay(id), [id]);
  const folio = useLoad(() => getFolio(id), [id]);
  const [modal, setModal] = useState<Modal>(null);
  const [printing, setPrinting] = useState(false);
  const noShow = useAction();

  if (stay.error) return <LoadError error={stay.error} />;
  if (!stay.data || !folio.data) return <Loading />;
  const s = stay.data;
  const f = folio.data;
  const nights = nightsBetween(s.check_in, s.check_out);
  const may = (p: string) => can(user.role, p);
  const close = () => setModal(null);

  return (
    <div className="flex h-full flex-col">
      <header className="border-b border-shallows bg-pane px-6 pt-5 pb-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm text-tide">
              <span className="tabular-nums">{s.number}</span>
              <StayChip status={s.status} />
            </div>
            <h2 className="mt-1 truncate font-serif text-[30px] leading-tight">{s.guest_name}</h2>
            {s.guest_phone && <p className="text-tide">{s.guest_phone}</p>}
          </div>
          <button onClick={onClose} aria-label="Close stay details" className="rounded p-1.5 text-tide hover:bg-pearl"><X size={22} /></button>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-auto px-6 py-5">
        <section aria-label="Stay" className="flex gap-5">
          <div className="flex flex-col items-center gap-1.5">
            <RoomPane number={s.room_number} size="lg" />
            {s.room_hk && <HkChip status={s.room_hk} />}
          </div>
          <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-2 text-[15px]">
            <Fact label="Arrives">{formatDay(s.check_in)}</Fact>
            <Fact label="Leaves">{formatDay(s.check_out)}</Fact>
            <Fact label="Room type">{s.type_name}</Fact>
            <Fact label="Nights">{nights}</Fact>
            <Fact label="Guests">{s.adults} {s.adults === 1 ? 'adult' : 'adults'}{s.children ? `, ${s.children} ${s.children === 1 ? 'child' : 'children'}` : ''}</Fact>
            <Fact label="Booked via">{sourceLabels[s.source]}</Fact>
            {s.rate_override_minor != null && <Fact label="Special rate" wide>{formatMoney(s.rate_override_minor)} a night: {s.rate_override_reason}</Fact>}
            {s.notes && <Fact label="Notes" wide>{s.notes}</Fact>}
            {s.cancel_reason && <Fact label="Cancelled because" wide>{s.cancel_reason}</Fact>}
            {s.checked_in_at && <Fact label="Checked in">{formatStamp(s.checked_in_at)}</Fact>}
            {s.checked_out_at && <Fact label="Checked out">{formatStamp(s.checked_out_at)}</Fact>}
          </dl>
        </section>

        <section aria-label="Actions" className="flex flex-wrap gap-2">
          {s.status === 'reserved' && may('stays.checkin') && (
            <Button tone="primary" onClick={() => setModal('checkin')}><LogIn size={17} aria-hidden /> Check in</Button>
          )}
          {s.status === 'checked_in' && may('stays.checkout') && (
            <Button tone="primary" onClick={() => setModal('checkout')}><LogOut size={17} aria-hidden /> Check out</Button>
          )}
          {s.status === 'reserved' && may('stays.update') && <Button onClick={() => setModal('edit')}><Pencil size={16} aria-hidden /> Change</Button>}
          {s.status === 'checked_in' && may('stays.update') && <Button onClick={() => setModal('extend')}><CalendarPlus size={16} aria-hidden /> Extend or shorten</Button>}
          {['reserved', 'checked_in'].includes(s.status) && may('stays.update') && (
            <Button onClick={() => setModal('move')}><ArrowRightLeft size={16} aria-hidden /> {s.room_id ? 'Change room' : 'Assign room'}</Button>
          )}
          {s.status === 'reserved' && may('stays.cancel') && s.check_in <= today() && (
            <Button disabled={noShow.busy} onClick={() => noShow.run(() => markNoShow(s.id, s.version), 'Marked as no-show')}><UserX size={16} aria-hidden /> No-show</Button>
          )}
          {s.status === 'reserved' && may('stays.cancel') && (
            <Button tone="danger" onClick={() => setModal('cancel')}><XCircle size={16} aria-hidden /> Cancel booking</Button>
          )}
        </section>
        <FormError error={noShow.error} />

        <section aria-label="Bill" className="rounded-md border border-shallows bg-pane">
          <div className="flex items-center justify-between border-b border-shallows px-4 py-3">
            <h3 className="font-serif text-xl">Bill</h3>
            <div className="flex gap-1.5">
              {['reserved', 'checked_in'].includes(s.status) && may('folio.charge') && (
                <Button size="sm" onClick={() => setModal('charge')}><Plus size={15} aria-hidden /> Add charge</Button>
              )}
              {may('folio.pay') && !['cancelled', 'no_show'].includes(s.status) && (
                <Button size="sm" onClick={() => setModal('pay')}><Wallet size={15} aria-hidden /> Take payment</Button>
              )}
              {may('folio.void') && f.balance < 0 && s.status !== 'reserved' && <Button size="sm" onClick={() => setModal('refund')}><Undo2 size={15} aria-hidden /> Refund</Button>}
              <Button size="sm" tone="plain" onClick={() => setPrinting(true)} title="Print the statement of account"><Printer size={15} aria-hidden /> Print</Button>
            </div>
          </div>

          {f.charges.length === 0 && f.payments.length === 0 ? (
            <p className="px-4 py-5 text-sm text-tide">
              {s.status === 'reserved' ? 'Room nights are added to the bill at check-in.' : 'Nothing on the bill.'}
            </p>
          ) : (
            <table className="w-full text-[14px]">
              <caption className="sr-only">Charges and payments</caption>
              <tbody>
                {f.charges.map((c) => (
                  <tr key={c.id} className={`border-b border-shallows/70 ${c.reversed || c.reverses_id ? 'text-tide' : ''}`}>
                    <td className="py-1.5 pl-4 align-top">
                      <span className={c.reversed ? 'line-through' : ''}>{c.description}{c.qty > 1 ? ` × ${c.qty}` : ''}</span>
                      {c.reason && <span className="block text-xs">Reason: {c.reason}</span>}
                    </td>
                    <td className="py-1.5 text-right align-top"><Money value={c.amount_minor} /></td>
                    <td className="w-16 py-1.5 pr-2 text-right align-top">
                      {may('folio.void') && !c.reversed && !c.reverses_id && (
                        <button className="rounded px-1.5 text-xs text-tide underline hover:text-danger" onClick={() => setModal({ void: 'charge', id: c.id, label: c.description })}>Void</button>
                      )}
                    </td>
                  </tr>
                ))}
                {f.payments.map((p) => (
                  <tr key={p.id} className={`border-b border-shallows/70 ${p.reversed || p.reverses_id ? 'text-tide' : 'text-inhouse'}`}>
                    <td className="py-1.5 pl-4 align-top">
                      <span className={p.reversed ? 'line-through' : ''}>
                        {p.amount_minor < 0 ? (p.reverses_id ? 'Voided payment' : 'Refund') : p.is_deposit ? 'Deposit' : 'Payment'}, {methodLabels[p.method]}
                        {p.reference ? ` (${p.reference})` : ''}
                      </span>
                      <span className="block text-xs text-tide">{formatStamp(p.created_at)}{p.by_name ? `, ${p.by_name}` : ''}{p.reason ? `. ${p.reason}` : ''}</span>
                    </td>
                    <td className="py-1.5 text-right align-top"><Money value={-p.amount_minor} /></td>
                    <td className="w-16 py-1.5 pr-2 text-right align-top">
                      {may('folio.void') && !p.reversed && !p.reverses_id && p.amount_minor > 0 && (
                        <button className="rounded px-1.5 text-xs text-tide underline hover:text-danger" onClick={() => setModal({ void: 'payment', id: p.id, label: `${methodLabels[p.method]} ${formatMoney(p.amount_minor)}` })}>Void</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <dl className="space-y-1 px-4 py-3 text-[15px]">
            <Row label="Charges"><Money value={f.chargesTotal} /></Row>
            {f.tax.ratePercent > 0 && <Row label={`Includes ${appConfig.tax.label} ${f.tax.ratePercent}%`} muted><Money value={f.tax.tax} /></Row>}
            <Row label="Paid"><Money value={f.paid} /></Row>
            <div className="flex items-baseline justify-between border-t border-ink pt-2">
              <dt className="font-semibold">{f.balance > 0 ? 'Balance due' : f.balance < 0 ? (s.status === 'reserved' ? 'Deposit held' : 'Guest is owed') : 'Balance'}</dt>
              <dd className={`font-serif text-[26px] ${f.balance > 0 ? 'text-reef-deep' : ''}`}><Money value={Math.abs(f.balance)} /></dd>
            </div>
          </dl>
        </section>
      </div>

      {modal === 'checkin' && <CheckInDialog stay={s} onClose={close} />}
      {modal === 'checkout' && <CheckOutDialog stay={s} onClose={close} onPay={() => setModal('pay')} />}
      {modal === 'pay' && <PaymentDialog stay={s} balance={f.balance} onClose={close} />}
      {modal === 'refund' && <RefundDialog stay={s} owed={-f.balance} onClose={close} />}
      {modal === 'charge' && <ChargeDialog stay={s} onClose={close} />}
      {modal === 'extend' && <ExtendDialog stay={s} onClose={close} />}
      {modal === 'move' && <MoveDialog stay={s} onClose={close} />}
      {modal === 'cancel' && <CancelDialog stay={s} onClose={close} />}
      {modal === 'edit' && <ReservationDialog prefill={{ stay: s }} onClose={close} onCreated={close} />}
      {modal && typeof modal === 'object' && <VoidDialog target={modal} onClose={close} />}
      {printing && <Statement stay={s} onDone={() => setPrinting(false)} />}
    </div>
  );
}

const Fact = ({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) => (
  <div className={wide ? 'col-span-2' : ''}>
    <dt className="text-sm text-tide">{label}</dt>
    <dd className="font-medium">{children}</dd>
  </div>
);
const Row = ({ label, children, muted }: { label: string; children: React.ReactNode; muted?: boolean }) => (
  <div className={`flex justify-between ${muted ? 'text-sm text-tide' : ''}`}><dt>{label}</dt><dd>{children}</dd></div>
);

// ---------- dialogs ----------

function CheckInDialog({ stay: s, onClose }: { stay: Stay; onClose: () => void }) {
  const rooms = useLoad(() => freeRooms(s.room_type_id, s.check_in, s.check_out, s.id), [s.id]);
  const [roomId, setRoomId] = useState(s.room_id ?? '');
  const [allowDirty, setAllowDirty] = useState(false);
  const { ok, busy, error, fields } = useAction();
  const chosen = rooms.data?.find((r) => r.id === roomId);
  const dirty = chosen?.hk_status === 'dirty';
  return (
    <Dialog open onClose={onClose} title={`Check in ${s.guest_name}`}>
      <p className="mb-4 text-tide">{s.type_name}, {formatDay(s.check_in)} to {formatDay(s.check_out)}. All nights are added to the bill now.</p>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Room</legend>
        {rooms.data?.length === 0 && <p className="text-danger">No {s.type_name} room is free for these nights. Change the room type first.</p>}
        <div className="grid grid-cols-4 gap-2">
          {rooms.data?.map((r) => (
            <label key={r.id} className="flex cursor-pointer flex-col items-center gap-1 rounded-md border border-shallows p-2 has-[:checked]:border-ink has-[:checked]:bg-pearl">
              <input type="radio" name="room" className="sr-only" checked={roomId === r.id} onChange={() => setRoomId(r.id)} />
              <RoomPane number={r.number} />
              <HkChip status={r.hk_status} compact={false} />
            </label>
          ))}
        </div>
        {fields.roomId && <p role="alert" className="mt-2 text-sm text-danger">{fields.roomId}</p>}
      </fieldset>
      {dirty && (
        <label className="mt-3 flex items-start gap-2 rounded-md bg-dirty-tint p-3 text-sm text-dirty">
          <input type="checkbox" className="mt-0.5 size-4" checked={allowDirty} onChange={(e) => setAllowDirty(e.target.checked)} />
          Room {chosen!.number} has not been marked clean. Check in anyway (housekeeping is on the way).
        </label>
      )}
      <div className="mt-4"><FormError error={!fields.roomId ? error : null} /></div>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button tone="primary" disabled={busy || !roomId || (dirty && !allowDirty)} onClick={async () => {
          if (await ok(() => checkIn(s.id, s.version, roomId, { allowUncleanRoom: allowDirty }), `${s.guest_name} checked in to room ${chosen?.number}`)) onClose();
        }}>Check in</Button>
      </div>
    </Dialog>
  );
}

function CheckOutDialog({ stay: s, onClose, onPay }: { stay: Stay; onClose: () => void; onPay: () => void }) {
  const { user } = useDesk();
  const preview = useLoad(() => checkOutPreview(s.id), [s.id, s.version]);
  const [reason, setReason] = useState('');
  const [leaveOwing, setLeaveOwing] = useState(false);
  const { ok, busy, error, fields } = useAction();
  const p = preview.data;
  return (
    <Dialog open onClose={onClose} title={`Check out ${s.guest_name}`}>
      {!p ? <Loading /> : p.overdue ? (
        <p className="text-dirty">This guest was due out on {formatDay(s.check_out)}. Use <strong>Extend or shorten</strong> to add the extra nights first.</p>
      ) : (
        <div className="space-y-3">
          <p>Room {s.room_number}. The room will be marked as needing cleaning.</p>
          {p.earlyNights > 0 && (
            <p className="rounded-md bg-pearl p-3 text-sm">
              Leaving {p.earlyNights} {p.earlyNights === 1 ? 'night' : 'nights'} early. {formatMoney(p.refundedNights)} of unused nights will be taken off the bill.
            </p>
          )}
          <div className="flex items-baseline justify-between border-y border-shallows py-3">
            <span>{p.balanceAfter > 0 ? 'Balance to pay' : p.balanceAfter < 0 ? 'Guest is owed' : 'Balance'}</span>
            <span className="font-serif text-2xl">{formatMoney(Math.abs(p.balanceAfter))}</span>
          </div>
          {p.balanceAfter > 0 && (
            <div className="space-y-3">
              <Button tone="primary" onClick={onPay}><Wallet size={16} aria-hidden /> Take payment of {formatMoney(p.balanceAfter)}</Button>
              {can(user.role, 'folio.credit') && (
                <div>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={leaveOwing} onChange={(e) => setLeaveOwing(e.target.checked)} /> Let the guest leave with a balance (owner)</label>
                  {leaveOwing && <Field className="mt-2" label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} error={fields.reason} placeholder="Company will pay by bank transfer" />}
                </div>
              )}
            </div>
          )}
          {p.balanceAfter < 0 && <p className="text-sm text-tide">Refund the guest from the bill (owner) after check-out.</p>}
        </div>
      )}
      <div className="mt-4"><FormError error={error} /></div>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Close</Button>
        {p && !p.overdue && (
          <Button tone="primary" disabled={busy || (p.balanceAfter > 0 && !leaveOwing)} onClick={async () => {
            if (await ok(() => checkOut(s.id, s.version, leaveOwing ? { allowBalance: true, reason } : {}), `${s.guest_name} checked out`)) onClose();
          }}>Check out</Button>
        )}
      </div>
    </Dialog>
  );
}

function PaymentDialog({ stay: s, balance, onClose }: { stay: Stay; balance: number; onClose: () => void }) {
  const [amount, setAmount] = useState(balance > 0 ? (balance / 100).toFixed(2) : '');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [tendered, setTendered] = useState('');
  const { ok, busy, error, fields } = useAction();
  const minor = parseMoney(amount);
  const tenderedMinor = parseMoney(tendered);
  const change = method === 'cash' && minor && tenderedMinor && tenderedMinor > minor ? tenderedMinor - minor : 0;
  return (
    <Dialog open onClose={onClose} title="Take payment">
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault();
        if (minor == null) return;
        if (await ok(() => takePayment(s.id, { method, amount: minor, reference, isDeposit: s.status === 'reserved' }), `${formatMoney(minor)} ${methodLabels[method]} recorded`)) onClose();
      }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} error={fields.amount || (amount && minor == null ? 'Enter an amount like 1,250.50' : undefined)} autoFocus required />
          <Select label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)} error={fields.method}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{methodLabels[m]}</option>)}
          </Select>
        </div>
        {method === 'cash' ? (
          <Field label="Cash received (optional)" inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value)}
            hint={change ? <span className="text-base font-semibold text-ink">Change: {formatMoney(change)}</span> : 'To work out the change'} />
        ) : (
          <Field label="Reference or approval number" value={reference} onChange={(e) => setReference(e.target.value)} error={fields.reference}
            hint="From the terminal slip or the GCash/Maya/bank confirmation. Never a full card number." />
        )}
        <p className="text-sm text-tide">This records the payment in the bill. It does not charge a card or wallet.</p>
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" type="submit" disabled={busy || minor == null}>Record payment</Button>
        </div>
      </form>
    </Dialog>
  );
}

function RefundDialog({ stay: s, owed, onClose }: { stay: Stay; owed: number; onClose: () => void }) {
  const [amount, setAmount] = useState((owed / 100).toFixed(2));
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const { ok, busy, error, fields } = useAction();
  const minor = parseMoney(amount);
  return (
    <Dialog open onClose={onClose} title="Refund the guest">
      <div className="space-y-4">
        <p className="text-tide">The guest has paid {formatMoney(owed)} more than the bill.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} error={fields.amount} />
          <Select label="Refunded by" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{methodLabels[m]}</option>)}
          </Select>
        </div>
        {method !== 'cash' && <Field label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} error={fields.reference} />}
        <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} error={fields.reason} placeholder="Deposit returned after cancellation" />
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={busy || minor == null} onClick={async () => {
            if (await ok(() => refund(s.id, { method, amount: minor!, reference, reason }), 'Refund recorded')) onClose();
          }}>Record refund</Button>
        </div>
      </div>
    </Dialog>
  );
}

function ChargeDialog({ stay: s, onClose }: { stay: Stay; onClose: () => void }) {
  const extras = useLoad(() => listExtras(), []);
  const [extraId, setExtraId] = useState('');
  const [qty, setQty] = useState(1);
  const { ok, busy, error, fields } = useAction();
  const chosen = extras.data?.find((e) => e.id === extraId);
  return (
    <Dialog open onClose={onClose} title="Add a charge">
      <div className="space-y-4">
        <fieldset>
          <legend className="mb-2 text-sm font-medium">Item</legend>
          <div className="grid grid-cols-2 gap-2">
            {extras.data?.map((e) => (
              <label key={e.id} className="flex cursor-pointer justify-between gap-2 rounded-md border border-shallows px-3 py-2 has-[:checked]:border-ink has-[:checked]:bg-pearl">
                <input type="radio" name="extra" className="sr-only" checked={extraId === e.id} onChange={() => setExtraId(e.id)} />
                <span>{e.name}</span><span className="text-tide">{formatMoney(e.price_minor)}</span>
              </label>
            ))}
          </div>
          {extras.data?.length === 0 && <p className="text-tide">No chargeable items yet. The owner adds them in Settings.</p>}
          {fields.extraId && <p role="alert" className="text-sm text-danger">{fields.extraId}</p>}
        </fieldset>
        <div className="flex items-end gap-3">
          <Field label="Quantity" type="number" min={1} max={99} value={qty} onChange={(e) => setQty(Number(e.target.value))} error={fields.qty} className="w-28" />
          {chosen && <p className="pb-2 text-lg">= <strong>{formatMoney(chosen.price_minor * qty)}</strong></p>}
        </div>
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={busy || !extraId} onClick={async () => {
            if (await ok(() => postExtra(s.id, { extraId, qty }), `${chosen?.name} added to ${s.guest_name}'s bill`)) onClose();
          }}>Add to bill</Button>
        </div>
      </div>
    </Dialog>
  );
}

function ExtendDialog({ stay: s, onClose }: { stay: Stay; onClose: () => void }) {
  const [date, setDate] = useState(s.check_out);
  const { ok, busy, error, fields } = useAction();
  const diff = nightsBetween(s.check_out, date);
  return (
    <Dialog open onClose={onClose} title="Extend or shorten the stay">
      <div className="space-y-4">
        <Field label="New departure date" type="date" value={date} min={addDays(s.check_in, 1) > today() ? addDays(s.check_in, 1) : today()} onChange={(e) => setDate(e.target.value)} error={fields.checkOut} />
        {diff !== 0 && <p>{diff > 0 ? `${diff} more ${diff === 1 ? 'night' : 'nights'} will be added to the bill.` : `${-diff} ${diff === -1 ? 'night' : 'nights'} will be taken off the bill.`}</p>}
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={busy || diff === 0} onClick={async () => {
            if (await ok(() => changeDeparture(s.id, s.version, date), `Now leaving ${formatDayLong(date)}`)) onClose();
          }}>Save new date</Button>
        </div>
      </div>
    </Dialog>
  );
}

function MoveDialog({ stay: s, onClose }: { stay: Stay; onClose: () => void }) {
  const rooms = useLoad(() => freeRooms(s.room_type_id, s.check_in, s.check_out, s.id), [s.id]);
  const [roomId, setRoomId] = useState('');
  const [reason, setReason] = useState('');
  const { ok, busy, error, fields } = useAction();
  const options = rooms.data?.filter((r) => r.id !== s.room_id) ?? [];
  return (
    <Dialog open onClose={onClose} title={s.room_id ? `Move from room ${s.room_number}` : 'Assign a room'}>
      <div className="space-y-4">
        <Select label={`Free ${s.type_name} rooms for these nights`} value={roomId} onChange={(e) => setRoomId(e.target.value)} error={fields.roomId}>
          <option value="">Choose a room</option>
          {options.map((r) => <option key={r.id} value={r.id}>Room {r.number}{r.hk_status === 'dirty' ? ' (needs cleaning)' : ''}</option>)}
        </Select>
        {options.length === 0 && rooms.data && <p className="text-tide">No other {s.type_name} room is free for all these nights.</p>}
        {s.status === 'checked_in' && <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} error={fields.reason} placeholder="Aircon not working" />}
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button tone="primary" disabled={busy || !roomId} onClick={async () => {
            if (await ok(() => moveRoom(s.id, s.version, roomId, reason), 'Room changed')) onClose();
          }}><BedDouble size={16} aria-hidden /> {s.room_id ? 'Move guest' : 'Assign room'}</Button>
        </div>
      </div>
    </Dialog>
  );
}

function CancelDialog({ stay: s, onClose }: { stay: Stay; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const { ok, busy, error, fields } = useAction();
  return (
    <Dialog open onClose={onClose} title={`Cancel ${s.number}?`}>
      <div className="space-y-4">
        <p>{s.guest_name}, {formatDay(s.check_in)} to {formatDay(s.check_out)}. The room becomes available again.</p>
        {s.paid_minor > 0 && <p className="rounded-md bg-pearl p-3 text-sm">A deposit of {formatMoney(s.paid_minor)} stays on the bill. The owner can refund it.</p>}
        <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} error={fields.reason} autoFocus placeholder="Guest changed plans" />
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Keep booking</Button>
          <Button tone="danger" disabled={busy} onClick={async () => {
            if (await ok(() => cancelReservation(s.id, s.version, reason), `${s.number} cancelled`)) onClose();
          }}>Cancel booking</Button>
        </div>
      </div>
    </Dialog>
  );
}

function VoidDialog({ target, onClose }: { target: { void: 'charge' | 'payment'; id: string; label: string }; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const { ok, busy, error, fields } = useAction();
  return (
    <Dialog open onClose={onClose} title={`Void this ${target.void}?`}>
      <div className="space-y-4">
        <p><strong>{target.label}</strong>. It stays on the bill, crossed out, with a reversing line.</p>
        <Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} error={fields.reason} autoFocus />
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Keep it</Button>
          <Button tone="danger" disabled={busy} onClick={async () => {
            const fn = target.void === 'charge' ? () => voidCharge(target.id, reason) : () => voidPayment(target.id, reason);
            if (await ok(fn, 'Voided')) onClose();
          }}>Void {target.void}</Button>
        </div>
      </div>
    </Dialog>
  );
}

// ---------- printable statement (A4) ----------

function Statement({ stay: s, onDone }: { stay: Stay; onDone: () => void }) {
  const folio = useLoad(() => getFolio(s.id), [s.id]);
  const settings = useLoad(getSettings, []);
  if (!folio.data || !settings.data) return null;
  const f = folio.data;
  const st = settings.data;
  return (
    <PrintPortal onDone={onDone}>
      <div style={{ fontFamily: 'var(--font-sans)', color: '#10303a' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '2px solid #10303a', paddingBottom: 8 }}>
          <div>
            <div style={{ fontFamily: 'var(--font-serif)', fontSize: 26 }}>{appConfig.businessName}</div>
            <div>{st['hotel.address']}</div>
            <div>{[st['hotel.phone'], st['hotel.tin'] && `TIN ${st['hotel.tin']}`].filter(Boolean).join(', ')}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 18, fontWeight: 600 }}>{st['receipt.title'] || 'Statement of Account'}</div>
            <div>{s.number}</div>
            <div>Printed {formatStamp(new Date().toISOString())}</div>
          </div>
        </div>
        <table style={{ width: '100%', margin: '12px 0' }}>
          <tbody>
            <tr><td>Guest</td><td><strong>{s.guest_name}</strong></td><td>Room</td><td>{s.room_number ?? 'Not assigned'} ({s.type_name})</td></tr>
            <tr><td>Arrival</td><td>{formatDayLong(s.check_in)}</td><td>Departure</td><td>{formatDayLong(s.check_out)}</td></tr>
          </tbody>
        </table>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead><tr style={{ borderBottom: '1px solid #10303a', textAlign: 'left' }}><th>Description</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
          <tbody>
            {f.charges.map((c) => (
              <tr key={c.id} style={{ borderBottom: '1px solid #cbd6d4' }}>
                <td>{c.description}{c.qty > 1 ? ` × ${c.qty}` : ''}</td><td style={{ textAlign: 'right' }}>{formatMoney(c.amount_minor)}</td>
              </tr>
            ))}
            <tr><td style={{ paddingTop: 6 }}><strong>Total charges</strong></td><td style={{ textAlign: 'right', paddingTop: 6 }}><strong>{formatMoney(f.chargesTotal)}</strong></td></tr>
            {f.tax.ratePercent > 0 && (
              <>
                <tr><td>{appConfig.tax.label}able amount</td><td style={{ textAlign: 'right' }}>{formatMoney(f.tax.net)}</td></tr>
                <tr><td>{appConfig.tax.label} {f.tax.ratePercent}%</td><td style={{ textAlign: 'right' }}>{formatMoney(f.tax.tax)}</td></tr>
              </>
            )}
            {f.payments.map((p) => (
              <tr key={p.id}>
                <td>{p.amount_minor < 0 ? 'Refund / void' : p.is_deposit ? 'Deposit' : 'Payment'}, {methodLabels[p.method]}{p.reference ? ` (${p.reference})` : ''}, {formatStamp(p.created_at)}</td>
                <td style={{ textAlign: 'right' }}>{formatMoney(-p.amount_minor)}</td>
              </tr>
            ))}
            <tr style={{ borderTop: '2px solid #10303a' }}>
              <td style={{ paddingTop: 6, fontSize: 15 }}><strong>{f.balance > 0 ? 'Balance due' : f.balance < 0 ? 'Amount owed to guest' : 'Balance'}</strong></td>
              <td style={{ textAlign: 'right', paddingTop: 6, fontSize: 15 }}><strong>{formatMoney(Math.abs(f.balance))}</strong></td>
            </tr>
          </tbody>
        </table>
        <p style={{ marginTop: 24, fontSize: 10, color: '#4f6670' }}>{st['receipt.footer']}</p>
      </div>
    </PrintPortal>
  );
}
