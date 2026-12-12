import { useEffect, useState } from 'react';
import { appConfig } from '../app.config';
import { openDb } from '../db';
import { needsFirstRun } from '../lib/auth';
import { useSession } from './useSession';
import { FirstRun, SignIn } from './AuthScreens';
import { Shell } from './Shell';

type Boot = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; firstRun: boolean };

export function App() {
  const [boot, setBoot] = useState<Boot>({ state: 'loading' });
  const user = useSession();

  useEffect(() => {
    document.title = appConfig.appName;
    openDb()
      .then(needsFirstRun)
      .then((firstRun) => setBoot({ state: 'ready', firstRun }))
      .catch((e) => setBoot({ state: 'error', message: String(e?.message ?? e) }));
  }, []);

  if (boot.state === 'loading') return <p className="p-8 text-muted" role="status">Opening {appConfig.appName}…</p>;
  if (boot.state === 'error')
    return (
      <div role="alert" className="mx-auto max-w-lg p-8">
        <h1 className="text-xl font-semibold">The data file could not be opened</h1>
        <p className="mt-2 text-muted">{boot.message}</p>
        <p className="mt-2 text-muted">Your data has not been changed. Close the app and open it again; if this keeps happening, restore a backup.</p>
      </div>
    );
  if (boot.firstRun) return <FirstRun onDone={() => setBoot({ state: 'ready', firstRun: false })} />;
  if (!user) return <SignIn />;
  return <Shell user={user} />;
}
