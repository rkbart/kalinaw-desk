import { can } from '../lib/auth';
import { useDesk } from '../app/Shell';
import { hkLabels, listRooms, setHkStatus, type HkStatus } from '../modules/rooms/service';
import { dayBoard } from '../modules/stays/service';
import { FormError, HkChip, LoadError, Loading, useAction, useLoad } from '../ui/kit';

const ORDER: HkStatus[] = ['dirty', 'clean', 'inspected', 'out_of_order'];

/** One tile per room, grouped by floor. The desk taps the status housekeeping reports. */
export function Housekeeping() {
  const { user } = useDesk();
  const rooms = useLoad(() => listRooms(), []);
  const board = useLoad(() => dayBoard(), []);
  const { run, busy, error } = useAction();
  if (rooms.error) return <LoadError error={rooms.error} />;
  if (!rooms.data || !board.data) return <Loading />;

  const occupied = new Map([...board.data.inHouse, ...board.data.departures].map((s) => [s.room_id, s]));
  const arriving = new Set(board.data.arrivals.map((s) => s.room_id).filter(Boolean));
  const floors = [...new Set(rooms.data.map((r) => r.floor ?? ''))].sort();
  const counts = Object.fromEntries(ORDER.map((s) => [s, rooms.data!.filter((r) => r.hk_status === s).length]));
  const options = ORDER.filter((s) => s !== 'out_of_order' || can(user.role, 'rooms.manage'));

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-serif text-[34px] leading-tight">Housekeeping</h1>
        <ul className="flex gap-4 text-sm" aria-label="Room counts">
          {ORDER.map((s) => <li key={s} className="flex items-center gap-1.5"><HkChip status={s} compact /> {counts[s]} {hkLabels[s].toLowerCase()}</li>)}
        </ul>
      </div>
      <p className="mt-1 text-tide">Rooms needed for today's arrivals are marked. Check-out marks a room dirty automatically.</p>
      <div className="mt-3"><FormError error={error} /></div>

      {floors.map((floor) => (
        <section key={floor} aria-label={floor ? `Floor ${floor}` : 'Rooms'} className="mt-6">
          <h2 className="mb-2 border-b border-ink pb-1 font-serif text-xl">{floor ? `Floor ${floor}` : 'Rooms'}</h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3">
            {rooms.data!.filter((r) => (r.floor ?? '') === floor).map((r) => {
              const guest = occupied.get(r.id);
              return (
                <li key={r.id} className={`rounded-md border bg-pane p-3 ${arriving.has(r.id) && r.hk_status === 'dirty' ? 'border-reef ring-1 ring-reef' : 'border-shallows'}`}>
                  <div className="flex items-start justify-between">
                    <span className="capiz-pane grid h-12 min-w-14 place-items-center rounded-sm px-2 font-serif text-2xl">{r.number}</span>
                    <HkChip status={r.hk_status} />
                  </div>
                  <p className="mt-2 truncate text-sm text-tide">{r.type_name}</p>
                  <p className="truncate text-sm">
                    {guest ? <>Occupied: {guest.guest_name}</> : arriving.has(r.id) ? <span className="font-semibold text-reef-deep">Guest arriving today</span> : 'Vacant'}
                  </p>
                  <label className="mt-2 block">
                    <span className="sr-only">Status of room {r.number}</span>
                    <select
                      value={r.hk_status}
                      disabled={busy || !can(user.role, 'rooms.status') || (r.hk_status === 'out_of_order' && !can(user.role, 'rooms.manage'))}
                      onChange={(e) => run(() => setHkStatus(r.id, e.target.value as HkStatus), `Room ${r.number}: ${hkLabels[e.target.value as HkStatus]}`)}
                      className="h-9 w-full rounded-md border border-edge bg-pane px-2 text-sm"
                    >
                      {(options.includes(r.hk_status) ? options : [r.hk_status, ...options]).map((s) => <option key={s} value={s}>{hkLabels[s]}</option>)}
                    </select>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
