// The only database contract the app uses. Three drivers implement it:
// desktop (Rust/rusqlite via Tauri), browser (sqlite-wasm in OPFS via sqlocal), test (node:sqlite).
export type SqlValue = string | number | null; // booleans are stored as 0/1 on purpose

export type Statement = {
  sql: string;
  params?: SqlValue[];
  /** If set, the whole batch rolls back unless this statement changed exactly this many rows. */
  expectChanges?: number;
  /** Error message to throw (instead of a CONFLICT) when expectChanges does not match — for business rules
   *  written as guarded statements, e.g. "Only 2 left in stock". */
  failMessage?: string;
};

export interface Db {
  readonly kind: 'desktop' | 'browser' | 'test';
  query<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  /** Runs every statement in one transaction: all commit or none do. */
  batch(statements: Statement[]): Promise<void>;
}

export class ConflictError extends Error {
  constructor(message = 'This record was changed by someone else. Reload and try again.') {
    super(message);
    this.name = 'ConflictError';
  }
}

export const isConflict = (e: unknown) =>
  e instanceof ConflictError || String((e as Error)?.message ?? e).startsWith('CONFLICT');
