// The one file that makes this app Hotel Kalinaw's front desk.

export const appConfig = {
  appName: 'Kalinaw Desk',
  businessName: 'Hotel Kalinaw',
  industry: 'hotel',
  locale: 'en-PH',
  currency: 'PHP',
  timezone: 'Asia/Manila',
  // Non-VAT until the owner confirms with their accountant; switchable in Settings → Tax (lib/settings.ts).
  tax: { label: 'VAT', ratePercent: 0, pricesIncludeTax: true },
  sessionIdleMinutes: 15,
  terms: {
    customer: 'Guest',
    customers: 'Guests',
    staff: 'Staff',
  },
} as const;

// Permissions are checked in services (requirePermission), never only in the UI.
export const roles = {
  owner: ['*'],
  frontdesk: [
    'stays.view', 'stays.create', 'stays.update', 'stays.cancel', 'stays.checkin', 'stays.checkout', 'stays.rate_override',
    'folio.view', 'folio.charge', 'folio.pay',
    'rooms.view', 'rooms.status',
    'customers.view', 'customers.create', 'customers.update',
  ],
} as const satisfies Record<string, readonly string[]>;

export type Role = keyof typeof roles;

export const roleLabels: Record<Role, string> = { owner: 'Owner', frontdesk: 'Front desk' };
