import { useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Database, Plus } from 'lucide-react';
import { appConfig, roleLabels, type Role } from '../app.config';
import { can } from '../lib/auth';
import { backupNow, lastManualBackup, restoreFromBackup } from '../lib/backup';
import { confirmAction } from '../lib/dialogs';
import { formatMoney } from '../lib/money';
import { useDesk } from '../app/Shell';
import { formatStamp } from '../modules/dates';
import { addUser, auditLog, getSettings, listUsers, resetUserPassword, saveSettings, setUserActive, type SettingKey, type UserRow } from '../modules/admin/service';
import {
  deleteExtra, hasRooms, listExtras, listRooms, listRoomTypes, loadSampleRooms, saveExtra, saveRoom, saveRoomType, setRoomActive, setRoomTypeActive,
  type Extra, type Room, type RoomType,
} from '../modules/rooms/service';
import { Button, Dialog, Field, FormError, HkChip, LoadError, Loading, Select, useAction, useLoad } from '../ui/kit';

const TABS = [
  ['hotel', 'Hotel and bill'],
  ['rooms', 'Rooms and rates'],
  ['extras', 'Extras'],
  ['staff', 'Staff accounts'],
  ['backup', 'Backup'],
  ['activity', 'Activity log'],
] as const;
type Tab = (typeof TABS)[number][0];

export function Settings() {
  const [tab, setTab] = useState<Tab>('hotel');
  return (
    <div className="mx-auto grid max-w-[1300px] grid-cols-[220px_1fr] gap-8 px-6 py-6">
      <nav aria-label="Settings">
        <h1 className="mb-4 font-serif text-[34px] leading-tight">Settings</h1>
        <ul className="space-y-0.5">
          {TABS.map(([id, label]) => (
            <li key={id}>
              <button onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}
                className="w-full rounded-md px-3 py-2 text-left text-tide hover:bg-pearl aria-[current=page]:bg-pane aria-[current=page]:font-semibold aria-[current=page]:text-ink aria-[current=page]:shadow-sm">
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 pt-2">
        {tab === 'hotel' && <HotelSettings />}
        {tab === 'rooms' && <RoomsSettings />}
        {tab === 'extras' && <ExtrasSettings />}
        {tab === 'staff' && <StaffSettings />}
        {tab === 'backup' && <BackupSettings />}
        {tab === 'activity' && <Activity />}
      </div>
    </div>
  );
}

const H2 = ({ children }: { children: React.ReactNode }) => <h2 className="mb-4 font-serif text-2xl">{children}</h2>;

// ---------- hotel ----------

function HotelSettings() {
  const loaded = useLoad(getSettings, []);
  if (!loaded.data) return <Loading />;
  return <HotelForm initial={loaded.data} />;
}

function HotelForm({ initial }: { initial: Partial<Record<SettingKey, string>> }) {
  const [v, setV] = useState(initial);
  const { run, busy, error, fields } = useAction();
  const set = (k: SettingKey) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const vat = Number(v['tax.rate_percent'] ?? appConfig.tax.ratePercent) > 0;
  return (
    <form className="max-w-2xl space-y-6" onSubmit={(e) => (e.preventDefault(), void run(() => saveSettings(v), 'Settings saved'))}>
      <section>
        <H2>{appConfig.businessName}</H2>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Address (printed on bills)" value={v['hotel.address'] ?? ''} onChange={set('hotel.address')} className="col-span-2" />
          <Field label="Phone" value={v['hotel.phone'] ?? ''} onChange={set('hotel.phone')} />
          <Field label="TIN" value={v['hotel.tin'] ?? ''} onChange={set('hotel.tin')} />
          <Field label="Check-in time" type="time" value={v['hotel.check_in_time'] ?? ''} onChange={set('hotel.check_in_time')} error={fields['hotel.check_in_time']} />
          <Field label="Check-out time" type="time" value={v['hotel.check_out_time'] ?? ''} onChange={set('hotel.check_out_time')} error={fields['hotel.check_out_time']} />
        </div>
      </section>
      <section>
        <H2>Tax</H2>
        <fieldset className="space-y-2">
          <legend className="sr-only">VAT status</legend>
          <label className="flex items-start gap-2"><input type="radio" name="vat" className="mt-1 accent-ink" checked={!vat} onChange={() => setV({ ...v, 'tax.rate_percent': '0' })} />
            <span><strong>Not VAT-registered</strong><span className="block text-sm text-tide">Bills show no VAT lines.</span></span></label>
          <label className="flex items-start gap-2"><input type="radio" name="vat" className="mt-1 accent-ink" checked={vat} onChange={() => setV({ ...v, 'tax.rate_percent': '12', 'tax.prices_include_tax': '1' })} />
            <span><strong>VAT-registered, 12% included in rates</strong><span className="block text-sm text-tide">Bills show the VATable amount and the VAT included. Applies to guests who check in after you save.</span></span></label>
        </fieldset>
        <p className="mt-2 text-sm text-tide">Confirm your registration with your accountant. This app does not make bills BIR-compliant.</p>
        {fields['tax.rate_percent'] && <p role="alert" className="text-sm text-danger">{fields['tax.rate_percent']}</p>}
      </section>
      <section>
        <H2>Printed bill</H2>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Title" value={v['receipt.title'] ?? ''} onChange={set('receipt.title')} />
          <Field label="Footer" value={v['receipt.footer'] ?? ''} onChange={set('receipt.footer')} hint="Your accountant decides the wording." />
        </div>
      </section>
      <FormError error={!Object.keys(fields).length ? error : null} />
      <Button tone="primary" type="submit" disabled={busy}>Save settings</Button>
    </form>
  );
}

// ---------- rooms and rates ----------

function RoomsSettings() {
  const types = useLoad(() => listRoomTypes(true), []);
  const rooms = useLoad(() => listRooms(true), []);
  const empty = useLoad(async () => !(await hasRooms()), []);
  const [editType, setEditType] = useState<RoomType | 'new' | null>(null);
  const [editRoom, setEditRoom] = useState<Room | 'new' | null>(null);
  const sample = useAction();
  const toggle = useAction();
  if (types.error) return <LoadError error={types.error} />;
  if (!types.data || !rooms.data) return <Loading />;
  return (
    <div className="space-y-8">
      {empty.data && (
        <div className="flex items-center justify-between rounded-md border border-shallows bg-pane p-4">
          <span>Start from the sample hotel: 18 rooms in four types, with common extras.</span>
          <Button disabled={sample.busy} onClick={() => sample.run(loadSampleRooms, 'Sample rooms loaded')}>Load sample rooms</Button>
        </div>
      )}
      <FormError error={sample.error ?? toggle.error} />
      <section>
        <div className="mb-3 flex items-center justify-between"><H2>Room types and rates</H2><Button onClick={() => setEditType('new')}><Plus size={16} aria-hidden /> Add room type</Button></div>
        <table className="w-full text-[15px]">
          <thead><tr className="border-b border-ink text-left text-sm text-tide"><th className="py-1.5 font-medium">Type</th><th className="font-medium">Code</th><th className="font-medium">Sleeps</th><th className="text-right font-medium">Weekday</th><th className="text-right font-medium">Fri–Sat</th><th className="text-right font-medium">Rooms</th><th /></tr></thead>
          <tbody>
            {types.data.map((t) => (
              <tr key={t.id} className={`border-b border-shallows ${t.active ? '' : 'text-tide'}`}>
                <td className="py-2 font-medium">{t.name}{!t.active && ' (hidden)'}</td><td>{t.code}</td><td>{t.max_guests}</td>
                <td className="text-right">{formatMoney(t.weekday_rate_minor)}</td><td className="text-right">{formatMoney(t.weekend_rate_minor)}</td>
                <td className="text-right">{rooms.data!.filter((r) => r.room_type_id === t.id && r.active).length}</td>
                <td className="space-x-1 text-right">
                  <Button size="sm" tone="plain" onClick={() => setEditType(t)}>Edit</Button>
                  <Button size="sm" tone="plain" onClick={() => toggle.run(() => setRoomTypeActive(t.id, t.version, !t.active), t.active ? 'Room type hidden' : 'Room type shown')}>{t.active ? 'Hide' : 'Show'}</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <div className="mb-3 flex items-center justify-between"><H2>Rooms</H2><Button onClick={() => setEditRoom('new')} disabled={!types.data.length}><Plus size={16} aria-hidden /> Add room</Button></div>
        <table className="w-full text-[15px]">
          <thead><tr className="border-b border-ink text-left text-sm text-tide"><th className="py-1.5 font-medium">Room</th><th className="font-medium">Type</th><th className="font-medium">Floor</th><th className="font-medium">Status</th><th /></tr></thead>
          <tbody>
            {rooms.data.map((r) => (
              <tr key={r.id} className={`border-b border-shallows ${r.active ? '' : 'text-tide'}`}>
                <td className="py-2 font-semibold">{r.number}{!r.active && ' (not in use)'}</td><td>{r.type_name}</td><td>{r.floor}</td><td><HkChip status={r.hk_status} /></td>
                <td className="space-x-1 text-right">
                  <Button size="sm" tone="plain" onClick={() => setEditRoom(r)}>Edit</Button>
                  <Button size="sm" tone="plain" onClick={() => toggle.run(() => setRoomActive(r.id, r.version, !r.active), r.active ? `Room ${r.number} taken out of use` : `Room ${r.number} back in use`)}>{r.active ? 'Take out of use' : 'Put back in use'}</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {editType && <RoomTypeDialog type={editType === 'new' ? undefined : editType} onClose={() => setEditType(null)} />}
      {editRoom && <RoomDialog room={editRoom === 'new' ? undefined : editRoom} types={types.data} onClose={() => setEditRoom(null)} />}
    </div>
  );
}

function RoomTypeDialog({ type, onClose }: { type?: RoomType; onClose: () => void }) {
  const [v, setV] = useState({
    name: type?.name ?? '', code: type?.code ?? '', maxGuests: String(type?.max_guests ?? 2),
    weekdayRate: type ? (type.weekday_rate_minor / 100).toFixed(2) : '', weekendRate: type ? (type.weekend_rate_minor / 100).toFixed(2) : '', description: type?.description ?? '',
  });
  const { ok, busy, error, fields } = useAction();
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog open onClose={onClose} title={type ? `Edit ${type.name}` : 'Add a room type'}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (await ok(() => saveRoomType({ ...v, sortOrder: type?.sort_order ?? 99 }, type), 'Room type saved')) onClose();
      }}>
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <Field label="Name" value={v.name} onChange={set('name')} error={fields.name} autoFocus />
          <Field label="Code" value={v.code} onChange={set('code')} error={fields.code} placeholder="DLX" />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Sleeps" type="number" min={1} max={20} value={v.maxGuests} onChange={set('maxGuests')} error={fields.maxGuests} />
          <Field label="Weekday rate" inputMode="decimal" value={v.weekdayRate} onChange={set('weekdayRate')} error={fields.weekdayRate} />
          <Field label="Fri–Sat rate" inputMode="decimal" value={v.weekendRate} onChange={set('weekendRate')} error={fields.weekendRate} />
        </div>
        <Field label="Description" value={v.description} onChange={set('description')} />
        <p className="text-sm text-tide">New rates apply to bookings checked in after saving. Guests already in house keep their rate.</p>
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button tone="primary" type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}

function RoomDialog({ room, types, onClose }: { room?: Room; types: RoomType[]; onClose: () => void }) {
  const [v, setV] = useState({ number: room?.number ?? '', roomTypeId: room?.room_type_id ?? types[0]?.id ?? '', floor: room?.floor ?? '', notes: room?.notes ?? '' });
  const { ok, busy, error, fields } = useAction();
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return (
    <Dialog open onClose={onClose} title={room ? `Edit room ${room.number}` : 'Add a room'}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (await ok(() => saveRoom(v, room), 'Room saved')) onClose();
      }}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Room number" value={v.number} onChange={set('number')} error={fields.number} autoFocus />
          <Field label="Floor" value={v.floor} onChange={set('floor')} />
        </div>
        <Select label="Room type" value={v.roomTypeId} onChange={set('roomTypeId')} error={fields.roomTypeId}>
          {types.filter((t) => t.active || t.id === v.roomTypeId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Field label="Notes" value={v.notes} onChange={set('notes')} placeholder="Connecting to 208, accessible bathroom…" />
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button tone="primary" type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}

// ---------- extras ----------

function ExtrasSettings() {
  const extras = useLoad(() => listExtras(), []);
  const [edit, setEdit] = useState<Extra | 'new' | null>(null);
  const del = useAction();
  if (!extras.data) return <Loading />;
  return (
    <section>
      <div className="mb-3 flex items-center justify-between"><H2>Chargeable extras</H2><Button onClick={() => setEdit('new')}><Plus size={16} aria-hidden /> Add extra</Button></div>
      <p className="mb-3 text-tide">The front desk can add these to a guest's bill. Prices can only be changed here.</p>
      <FormError error={del.error} />
      <table className="w-full max-w-2xl text-[15px]">
        <tbody>
          {extras.data.map((e) => (
            <tr key={e.id} className="border-b border-shallows">
              <td className="py-2">{e.name}</td><td className="text-right">{formatMoney(e.price_minor)}</td>
              <td className="space-x-1 text-right">
                <Button size="sm" tone="plain" onClick={() => setEdit(e)}>Edit</Button>
                <Button size="sm" tone="plain" onClick={async () => (await confirmAction(`Remove “${e.name}” from the list? Bills that already have it keep it.`)) && del.run(() => deleteExtra(e.id, e.version), 'Extra removed')}>Remove</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {edit && <ExtraDialog extra={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </section>
  );
}

function ExtraDialog({ extra, onClose }: { extra?: Extra; onClose: () => void }) {
  const [name, setName] = useState(extra?.name ?? '');
  const [price, setPrice] = useState(extra ? (extra.price_minor / 100).toFixed(2) : '');
  const { ok, busy, error, fields } = useAction();
  return (
    <Dialog open onClose={onClose} title={extra ? `Edit ${extra.name}` : 'Add an extra'}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (await ok(() => saveExtra({ name, price }, extra), 'Extra saved')) onClose();
      }}>
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} error={fields.name} autoFocus />
        <Field label="Price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} error={fields.price} />
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button tone="primary" type="submit" disabled={busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}

// ---------- staff ----------

function StaffSettings() {
  const { user } = useDesk();
  const users = useLoad(listUsers, []);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<UserRow | null>(null);
  const toggle = useAction();
  if (!users.data) return <Loading />;
  return (
    <section>
      <div className="mb-3 flex items-center justify-between"><H2>Staff accounts</H2><Button onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> Add staff</Button></div>
      <p className="mb-3 text-tide">Front desk staff can book, check guests in and out, add charges and take payments. Only owners can change rates, void, refund, see reports and manage accounts.</p>
      <FormError error={toggle.error} />
      <table className="w-full text-[15px]">
        <thead><tr className="border-b border-ink text-left text-sm text-tide"><th className="py-1.5 font-medium">Name</th><th className="font-medium">Username</th><th className="font-medium">Role</th><th /></tr></thead>
        <tbody>
          {users.data.map((u) => (
            <tr key={u.id} className={`border-b border-shallows ${u.active ? '' : 'text-tide'}`}>
              <td className="py-2 font-medium">{u.name}{u.id === user.id && ' (you)'}{!u.active && ' (deactivated)'}</td><td>{u.username}</td><td>{roleLabels[u.role]}</td>
              <td className="space-x-1 text-right">
                <Button size="sm" tone="plain" onClick={() => setResetting(u)}>Set password</Button>
                {u.id !== user.id && <Button size="sm" tone="plain" onClick={() => toggle.run(() => setUserActive(u.id, u.version, !u.active), u.active ? `${u.name} can no longer sign in` : `${u.name} can sign in again`)}>{u.active ? 'Deactivate' : 'Reactivate'}</Button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {adding && <AddUserDialog onClose={() => setAdding(false)} />}
      {resetting && <PasswordDialog target={resetting} onClose={() => setResetting(null)} />}
    </section>
  );
}

function AddUserDialog({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState({ name: '', username: '', password: '', role: 'frontdesk' as Role });
  const { ok, busy, error, fields } = useAction();
  return (
    <Dialog open onClose={onClose} title="Add a staff account">
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (await ok(() => addUser(v), `${v.name} can now sign in`)) onClose();
      }}>
        <Field label="Name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} error={fields.name} autoFocus />
        <Field label="Username" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} error={fields.username} autoComplete="off" />
        <Field label="Starting password" type="password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} autoComplete="new-password" hint="At least 8 characters. Give it to them in person." />
        <Select label="Role" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as Role })}>
          {(Object.keys(roleLabels) as Role[]).map((r) => <option key={r} value={r}>{roleLabels[r]}</option>)}
        </Select>
        <FormError error={!Object.keys(fields).length ? error : null} />
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button tone="primary" type="submit" disabled={busy}>Add account</Button></div>
      </form>
    </Dialog>
  );
}

function PasswordDialog({ target, onClose }: { target: UserRow; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const { ok, busy, error } = useAction();
  return (
    <Dialog open onClose={onClose} title={`New password for ${target.name}`}>
      <form className="space-y-3" onSubmit={async (e) => {
        e.preventDefault();
        if (await ok(() => resetUserPassword(target.id, target.version, password), 'Password set')) onClose();
      }}>
        <Field label="New password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" autoFocus hint="This also unlocks the account if it was locked." />
        <FormError error={error} />
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button tone="primary" type="submit" disabled={busy}>Set password</Button></div>
      </form>
    </Dialog>
  );
}

// ---------- backup ----------

function BackupSettings() {
  const last = useLoad(lastManualBackup, []);
  const location = useLoad(() => (isTauri() ? invoke<string>('db_location') : Promise.resolve('This browser (private storage)')), []);
  const { run, busy, error } = useAction();
  return (
    <section className="max-w-2xl space-y-4">
      <H2>Backup</H2>
      <p>Last backup you saved: <strong>{last.data ? formatStamp(last.data) : 'never'}</strong></p>
      <p className="text-tide">
        The app also keeps automatic copies on this computer each time it closes and before every update. Those do not help if the
        computer's disk fails, so save a backup to a USB drive or a cloud-synced folder at least once a week.
      </p>
      <div className="flex gap-2">
        <Button tone="primary" disabled={busy} onClick={() => run(backupNow, 'Backup saved')}><Database size={16} aria-hidden /> Save a backup…</Button>
        <Button tone="danger" disabled={busy} onClick={async () => {
          if (await confirmAction('Replace ALL current data with the backup? A copy of the current data is kept first.')) await run(restoreFromBackup);
        }}>Restore from a backup…</Button>
      </div>
      <FormError error={error} />
      <p className="text-sm text-tide">Data file: <span className="break-all">{location.data}</span></p>
    </section>
  );
}

// ---------- activity ----------

const actionLabels: Record<string, string> = {
  'auth.signed_in': 'Signed in', 'auth.signed_out': 'Signed out', 'auth.failed': 'Wrong password', 'auth.locked': 'Account locked',
  'stay.reserved': 'Reservation made', 'stay.updated': 'Reservation changed', 'stay.cancelled': 'Reservation cancelled', 'stay.no_show': 'Marked no-show',
  'stay.checked_in': 'Checked in', 'stay.checked_out': 'Checked out', 'stay.extended': 'Stay extended', 'stay.shortened': 'Stay shortened', 'stay.room_changed': 'Room changed',
  'folio.charged': 'Charge added', 'folio.paid': 'Payment recorded', 'folio.deposit': 'Deposit recorded', 'folio.charge_voided': 'Charge voided',
  'folio.payment_voided': 'Payment voided', 'folio.refunded': 'Refund', 'room.hk_status': 'Room status changed', 'backup.created': 'Backup saved',
  'settings.updated': 'Settings changed', 'user.created': 'Staff account added', 'user.password_reset': 'Password set', 'user.deactivated': 'Account deactivated',
  'user.activated': 'Account reactivated', 'auth.owner_password_recovered': 'Owner password recovered', 'first_run.owner_created': 'Owner account created',
  'guest.created': 'Guest added', 'guest.updated': 'Guest updated', 'guest.deleted': 'Guest removed',
  'room.created': 'Room added', 'room.updated': 'Room changed', 'room.activated': 'Room back in use', 'room.deactivated': 'Room taken out of use',
  'room_type.created': 'Room type added', 'room_type.updated': 'Room type or rate changed', 'room_type.activated': 'Room type shown', 'room_type.deactivated': 'Room type hidden',
  'extra.created': 'Extra added', 'extra.updated': 'Extra changed', 'extra.deleted': 'Extra removed', 'setup.sample_rooms_loaded': 'Sample rooms loaded',
};

function Activity() {
  const log = useLoad(() => auditLog(200), []);
  const { user } = useDesk();
  if (!can(user.role, 'audit.view')) return null;
  if (!log.data) return <Loading />;
  return (
    <section>
      <H2>Activity log</H2>
      <p className="mb-3 text-tide">The latest 200 actions. Entries cannot be edited or removed.</p>
      <table className="w-full text-sm">
        <thead><tr className="border-b border-ink text-left text-tide"><th className="py-1.5 font-medium">When</th><th className="font-medium">Who</th><th className="font-medium">What</th><th className="font-medium">Details</th></tr></thead>
        <tbody>
          {log.data.map((a) => {
            const d = a.detail ? JSON.parse(a.detail) : null;
            return (
              <tr key={a.id} className="border-b border-shallows/70 align-top">
                <td className="py-1.5 pr-3 whitespace-nowrap">{formatStamp(a.at)}</td>
                <td className="pr-3">{a.user_name ?? 'System'}</td>
                <td className="pr-3">{actionLabels[a.action] ?? a.action}{a.stay_number && <span className="text-tide"> {a.stay_number}</span>}</td>
                <td className="text-tide">{d?.reason ?? d?.room ?? (d?.amount != null ? formatMoney(d.amount) : '')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
