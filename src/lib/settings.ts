import { appConfig } from '../app.config';
import { db } from '../db';

/**
 * Tax as the owner set it in Settings (keys tax.rate_percent, tax.prices_include_tax),
 * falling back to app.config.ts. Pass it to totals() and snapshot it on each sale.
 */
export async function getTax(): Promise<{ ratePercent: number; inclusive: boolean }> {
  const rows = await db().query<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('tax.rate_percent', 'tax.prices_include_tax')",
  );
  const v = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    ratePercent: v['tax.rate_percent'] != null ? Number(v['tax.rate_percent']) : appConfig.tax.ratePercent,
    inclusive: v['tax.prices_include_tax'] != null ? v['tax.prices_include_tax'] === '1' : appConfig.tax.pricesIncludeTax,
  };
}
