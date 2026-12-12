import { useEffect, useRef, useState } from 'react';
import { useDesk } from '../app/Shell';
import { formatDay } from '../modules/dates';
import { searchStays } from '../modules/stays/service';
import { Dialog, RoomPane, StayChip, useLoad } from '../ui/kit';

/** Ctrl+K: find a stay by guest name, phone, booking number or room number. Arrow keys + Enter. */
export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Find a booking" wide>
      {open && <SearchBody onClose={onClose} />}
    </Dialog>
  );
}

function SearchBody({ onClose }: { onClose: () => void }) {
  const { openStay } = useDesk();
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const results = useLoad(() => (term.trim() ? searchStays(term, 12) : Promise.resolve([])), [term]);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const list = results.data ?? [];
  const choose = (i: number) => {
    if (!list[i]) return;
    openStay(list[i].id);
    onClose();
  };
  return (
    <div>
      <input
        ref={input}
        value={term}
        onChange={(e) => (setTerm(e.target.value), setActive(0))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(a + 1, list.length - 1)));
          if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
          if (e.key === 'Enter') (e.preventDefault(), choose(active));
        }}
        placeholder="Guest name, phone, booking number or room"
        aria-label="Search"
        role="combobox"
        aria-expanded={list.length > 0}
        aria-controls="search-results"
        aria-activedescendant={list[active] ? `sr-${list[active].id}` : undefined}
        className="h-12 w-full rounded-md border border-edge bg-pane px-4 text-lg"
      />
      <ul id="search-results" role="listbox" className="mt-3 max-h-[50vh] divide-y divide-shallows overflow-auto">
        {list.map((s, i) => (
          <li key={s.id} id={`sr-${s.id}`} role="option" aria-selected={i === active}>
            <button onClick={() => choose(i)} onMouseEnter={() => setActive(i)} className={`flex w-full items-center gap-3 rounded px-3 py-2 text-left ${i === active ? 'bg-pearl' : ''}`}>
              <RoomPane number={s.room_number} />
              <span className="flex-1">
                <span className="block font-semibold">{s.guest_name}</span>
                <span className="block text-sm text-tide">{s.number}, {formatDay(s.check_in)} to {formatDay(s.check_out)}</span>
              </span>
              <StayChip status={s.status} />
            </button>
          </li>
        ))}
        {term.trim() && results.data?.length === 0 && <li className="px-3 py-4 text-tide">Nothing found for “{term}”.</li>}
      </ul>
    </div>
  );
}
