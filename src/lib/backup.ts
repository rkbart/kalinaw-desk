import { isTauri, invoke } from '@tauri-apps/api/core';
import { appConfig } from '../app.config';
import { db } from '../db';
import { auditRow } from './rows';

/** ISO time of the last backup the owner saved themselves, or null if never. */
export async function lastManualBackup(): Promise<string | null> {
  const [row] = await db().query<{ value: string }>("SELECT value FROM settings WHERE key = 'backup.last_manual_at'");
  return row?.value ?? null;
}
import { requirePermission } from './auth';

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const fileName = () => `${appConfig.appName.replace(/[^\w-]+/g, '-')}-backup-${stamp()}.sqlite`;

/** Saves a consistent copy of the whole database where the user chooses. Returns false if they cancelled. */
export async function backupNow(): Promise<boolean> {
  const user = requirePermission('backup.manage');
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const dest = await save({ defaultPath: fileName(), filters: [{ name: 'Backup', extensions: ['sqlite'] }] });
    if (!dest) return false;
    await invoke('db_backup', { dest }); // VACUUM INTO: safe while the app is running
  } else {
    const { browserClient } = await import('../db/browserClient');
    const file = await browserClient().getDatabaseFile();
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: fileName() });
    a.click();
    URL.revokeObjectURL(a.href);
  }
  await db().batch([
    // The UI reminds the owner when this is older than 7 days (copies on this PC don't survive a dead disk).
    { sql: "INSERT INTO settings (key, value) VALUES ('backup.last_manual_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params: [new Date().toISOString()] },
    auditRow(user.id, 'backup.created', 'database', null),
  ]);
  return true;
}

/**
 * Replaces ALL current data with a backup. The desktop build first saves an automatic copy of the
 * current database (app-data/backups) and checks the backup's integrity. The app reloads afterwards,
 * which re-runs migrations, so an older backup is upgraded to the current schema.
 */
export async function restoreFromBackup(): Promise<boolean> {
  requirePermission('backup.manage');
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const src = await open({ multiple: false, filters: [{ name: 'Backup', extensions: ['sqlite', 'db', 'sqlite3'] }] });
    if (!src) return false;
    await invoke('db_restore', { src });
  } else {
    const file = await pickFile('.sqlite,.sqlite3,.db');
    if (!file) return false;
    const head = new TextDecoder().decode(await file.slice(0, 15).arrayBuffer());
    if (head !== 'SQLite format 3') throw new Error('That file is not a backup from this app.');
    const { browserClient } = await import('../db/browserClient');
    await browserClient().overwriteDatabaseFile(file);
  }
  location.reload();
  return true;
}

function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
