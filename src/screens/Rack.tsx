import { Fragment, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { can } from '../lib/auth';
import { useDesk } from '../app/Shell';
import { addDays, nightsBetween, today, type Day } from '../modules/dates';
import { listRooms, listRoomTypes, type Room } from '../modules/rooms/service';
import { availability, rackStays, statusLabels, type Stay } from '../modules/stays/service';
import { Button, HkChip, LoadError, Loading, useLoad } from '../ui/kit';

const DAYS = 14;
const COL = 86; // minimum px per night; columns stretch to fill wider screens
const LABEL = 168; // px for the room column

const dayHead = new Intl.DateTimeFormat('en-PH', { weekday: 'short', timeZone: 'UTC' });
const dayNum = new Intl.DateTimeFormat('en-PH', { day: 'numeric', timeZone: 'UTC' });
const monthHead = new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const colW = `calc((100% - ${LABEL}px) / ${DAYS})`;
/** Horizontal position of a (fractional) night index, as CSS. */
const at = (x: number) => `calc(${LABEL}px + (100% - ${LABEL}px) * ${x / DAYS})`;
const utc = (d: Day) => new Date(`${d}T00:00:00Z`);

const barTone: Record<string, string> = {
  reserved: 'bg-reserved-tint text-reserved border-l-4 border-reserved',
  checked_in: 'bg-inhouse text-white border-l-4 border-ink/40',
  checked_out: 'bg-departed-tint text-departed border-l-4 border-departed/50',
};

export function Rack() {
  const { user, openStay, newReservation } = useDesk();
  const [from, setFrom] = useState<Day>(addDays(today(), -1));
  const to = addDays(from, DAYS);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(from, i));
  const tonight = today();

  const rooms = useLoad(() => listRooms(), []);
  const types = useLoad(() => listRoomTypes(), []);
  const stays = useLoad(() => rackStays(from, to), [from]);
  const free = useLoad(() => availability(tonight, addDays(tonight, 1)), [tonight]);

  if (rooms.error || stays.error) return <LoadError error={rooms.error ?? stays.error} />;
  if (!rooms.data || !types.data || !stays.data) return <Loading />;

  const byRoom = new Map<string, Stay[]>();
  const unassigned = new Map<string, Stay[]>();
  for (const s of stays.data) {
    if (s.room_id) byRoom.set(s.room_id, [...(byRoom.get(s.room_id) ?? []), s]);
    else if (s.status === 'reserved') unassigned.set(s.room_type_id, [...(unassigned.get(s.room_type_id) ?? []), s]);
  }
  const canBook = can(user.role, 'stays.create');
  const width = LABEL + DAYS * COL;

  /** A stay is drawn from the middle of its arrival day to the middle of its departure day (afternoon in, noon out). */
  const bar = (s: Stay) => {
    const start = nightsBetween(from, s.check_in);
    const end = nightsBetween(from, s.check_out);
    const left = Math.max(start + 0.5, 0);
    const right = Math.min(end + 0.5, DAYS);
    return { left: at(left), width: `max(calc((100% - ${LABEL}px) * ${(right - left) / DAYS} - 4px), 12px)`, clippedLeft: start + 0.5 < 0, clippedRight: end + 0.5 > DAYS };
  };

  const Bars = ({ list }: { list: Stay[] }) => (
    <>
      {list.map((s) => {
        const b = bar(s);
        const nights = nightsBetween(s.check_in, s.check_out);
        return (
          <button
            key={s.id}
            onClick={() => openStay(s.id)}
            style={{ left: `calc(${b.left} + 2px)`, width: b.width }}
            aria-label={`${s.guest_name}, ${s.number}, ${statusLabels[s.status]}, ${nights} nights`}
            title={`${s.guest_name} · ${statusLabels[s.status]}`}
            className={`absolute top-1.5 z-10 flex h-[calc(100%-12px)] items-center overflow-hidden px-2 text-left text-[13px] font-semibold shadow-sm hover:brightness-95 ${barTone[s.status]} ${b.clippedLeft ? 'rounded-l-none' : 'rounded-l-md'} ${b.clippedRight ? 'rounded-r-none' : 'rounded-r-md'}`}
          >
            <span className="truncate">{s.guest_name}</span>
            {s.balance_minor > 0 && s.status !== 'reserved' && <span className="ml-auto pl-1 text-[11px] font-bold" aria-label="has balance due">₱</span>}
          </button>
        );
      })}
    </>
  );

  const Cells = ({ room, typeId }: { room?: Room; typeId: string }) => (
    <>
      {days.map((d, i) => (
        <button
          key={d}
          tabIndex={-1}
          disabled={!canBook || d < addDays(tonight, -1) || room?.hk_status === 'out_of_order'}
          onClick={() => newReservation({ checkIn: d, roomTypeId: typeId, roomId: room?.id })}
          aria-label={room ? `Book room ${room.number} from ${d}` : `Book from ${d}`}
          style={{ left: at(i), width: colW }}
          className={`absolute inset-y-0 border-r border-shallows/80 enabled:hover:bg-pearl ${d === tonight ? 'bg-tonight' : ''} ${[5, 6].includes(utc(d).getUTCDay()) ? 'bg-pearl/40' : ''}`}
        />
      ))}
    </>
  );

  return (
    <div className="px-6 py-5">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="mr-2 font-serif text-[30px] leading-tight">{monthHead.format(utc(from))}</h1>
        <div className="flex items-center gap-1">
          <Button size="sm" onClick={() => setFrom(addDays(from, -7))} aria-label="Previous week"><ChevronLeft size={16} /></Button>
          <Button size="sm" onClick={() => setFrom(addDays(today(), -1))}>Today</Button>
          <Button size="sm" onClick={() => setFrom(addDays(from, 7))} aria-label="Next week"><ChevronRight size={16} /></Button>
        </div>
        <label className="flex items-center gap-2 text-sm text-tide">
          Go to
          <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="h-8 rounded-md border border-edge bg-pane px-2 text-ink" />
        </label>
        <ul className="ml-auto flex gap-4 text-sm" aria-label="Legend">
          <li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm border-l-4 border-reserved bg-reserved-tint" /> Reserved</li>
          <li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm bg-inhouse" /> In house</li>
          <li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm bg-departed-tint" /> Checked out</li>
          <li className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm bg-tonight ring-1 ring-shallows" /> Tonight</li>
        </ul>
      </div>

      <div className="overflow-auto rounded-md border border-shallows bg-pane" role="grid" aria-label="Room rack">
        <div style={{ minWidth: width }} className="relative">
          {/* day header */}
          <div className="sticky top-0 z-20 flex h-14 border-b border-ink bg-pane" role="row">
            <div style={{ width: LABEL }} className="flex items-end px-3 pb-1.5 text-sm text-tide" role="columnheader">Room</div>
            {days.map((d) => (
              <div key={d} role="columnheader" style={{ width: colW }} className={`flex flex-col items-center justify-end border-r border-shallows/80 pb-1 ${d === tonight ? 'bg-tonight' : ''}`}>
                <span className="text-xs text-tide">{d === tonight ? 'Tonight' : dayHead.format(utc(d))}</span>
                <span className={`font-serif text-xl leading-none ${d === tonight ? 'font-semibold' : ''}`}>{dayNum.format(utc(d))}</span>
              </div>
            ))}
          </div>

          {types.data.map((t) => {
            const typeRooms = rooms.data!.filter((r) => r.room_type_id === t.id);
            const waiting = unassigned.get(t.id) ?? [];
            const freeTonight = free.data?.find((f) => f.room_type_id === t.id)?.free;
            return (
              <Fragment key={t.id}>
                <div className="flex h-9 items-center gap-3 border-b border-shallows bg-pearl/70 px-3" role="row">
                  <span className="font-semibold">{t.name}</span>
                  {freeTonight != null && <span className="text-sm text-tide">{Math.max(0, freeTonight)} of {typeRooms.filter((r) => r.hk_status !== 'out_of_order').length} free tonight</span>}
                </div>
                {typeRooms.map((r) => (
                  <div key={r.id} className="relative h-12 border-b border-shallows/80" role="row">
                    <div style={{ width: LABEL }} className="absolute inset-y-0 left-0 z-10 flex items-center gap-2 border-r border-shallows bg-pane px-3" role="rowheader">
                      <span className="capiz-pane grid h-8 min-w-11 place-items-center rounded-sm font-semibold">{r.number}</span>
                      <HkChip status={r.hk_status} compact />
                    </div>
                    <Cells room={r} typeId={t.id} />
                    {r.hk_status === 'out_of_order' && (
                      <div style={{ left: LABEL, right: 0 }} className="absolute inset-y-0 z-0 bg-[repeating-linear-gradient(135deg,transparent_0_8px,rgba(91,100,102,.12)_8px_10px)]" aria-hidden />
                    )}
                    <Bars list={byRoom.get(r.id) ?? []} />
                  </div>
                ))}
                {waiting.map((s) => (
                  <div key={s.id} className="relative h-11 border-b border-shallows/80 bg-reserved-tint/30" role="row">
                    <div style={{ width: LABEL }} className="absolute inset-y-0 left-0 z-10 flex items-center border-r border-shallows bg-pane px-3 text-sm text-tide" role="rowheader">
                      No room yet
                    </div>
                    <Cells typeId={t.id} />
                    <Bars list={[s]} />
                  </div>
                ))}
              </Fragment>
            );
          })}
        </div>
      </div>
      <p className="mt-2 text-sm text-tide">Click an empty night to book that room. Bookings without a room are listed under their room type until check-in.</p>
    </div>
  );
}
