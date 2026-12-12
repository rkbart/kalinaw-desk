import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { CalendarRange, LayoutList, LogOut, Plus, Search, Settings as SettingsIcon, Sparkles, Users, BarChart3 } from 'lucide-react';
import { appConfig, roleLabels } from '../app.config';
import { can, signOut, type SessionUser } from '../lib/auth';
import { Button, Kbd, useLoad } from '../ui/kit';
import { formatDayLong, today } from '../modules/dates';
import { hasRooms } from '../modules/rooms/service';
import { lastManualBackup } from '../lib/backup';
import { Today } from '../screens/Today';
import { Rack } from '../screens/Rack';
import { Housekeeping } from '../screens/Housekeeping';
import { Guests } from '../screens/Guests';
import { Reports } from '../screens/Reports';
import { Settings } from '../screens/Settings';
import { StayPanel } from '../screens/StayPanel';
import { ReservationDialog, type ReservationPrefill } from '../screens/ReservationForm';
import { SearchDialog } from '../screens/SearchDialog';
import { FirstSetup } from '../screens/FirstSetup';

// ---------- routing (hash, so reloads and Back work in both the browser and the desktop window) ----------

export type Route = 'today' | 'rack' | 'housekeeping' | 'guests' | 'reports' | 'settings';
const ROUTES: { id: Route; label: string; Icon: typeof LayoutList; permission: string; key: string }[] = [
  { id: 'today', label: 'Today', Icon: LayoutList, permission: 'stays.view', key: '1' },
  { id: 'rack', label: 'Room rack', Icon: CalendarRange, permission: 'stays.view', key: '2' },
  { id: 'housekeeping', label: 'Housekeeping', Icon: Sparkles, permission: 'rooms.view', key: '3' },
  { id: 'guests', label: 'Guests', Icon: Users, permission: 'customers.view', key: '4' },
  { id: 'reports', label: 'Reports', Icon: BarChart3, permission: 'reports.view', key: '5' },
  { id: 'settings', label: 'Settings', Icon: SettingsIcon, permission: 'settings.view', key: '6' },
];

function useRoute(): [Route, (r: Route) => void] {
  const read = () => (location.hash.replace('#/', '') as Route) || 'today';
  const [route, setRoute] = useState<Route>(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [route, (r) => (location.hash = `#/${r}`)];
}

// ---------- desk actions available from every screen ----------

type Desk = {
  user: SessionUser;
  openStay: (id: string) => void;
  newReservation: (prefill?: ReservationPrefill) => void;
  go: (r: Route) => void;
};
const DeskCtx = createContext<Desk>(null!);
export const useDesk = () => useContext(DeskCtx);

export function Shell({ user }: { user: SessionUser }) {
  const [route, go] = useRoute();
  const [stayId, setStayId] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<ReservationPrefill | null>(null);
  const [searching, setSearching] = useState(false);
  const setup = useLoad(hasRooms, []);
  const backup = useLoad(() => (can(user.role, 'backup.manage') ? lastManualBackup() : Promise.resolve('n/a')), [user.role]);

  const allowed = ROUTES.filter((r) => can(user.role, r.permission));
  const current = allowed.some((r) => r.id === route) ? route : 'today';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching(true);
      } else if (mod && e.key.toLowerCase() === 'n' && can(user.role, 'stays.create')) {
        e.preventDefault();
        setPrefill({});
      } else if (e.altKey && /^[1-6]$/.test(e.key)) {
        const r = allowed.find((x) => x.key === e.key);
        if (r) go(r.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const desk: Desk = { user, openStay: setStayId, newReservation: (p = {}) => setPrefill(p), go };
  const backupOverdue = backup.data !== 'n/a' && !backup.loading && (!backup.data || Date.now() - Date.parse(backup.data) > 7 * 86_400_000);

  let screen: ReactNode;
  if (setup.data === false && current !== 'settings') screen = <FirstSetup />;
  else if (current === 'today') screen = <Today />;
  else if (current === 'rack') screen = <Rack />;
  else if (current === 'housekeeping') screen = <Housekeeping />;
  else if (current === 'guests') screen = <Guests />;
  else if (current === 'reports') screen = <Reports />;
  else screen = <Settings />;

  return (
    <DeskCtx.Provider value={desk}>
      <div className="flex h-full flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-pane focus:p-2">Skip to content</a>
        <header className="border-b border-shallows bg-pane">
          <div className="flex h-14 items-center gap-4 whitespace-nowrap px-5">
            <div className="flex items-baseline gap-2">
              <span className="font-serif text-[22px] leading-none tracking-tight">Kalinaw</span>
              <span className="hidden text-sm text-tide 2xl:inline">Front desk</span>
            </div>
            <nav aria-label="Main" className="flex h-full items-stretch">
              {allowed.map(({ id, label, Icon, key }) => (
                <a
                  key={id}
                  href={`#/${id}`}
                  aria-current={current === id ? 'page' : undefined}
                  title={`${label} (Alt+${key})`}
                  className="flex items-center gap-2 border-b-2 border-transparent px-2.5 text-[15px] text-tide hover:text-ink aria-[current=page]:border-ink aria-[current=page]:font-semibold aria-[current=page]:text-ink"
                >
                  <Icon size={17} aria-hidden /> <span className="max-xl:sr-only">{label}</span>
                </a>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-2">
              <Button tone="plain" onClick={() => setSearching(true)} title="Find a guest, booking or room (Ctrl+K)">
                <Search size={17} aria-hidden /> <span className="max-xl:sr-only">Find</span> <span className="hidden 2xl:inline"><Kbd>Ctrl K</Kbd></span>
              </Button>
              {can(user.role, 'stays.create') && (
                <Button tone="primary" onClick={() => setPrefill({})} title="New reservation (Ctrl+N)">
                  <Plus size={17} aria-hidden /> <span className="max-xl:sr-only">New reservation</span>
                </Button>
              )}
              <div className="ml-2 flex items-center gap-3 border-l border-shallows pl-4">
                <div className="text-right text-sm leading-tight max-xl:hidden">
                  <div className="font-medium">{user.name}</div>
                  <div className="text-tide">{roleLabels[user.role]}</div>
                </div>
                <Button tone="quiet" size="sm" onClick={() => void signOut()}>
                  <LogOut size={16} aria-hidden /> Sign out
                </Button>
              </div>
            </div>
          </div>
        </header>
        {backupOverdue && (
          <div role="status" className="flex items-center justify-between gap-4 border-b border-dirty/30 bg-dirty-tint px-5 py-2 text-sm text-dirty">
            <span>{backup.data ? 'The last backup you saved is more than a week old.' : 'No backup has been saved yet.'} Copies on this computer are lost if its disk fails.</span>
            <a href="#/settings" className="font-semibold underline">Back up now</a>
          </div>
        )}
        <main id="main" className="min-h-0 flex-1 overflow-auto" aria-label={`${appConfig.appName}, ${formatDayLong(today())}`}>
          {screen}
        </main>
      </div>
      <StayPanel stayId={stayId} onClose={() => setStayId(null)} />
      <ReservationDialog prefill={prefill} onClose={() => setPrefill(null)} onCreated={(id) => { setPrefill(null); setStayId(id); }} />
      <SearchDialog open={searching} onClose={() => setSearching(false)} />
    </DeskCtx.Provider>
  );
}
