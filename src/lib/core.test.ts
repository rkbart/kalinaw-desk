import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useDb, db, isConflict } from '../db';
import { testDb } from '../db/testDb';
import { migrate, migrations } from '../db/migrate';
import { formatMoney, parseMoney, splitTax, totals } from './money';
import { assignNumber, insertRow, updateRow, softDeleteRow } from './rows';
import * as auth from './auth';

beforeEach(async () => {
  useDb(testDb());
  await migrate(db());
  await auth.signOut();
});

describe('migrations', () => {
  it('applies once and backs up only before an upgrade', async () => {
    const fresh = testDb();
    const before = vi.fn(async () => {});
    expect(await migrate(fresh, { beforeUpgrade: before })).toEqual(migrations.map((m) => m.id));
    expect(before).not.toHaveBeenCalled(); // new install: nothing to protect
    expect(await migrate(fresh, { beforeUpgrade: before })).toEqual([]);
    await migrate(fresh, { list: [...migrations, { id: '9999_extra', sql: 'CREATE TABLE extra (id TEXT)' }], beforeUpgrade: before });
    expect(before).toHaveBeenCalledWith(['9999_extra']);
  });

  it('rolls back a failing migration completely', async () => {
    const bad = { id: '9998_bad', sql: 'CREATE TABLE half (id TEXT)\n--> statement-breakpoint\nNOT SQL' };
    await expect(migrate(db(), { list: [...migrations, bad] })).rejects.toThrow();
    expect(await db().query("SELECT name FROM sqlite_master WHERE name = 'half'")).toEqual([]);
  });
});

describe('money', () => {
  it('parses without float error', () => {
    expect(parseMoney('1,250.5')).toBe(125050);
    expect(parseMoney('0.1')).toBe(10);
    expect(parseMoney('1.005')).toBeNull();
    expect(parseMoney('abc')).toBeNull();
  });
  it('splits VAT inclusive and exclusive', () => {
    expect(splitTax(11200, 12, true)).toEqual({ net: 10000, tax: 1200, gross: 11200 });
    expect(splitTax(10000, 12, false)).toEqual({ net: 10000, tax: 1200, gross: 11200 });
    expect(splitTax(-11200, 12, true).tax).toBe(-1200); // refunds mirror sales
  });
  it('totals a cart with discounts', () => {
    const t = totals([{ unit: 5000, qty: 2 }, { unit: 1250, qty: 1, discount: 250 }], { orderDiscount: 1000, ratePercent: 12, inclusive: true });
    expect(t).toMatchObject({ subtotal: 11000, discount: 1000, total: 10000 });
    expect(t.net + t.tax).toBe(t.total);
    expect(formatMoney(125050)).toContain('1,250.50');
  });
  it('handles exempt lines, weighed items and non-VAT shops', () => {
    const t = totals([{ unit: 11200, qty: 1 }, { unit: 10000, qty: 1, taxExempt: true }], { orderDiscount: 2120, ratePercent: 12, inclusive: true });
    // discount split 11200:10000 -> 1120 on taxable, 1000 on exempt
    expect(t).toMatchObject({ subtotal: 21200, taxableNet: 9000, tax: 1080, exempt: 9000, total: 19080 });
    expect(totals([{ unit: 33333, qty: 1.25 }], { ratePercent: 12, inclusive: true }).subtotal).toBe(41666); // 416.66 rounded once
    expect(totals([{ unit: 10000, qty: 1 }], { ratePercent: 0, inclusive: true })).toMatchObject({ tax: 0, total: 10000 });
  });
});

describe('rows', () => {
  it('detects a stale edit and rolls back the batch', async () => {
    await db().run('CREATE TABLE things (id TEXT PRIMARY KEY, name TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT, version INTEGER)');
    const { id, stmt } = insertRow('things', { name: 'a' });
    await db().batch([stmt]);
    await db().batch([updateRow('things', id, 1, { name: 'b' })]);
    const stale = db().batch([updateRow('things', id, 1, { name: 'c' }), { sql: "INSERT INTO settings VALUES ('x', 'y')" }]);
    await expect(stale).rejects.toSatisfy(isConflict);
    expect(await db().query("SELECT * FROM settings WHERE key = 'x'")).toEqual([]); // the other statement rolled back too
    await db().batch([softDeleteRow('things', id, 2)]);
    expect((await db().query<{ deleted_at: string }>('SELECT deleted_at FROM things'))[0].deleted_at).toBeTruthy();
  });
});

describe('settings', () => {
  it('lets the owner switch tax status without a rebuild', async () => {
    const { getTax } = await import('./settings');
    const { appConfig } = await import('../app.config');
    expect((await getTax()).ratePercent).toBe(appConfig.tax.ratePercent); // falls back to app.config
    await db().run("INSERT INTO settings VALUES ('tax.rate_percent', '7.5'), ('tax.prices_include_tax', '0')");
    expect(await getTax()).toEqual({ ratePercent: 7.5, inclusive: false });
  });
});

describe('guarded statements', () => {
  it('turns a failed business rule into a readable error and rolls back', async () => {
    await db().run("CREATE TABLE moves (id TEXT PRIMARY KEY, item TEXT, qty REAL)");
    await db().run("INSERT INTO moves VALUES ('m1', 'kibble', 2)");
    const sellOut = (qty: number) => ({
      sql: "INSERT INTO moves (id, item, qty) SELECT ?, 'kibble', ? WHERE (SELECT COALESCE(SUM(qty), 0) FROM moves WHERE item = 'kibble') >= ?",
      params: [crypto.randomUUID(), -qty, qty],
      expectChanges: 1,
      failMessage: 'Only 2 left in stock.',
    });
    await expect(db().batch([{ sql: "INSERT INTO settings VALUES ('a','b')" }, sellOut(3)])).rejects.toThrow('Only 2 left in stock.');
    expect(await db().query("SELECT * FROM settings WHERE key = 'a'")).toEqual([]);
    await db().batch([sellOut(2)]);
  });
});

describe('numbers', () => {
  it('assigns sequential human numbers inside the batch', async () => {
    await db().run('CREATE TABLE docs (id TEXT PRIMARY KEY, number TEXT UNIQUE, created_at TEXT, updated_at TEXT, deleted_at TEXT, version INTEGER)');
    for (let i = 0; i < 2; i++) {
      const { id, stmt } = insertRow('docs', {});
      await db().batch([stmt, ...assignNumber('docs', id, 'seq.doc', 'SR-')]);
    }
    expect((await db().query<{ number: string }>('SELECT number FROM docs ORDER BY number')).map((r) => r.number)).toEqual(['SR-000001', 'SR-000002']);
  });
});

describe('auth', () => {
  const owner = { name: 'Ana', username: 'ana', password: 'correct horse' };

  it('first run creates exactly one owner and cannot be replayed', async () => {
    expect(await auth.needsFirstRun()).toBe(true);
    await auth.createOwner(owner);
    expect(await auth.needsFirstRun()).toBe(false);
    await expect(auth.createOwner({ ...owner, username: 'eve' })).rejects.toSatisfy(isConflict);
  });

  it('recovers the owner with the recovery code, once', async () => {
    const { recoveryCode } = await auth.createOwner(owner);
    await expect(auth.resetOwnerPassword('WRONG-CODE', 'new password 1')).rejects.toThrow(/not correct/);
    const next = await auth.resetOwnerPassword(recoveryCode.toLowerCase(), 'new password 1'); // case/dash-insensitive
    await auth.signIn('ana', 'new password 1');
    await expect(auth.resetOwnerPassword(recoveryCode, 'another pass 1')).rejects.toThrow(/not correct/); // old code is spent
    expect(next).not.toBe(recoveryCode);
  });

  it('rejects weak passwords', async () => {
    await expect(auth.createOwner({ ...owner, password: 'short' })).rejects.toThrow(/8 characters/);
  });

  it('signs in, enforces permissions in services, and really signs out', async () => {
    await auth.createOwner(owner);
    await expect(auth.signIn('ana', 'wrong password')).rejects.toThrow(/Wrong/);
    const user = await auth.signIn('ANA', owner.password); // usernames are case-insensitive
    expect(user.role).toBe('owner');
    expect(() => auth.requirePermission('backup.manage')).not.toThrow();
    await auth.createUser({ name: 'Ben', username: 'ben', password: 'front desk 1', role: 'frontdesk' });
    await auth.signOut();
    expect(() => auth.requirePermission('customers.view')).toThrow(/session has ended/);
    await auth.signIn('ben', 'front desk 1');
    expect(() => auth.requirePermission('customers.create')).not.toThrow();
    expect(() => auth.requirePermission('backup.manage')).toThrow(/permission/);
  });

  it('locks the account after repeated failures', async () => {
    await auth.createOwner(owner);
    for (let i = 0; i < 5; i++) await expect(auth.signIn('ana', 'nope nope')).rejects.toThrow();
    await expect(auth.signIn('ana', owner.password)).rejects.toThrow(/Too many attempts/);
  });

  it('expires an idle session', async () => {
    await auth.createOwner(owner);
    await auth.signIn('ana', owner.password);
    expect(auth.currentUser(Date.now() + 16 * 60_000)).toBeNull();
  });

  it('matches wildcard permissions', () => {
    expect(auth.can('frontdesk', 'customers.view')).toBe(true);
    expect(auth.can('frontdesk', 'users.manage')).toBe(false);
    expect(auth.can('owner', 'anything.at.all')).toBe(true);
  });
});

describe('validation', async () => {
  const { check, ValidationError } = await import('./validation');
  it('collects field errors', () => {
    expect(() => check({ name: false, email: 'Enter a valid email' })).toThrow(ValidationError);
    expect(() => check({ name: '' })).not.toThrow();
  });
});
