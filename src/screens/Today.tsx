import { LogIn, LogOut, AlertTriangle } from 'lucide-react';
import { useDesk } from '../app/Shell';
import { addDays, formatDay, formatDayLong, nightsBetween, today } from '../modules/dates';
import { availability, dayBoard, type Stay } from '../modules/stays/service';
import { Button, Empty, LoadError, Loading, Money, RoomPane, useLoad } from '../ui/kit';

export function Today() {
  const day = today();
  const board = useLoad(() => dayBoard(day), [day]);
  const tonight = useLoad(() => availability(day, addDays(day, 1)), [day]);
  if (board.loading && !board.data) return <Loading />;
  if (board.error) return <LoadError error={board.error} />;
  const { arrivals, lateArrivals, inHouse, departures } = board.data!;
  const freeTonight = tonight.data?.reduce((s, t) => s + Math.max(0, t.free), 0) ?? 0;

  return (
    <div className="mx-auto max-w-[1500px] px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="font-serif text-[34px] leading-tight">{formatDayLong(day)}</h1>
          <p className="mt-1 text-tide">
            {arrivals.length} arriving, {inHouse.length + departures.length} in house, {departures.length} leaving today
          </p>
        </div>
        <section aria-label="Rooms free tonight" className="rounded-md border border-shallows bg-tonight/60 px-4 py-3">
          <h2 className="text-sm font-semibold">Free tonight: {freeTonight}</h2>
          <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {tonight.data?.map((t) => (
              <li key={t.room_type_id} className={t.free <= 0 ? 'text-tide' : ''}>
                <span className="font-semibold tabular-nums">{Math.max(0, t.free)}</span> {t.name}
                {t.free <= 0 && ' (full)'}
              </li>
            ))}
          </ul>
        </section>
      </div>

      {lateArrivals.length > 0 && (
        <section aria-label="Arrivals from earlier days" className="mt-6 rounded-md border border-dirty/40 bg-dirty-tint px-4 py-3 text-dirty">
          <h2 className="flex items-center gap-2 font-semibold">
            <AlertTriangle size={16} aria-hidden /> {lateArrivals.length} {lateArrivals.length === 1 ? 'guest' : 'guests'} should have arrived already
          </h2>
          <p className="text-sm">Check them in if they are here, or mark them as no-show so the room can be sold.</p>
          <ul className="mt-2 divide-y divide-dirty/20 rounded bg-pane text-ink">
            {lateArrivals.map((s) => <StayRow key={s.id} stay={s} action="open" note={`Was due ${formatDay(s.check_in)}`} />)}
          </ul>
        </section>
      )}

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Column title="Arriving today" count={arrivals.length} empty="No arrivals today.">
          {arrivals.map((s) => <StayRow key={s.id} stay={s} action="checkin" />)}
        </Column>
        <Column title="In house" count={inHouse.length} empty="No guests in house.">
          {inHouse.map((s) => <StayRow key={s.id} stay={s} action="open" note={`Leaves ${formatDay(s.check_out)}`} />)}
        </Column>
        <Column title="Departing today" count={departures.length} empty="No departures today.">
          {departures.map((s) => (
            <StayRow key={s.id} stay={s} action="checkout" note={s.check_out < day ? `Was due out ${formatDay(s.check_out)}` : undefined} />
          ))}
        </Column>
      </div>
    </div>
  );
}

function Column({ title, count, empty, children }: { title: string; count: number; empty: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <h2 className="mb-2 flex items-baseline gap-2 border-b border-ink pb-2 font-serif text-xl">
        {title} <span className="font-sans text-base text-tide tabular-nums">{count}</span>
      </h2>
      {count === 0 ? <Empty title={empty} /> : <ul className="divide-y divide-shallows rounded-md border border-shallows bg-pane">{children}</ul>}
    </section>
  );
}

function StayRow({ stay: s, action, note }: { stay: Stay; action: 'checkin' | 'checkout' | 'open'; note?: string }) {
  const { openStay } = useDesk();
  const nights = nightsBetween(s.check_in, s.check_out);
  const guests = s.adults + s.children;
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 hover:bg-pearl/60">
      <RoomPane number={s.room_number} />
      <button onClick={() => openStay(s.id)} className="min-w-0 flex-1 text-left">
        <span className="block truncate font-semibold">{s.guest_name}</span>
        <span className="block truncate text-sm text-tide">
          {s.type_name}, {nights} {nights === 1 ? 'night' : 'nights'}, {guests} {guests === 1 ? 'guest' : 'guests'}
          {note && <span className="text-dirty">. {note}</span>}
        </span>
      </button>
      {s.balance_minor > 0 && (
        <span className="text-right text-sm">
          <span className="block text-tide">Due</span>
          <Money value={s.balance_minor} className="font-semibold" />
        </span>
      )}
      {action === 'checkin' && (
        <Button size="sm" tone="quiet" onClick={() => openStay(s.id)}><LogIn size={15} aria-hidden /> Check in</Button>
      )}
      {action === 'checkout' && (
        <Button size="sm" tone="quiet" onClick={() => openStay(s.id)}><LogOut size={15} aria-hidden /> Check out</Button>
      )}
    </li>
  );
}
