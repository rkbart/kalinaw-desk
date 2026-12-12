import type { SQLocal } from 'sqlocal';

// Set by db/index.ts when running in a browser; used for whole-file backup/restore.
let client: SQLocal | null = null;
export const setBrowserClient = (c: SQLocal) => void (client = c);
export function browserClient(): SQLocal {
  if (!client) throw new Error('Browser database is not open');
  return client;
}
