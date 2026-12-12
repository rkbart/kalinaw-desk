import { BedDouble } from 'lucide-react';
import { can } from '../lib/auth';
import { loadSampleRooms } from '../modules/rooms/service';
import { useDesk } from '../app/Shell';
import { Button, FormError, useAction } from '../ui/kit';

/** Shown until the hotel has rooms. The owner either loads the sample hotel or sets up rooms in Settings. */
export function FirstSetup() {
  const { user, go } = useDesk();
  const { run, busy, error } = useAction();
  const owner = can(user.role, 'rooms.manage');
  return (
    <div className="mx-auto max-w-xl px-6 py-16">
      <BedDouble size={36} className="text-tide" aria-hidden />
      <h1 className="mt-4 font-serif text-4xl leading-tight">Set up your rooms</h1>
      {owner ? (
        <>
          <p className="mt-3 text-tide">
            Kalinaw Desk needs your room types, rates and room numbers before the first booking. Start from the sample hotel
            (18 rooms in four types, with common extras) and change it to match yours, or enter your own from scratch.
          </p>
          <div className="mt-6 space-y-3">
            <FormError error={error} />
            <div className="flex gap-3">
              <Button tone="primary" size="lg" disabled={busy} onClick={() => run(loadSampleRooms, 'Sample rooms loaded')}>Load sample rooms</Button>
              <Button size="lg" onClick={() => go('settings')}>Enter my own rooms</Button>
            </div>
            <p className="text-sm text-tide">Sample rooms come with no guests or bookings.</p>
          </div>
        </>
      ) : (
        <p className="mt-3 text-tide">The owner has not set up the rooms yet. Ask them to sign in and finish setup.</p>
      )}
    </div>
  );
}
