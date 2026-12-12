import { appConfig } from '../app.config';

/** Money is always an integer count of minor units (centavos, cents). Never store or add floats. */
export type Minor = number;

const fmt = new Intl.NumberFormat(appConfig.locale, { style: 'currency', currency: appConfig.currency });
const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
const scale = 10 ** digits;

/** Round half away from zero, so a refund mirrors its sale exactly. */
export const roundHalfAway = (n: number) => Math.sign(n) * Math.round(Math.abs(n));

/** Parses user input like "1,250.50" without float error. Returns null when it is not a valid amount. */
export function parseMoney(input: string): Minor | null {
  const s = input.trim().replace(/[\s,]/g, '');
  const m = new RegExp(`^(-?)(\\d+)(?:\\.(\\d{0,${digits}}))?$`).exec(s);
  if (!m) return null;
  const minor = Number(m[2]) * scale + Number((m[3] ?? '').padEnd(digits, '0') || 0);
  return m[1] ? -minor : minor;
}

export const formatMoney = (minor: Minor) => fmt.format(minor / scale);

/** Splits an amount into net + tax. `inclusive`: the amount already contains tax (e.g. PH VAT-inclusive shelf prices). */
export function splitTax(amount: Minor, ratePercent: number, inclusive: boolean) {
  if (inclusive) {
    const tax = roundHalfAway((amount * ratePercent) / (100 + ratePercent));
    return { net: amount - tax, tax, gross: amount };
  }
  const tax = roundHalfAway((amount * ratePercent) / 100);
  return { net: amount, tax, gross: amount + tax };
}

export type Line = { unit: Minor; qty: number; discount?: Minor; taxExempt?: boolean };

/**
 * Cart/receipt totals.
 * - Each line is rounded once (qty may be fractional, e.g. 1.25 kg).
 * - The order discount is shared between taxable and exempt lines in proportion to their amounts.
 * - Tax is computed ONCE on the taxable total, not per line, so the receipt's tax line is exact.
 * - Pass the tax from getTax() (lib/settings.ts) so the owner's Settings apply. Rate 0 = non-VAT: no VAT lines print.
 */
export function totals(
  lines: Line[],
  opts: { orderDiscount?: Minor; ratePercent?: number; inclusive?: boolean } = {},
) {
  const ratePercent = opts.ratePercent ?? appConfig.tax.ratePercent;
  const inclusive = opts.inclusive ?? appConfig.tax.pricesIncludeTax;
  const amount = (l: Line) => roundHalfAway(l.unit * l.qty) - (l.discount ?? 0);
  const subtotal = lines.reduce((sum, l) => sum + amount(l), 0);
  const taxableGross = lines.filter((l) => !l.taxExempt).reduce((sum, l) => sum + amount(l), 0);
  const discount = opts.orderDiscount ?? 0;
  if (discount < 0 || discount > subtotal) throw new Error('Discount is larger than the amount');
  const taxableDiscount = subtotal ? roundHalfAway((discount * taxableGross) / subtotal) : 0;
  const taxable = splitTax(taxableGross - taxableDiscount, ratePercent, inclusive);
  const exempt = subtotal - taxableGross - (discount - taxableDiscount);
  const total = taxable.gross + exempt;
  return { subtotal, discount, taxableNet: taxable.net, tax: taxable.tax, exempt, total, net: total - taxable.tax };
}
