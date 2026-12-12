import { useState } from 'react';
import { Search, UserPlus } from 'lucide-react';
import { can } from '../lib/auth';
import { useDesk } from '../app/Shell';
import { formatDay } from '../modules/dates';
import { createGuest, getGuest, searchGuests, updateGuest, type Guest, type GuestInput } from '../modules/guests/service';
import { stayHistory } from '../modules/stays/service';
import { Button, Empty, Field, FormError, LoadError, Loading, Money, RoomPane, StayChip, TextArea, useAction, useLoad } from '../ui/kit';

export function Guests() {
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const list = useLoad(() => searchGuests(term, 100), [term]);
  return (
    <div className="mx-auto grid h-full max-w-[1500px] grid-cols-[minmax(340px,420px)_1fr] gap-6 px-6 py-6">
      <section aria-label="Guest list" className="flex min-h-0 flex-col">
        <div className="mb-3 flex items-center justify-between">
          <h1 className="font-serif text-[34px] leading-tight">Guests</h1>
          {can(useDesk().user.role, 'customers.create') && <Button onClick={() => setSelected('new')}><UserPlus size={16} aria-hidden /> Add guest</Button>}
        </div>
        <div className="relative">
          <Search size={17} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-tide" aria-hidden />
          <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Name, phone or email" aria-label="Search guests"
            className="h-10 w-full rounded-md border border-edge bg-pane pr-3 pl-9" />
        </div>
        <LoadError error={list.error} />
        <ul className="mt-3 min-h-0 flex-1 divide-y divide-shallows overflow-auto rounded-md border border-shallows bg-pane">
          {list.data?.map((g) => (
            <li key={g.id}>
              <button onClick={() => setSelected(g.id)} aria-current={selected === g.id || undefined}
                className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-pearl aria-[current=true]:bg-pearl">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{g.name}</span>
                  <span className="block truncate text-sm text-tide">{g.phone ?? g.email ?? 'No contact details'}</span>
                </span>
                <span className="shrink-0 text-right text-sm text-tide">
                  {g.stays ? `${g.stays} ${g.stays === 1 ? 'stay' : 'stays'}` : 'No stays yet'}
                  {g.last_stay && <span className="block">Last {formatDay(g.last_stay)}</span>}
                </span>
              </button>
            </li>
          ))}
          {list.data?.length === 0 && <li className="p-4"><Empty title={term ? 'No guest matches' : 'No guests yet'}>Guests are added when you make a reservation.</Empty></li>}
        </ul>
      </section>
      <section aria-label="Guest details" className="min-h-0 overflow-auto">
        {selected === 'new' ? <GuestForm onSaved={(id) => setSelected(id)} /> : selected ? <GuestProfile key={selected} id={selected} /> : (
          <div className="grid h-full place-items-center text-tide">Choose a guest to see their details and stays.</div>
        )}
      </section>
    </div>
  );
}

function GuestProfile({ id }: { id: string }) {
  const { openStay } = useDesk();
  const guest = useLoad(() => getGuest(id), [id]);
  const stays = useLoad(() => stayHistory(id), [id]);
  if (guest.error) return <LoadError error={guest.error} />;
  if (!guest.data) return <Loading />;
  return (
    <div className="space-y-6">
      <GuestForm guest={guest.data} />
      <section aria-label="Stays">
        <h2 className="mb-2 border-b border-ink pb-1 font-serif text-xl">Stays</h2>
        {stays.data?.length === 0 ? <Empty title="No stays yet" /> : (
          <ul className="divide-y divide-shallows rounded-md border border-shallows bg-pane">
            {stays.data?.map((s) => (
              <li key={s.id}>
                <button onClick={() => openStay(s.id)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-pearl">
                  <RoomPane number={s.room_number} />
                  <span className="flex-1">
                    <span className="block font-medium">{formatDay(s.check_in)} to {formatDay(s.check_out)}</span>
                    <span className="block text-sm text-tide">{s.number}, {s.type_name}</span>
                  </span>
                  <StayChip status={s.status} />
                  <Money value={s.charges_minor} className="w-28 text-right" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function GuestForm({ guest, onSaved }: { guest?: Guest; onSaved?: (id: string) => void }) {
  const { user } = useDesk();
  const [v, setV] = useState<GuestInput>({
    name: guest?.name ?? '', phone: guest?.phone ?? '', email: guest?.email ?? '', address: guest?.address ?? '',
    nationality: guest?.nationality ?? '', idType: guest?.id_type ?? '', idNumber: '', notes: guest?.notes ?? '',
  });
  const { run, busy, error, fields } = useAction();
  const editable = can(user.role, guest ? 'customers.update' : 'customers.create');
  const set = (k: keyof GuestInput) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <form className="space-y-4 rounded-md border border-shallows bg-pane p-5" onSubmit={async (e) => {
      e.preventDefault();
      const id = await run(async () => (guest ? (await updateGuest(guest.id, guest.version, v), guest.id) : createGuest(v)), guest ? 'Guest saved' : 'Guest added');
      if (id && onSaved) onSaved(id);
    }}>
      <h2 className="font-serif text-[28px] leading-tight">{guest ? guest.name : 'New guest'}</h2>
      <fieldset disabled={!editable} className="grid grid-cols-2 gap-3">
        <Field label="Full name" value={v.name} onChange={set('name')} error={fields.name} required />
        <Field label="Mobile" type="tel" value={v.phone} onChange={set('phone')} error={fields.phone} />
        <Field label="Email" type="email" value={v.email} onChange={set('email')} error={fields.email} />
        <Field label="Nationality" value={v.nationality} onChange={set('nationality')} />
        <Field label="Address" value={v.address} onChange={set('address')} className="col-span-2" />
        <Field label="ID presented" value={v.idType} onChange={set('idType')} placeholder="Passport, driver's licence…" />
        <Field label="ID number" value={v.idNumber} onChange={set('idNumber')} autoComplete="off"
          hint={guest?.id_last4 ? `On file: ending in ${guest.id_last4}. Only the last 4 characters are kept.` : 'Only the last 4 characters are kept.'} />
        <TextArea label="Notes" value={v.notes} onChange={set('notes')} className="col-span-2" rows={2} placeholder="Preferences, allergies, VIP…" />
      </fieldset>
      <FormError error={!Object.keys(fields).length ? error : null} />
      {editable && <div className="flex justify-end"><Button tone="primary" type="submit" disabled={busy}>{guest ? 'Save guest' : 'Add guest'}</Button></div>}
    </form>
  );
}
