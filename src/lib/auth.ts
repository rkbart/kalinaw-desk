import { appConfig, roles, type Role } from '../app.config';
import { db } from '../db';
import { auditRow, insertRow, nowIso } from './rows';

// ---------- password hashing (WebCrypto: works in the Tauri webview, the browser and Node tests) ----------

const ITERATIONS = 600_000; // OWASP 2023 guidance for PBKDF2-HMAC-SHA256
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(await derive(password, salt, iterations))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2') return false;
  const actual = await derive(password, unb64(salt), Number(iter));
  const expected = unb64(hash);
  let diff = actual.length ^ expected.length;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ (expected[i] ?? 0);
  return diff === 0;
}

export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.';
  if (/^(.)\1+$/.test(password) || /^(12345678|password|qwertyui)/i.test(password)) return 'That password is too easy to guess.';
  return null;
}

// ---------- permissions ----------

export function can(role: Role, permission: string): boolean {
  const granted: readonly string[] = roles[role] ?? [];
  return granted.some((g) => g === '*' || g === permission || (g.endsWith('.*') && permission.startsWith(g.slice(0, -1))));
}

export class AuthError extends Error {
  name = 'AuthError';
}

// ---------- session (in memory: closing the app or signing out ends it) ----------

export type SessionUser = { id: string; name: string; username: string; role: Role };
type Session = { user: SessionUser; lastActive: number };

let session: Session | null = null;
const listeners = new Set<(u: SessionUser | null) => void>();
const emit = () => listeners.forEach((l) => l(session?.user ?? null));

export function onSessionChange(fn: (u: SessionUser | null) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** The signed-in user, or null once the idle timeout has passed. */
export function currentUser(now = Date.now()): SessionUser | null {
  if (session && now - session.lastActive > appConfig.sessionIdleMinutes * 60_000) {
    session = null;
    emit();
  }
  return session?.user ?? null;
}

export function touchSession(now = Date.now()) {
  if (currentUser(now) && session) session.lastActive = now;
}

/** Call at the top of every service function that reads or changes protected data. */
export function requirePermission(permission: string): SessionUser {
  const user = currentUser();
  if (!user) throw new AuthError('Your session has ended. Please sign in again.');
  if (!can(user.role, permission)) throw new AuthError('You do not have permission to do that.');
  touchSession();
  return user;
}

// ---------- users ----------

type UserRow = { id: string; name: string; username: string; role: Role; password_hash: string; active: number; failed_attempts: number; locked_until: string | null };

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 5;

export async function needsFirstRun(): Promise<boolean> {
  const [{ n }] = await db().query<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL');
  return Number(n) === 0;
}

// ---------- owner recovery code (the only way back in if the owner forgets the password) ----------

const RECOVERY_KEY = 'auth.owner_recovery_hash';
const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

function newRecoveryCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid misreading
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return chars.match(/.{5}/g)!.join('-'); // ~100 bits, e.g. K7QXM-2RTPA-...
}

const recoveryStmt = async (code: string) => ({
  sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  params: [RECOVERY_KEY, await hashPassword(normalizeCode(code))],
});

/** Resets the owner's password with the recovery code and returns a NEW code (the old one stops working). */
export async function resetOwnerPassword(code: string, newPassword: string): Promise<string> {
  const problem = passwordProblem(newPassword);
  if (problem) throw new AuthError(problem);
  const [row] = await db().query<{ value: string }>('SELECT value FROM settings WHERE key = ?', [RECOVERY_KEY]);
  if (!row || !(await verifyPassword(normalizeCode(code), row.value))) throw new AuthError('That recovery code is not correct.');
  const [owner] = await db().query<{ id: string }>("SELECT id FROM users WHERE role = 'owner' AND deleted_at IS NULL ORDER BY created_at LIMIT 1");
  if (!owner) throw new AuthError('No owner account exists.');
  const next = newRecoveryCode();
  await db().batch([
    { sql: 'UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, active = 1 WHERE id = ?', params: [await hashPassword(newPassword), owner.id], expectChanges: 1 },
    await recoveryStmt(next),
    auditRow(owner.id, 'auth.owner_password_recovered', 'users', owner.id),
  ]);
  return next;
}

/**
 * First-run only: creates the owner. Refuses (atomically) once any user exists, so it cannot be replayed.
 * Returns the recovery code: show it ONCE and ask the owner to write it down / print it.
 */
export async function createOwner(input: { name: string; username: string; password: string }): Promise<{ id: string; recoveryCode: string }> {
  const problem = passwordProblem(input.password);
  if (problem) throw new AuthError(problem);
  const { id, stmt } = insertRow('users', { name: input.name.trim(), username: input.username.trim(), role: 'owner', password_hash: await hashPassword(input.password) });
  const guarded = { ...stmt, sql: stmt.sql.replace(/VALUES \((.*)\)$/s, 'SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM users)'), expectChanges: 1 };
  const recoveryCode = newRecoveryCode();
  await db().batch([guarded, await recoveryStmt(recoveryCode), auditRow(id, 'first_run.owner_created', 'users', id)]);
  return { id, recoveryCode };
}

export async function createUser(input: { name: string; username: string; password: string; role: Role }) {
  const actor = requirePermission('users.manage');
  const problem = passwordProblem(input.password);
  if (problem) throw new AuthError(problem);
  const { id, stmt } = insertRow('users', { name: input.name.trim(), username: input.username.trim(), role: input.role, password_hash: await hashPassword(input.password) });
  await db().batch([stmt, auditRow(actor.id, 'user.created', 'users', id, { role: input.role })]);
  return id;
}

export async function signIn(username: string, password: string): Promise<SessionUser> {
  const [u] = await db().query<UserRow>('SELECT * FROM users WHERE username = ? AND deleted_at IS NULL', [username.trim()]);
  const failMsg = 'Wrong username or password.';
  if (!u || !u.active) {
    await verifyPassword(password, 'pbkdf2$1000$AAAA$AAAA'); // keep timing similar for unknown users
    throw new AuthError(failMsg);
  }
  if (u.locked_until && u.locked_until > nowIso()) throw new AuthError(`Too many attempts. Try again after ${new Date(u.locked_until).toLocaleTimeString()}.`);
  if (!(await verifyPassword(password, u.password_hash))) {
    const attempts = u.failed_attempts + 1;
    const lock = attempts >= MAX_ATTEMPTS ? new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString() : null;
    await db().batch([
      { sql: 'UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', params: [lock ? 0 : attempts, lock, u.id] },
      auditRow(u.id, lock ? 'auth.locked' : 'auth.failed', 'users', u.id),
    ]);
    throw new AuthError(failMsg);
  }
  await db().batch([
    { sql: 'UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', params: [u.id] },
    auditRow(u.id, 'auth.signed_in', 'users', u.id),
  ]);
  session = { user: { id: u.id, name: u.name, username: u.username, role: u.role }, lastActive: Date.now() };
  emit();
  return session.user;
}

/** Ends the session for real: nothing protected works after this until the next sign-in. */
export async function signOut() {
  const user = session?.user;
  session = null;
  emit();
  // The session is already gone; a failed audit write must not make sign-out look like it failed.
  if (user) await db().batch([auditRow(user.id, 'auth.signed_out', 'users', user.id)]).catch(() => {});
}
