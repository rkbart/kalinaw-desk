-- Hotel front desk: guests, room types, rooms, stays (reservations), folio (charges + payments), extras.
-- A night D is occupied by a stay when check_in <= D < check_out (dates are local 'YYYY-MM-DD').
-- Folio tables are append-only: mistakes are corrected with reversing rows (reverses_id), never edited.

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT COLLATE NOCASE,
  address TEXT,
  nationality TEXT,
  id_type TEXT,
  id_last4 TEXT CHECK (id_last4 IS NULL OR length(id_last4) <= 4),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE INDEX customers_name ON customers(name COLLATE NOCASE) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX customers_phone ON customers(phone) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TABLE room_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  max_guests INTEGER NOT NULL CHECK (max_guests > 0),
  weekday_rate_minor INTEGER NOT NULL CHECK (weekday_rate_minor >= 0),
  weekend_rate_minor INTEGER NOT NULL CHECK (weekend_rate_minor >= 0),
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX room_types_code ON room_types(code) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  room_type_id TEXT NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
  floor TEXT,
  hk_status TEXT NOT NULL DEFAULT 'clean' CHECK (hk_status IN ('clean', 'dirty', 'inspected', 'out_of_order')),
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX rooms_number ON rooms(number) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX rooms_type ON rooms(room_type_id);
--> statement-breakpoint
CREATE TABLE extras (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  price_minor INTEGER NOT NULL CHECK (price_minor >= 0),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE stays (
  id TEXT PRIMARY KEY,
  number TEXT UNIQUE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  room_type_id TEXT NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
  room_id TEXT REFERENCES rooms(id) ON DELETE RESTRICT,
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  adults INTEGER NOT NULL DEFAULT 1 CHECK (adults >= 1),
  children INTEGER NOT NULL DEFAULT 0 CHECK (children >= 0),
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'checked_in', 'checked_out', 'cancelled', 'no_show')),
  source TEXT NOT NULL DEFAULT 'walk_in' CHECK (source IN ('walk_in', 'phone', 'email', 'facebook', 'online', 'other')),
  rate_override_minor INTEGER CHECK (rate_override_minor IS NULL OR rate_override_minor >= 0),
  rate_override_reason TEXT,
  tax_rate_percent REAL,
  prices_include_tax INTEGER,
  notes TEXT,
  checked_in_at TEXT,
  checked_out_at TEXT,
  cancel_reason TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  CHECK (check_out > check_in)
);
--> statement-breakpoint
CREATE INDEX stays_dates ON stays(check_in, check_out) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX stays_room ON stays(room_id, check_in) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX stays_type ON stays(room_type_id, check_in) WHERE deleted_at IS NULL;
--> statement-breakpoint
CREATE INDEX stays_customer ON stays(customer_id);
--> statement-breakpoint
CREATE INDEX stays_status ON stays(status);
--> statement-breakpoint
CREATE TABLE folio_charges (
  id TEXT PRIMARY KEY,
  stay_id TEXT NOT NULL REFERENCES stays(id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('room', 'extra')),
  night TEXT,
  extra_id TEXT REFERENCES extras(id),
  description TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  unit_minor INTEGER NOT NULL,
  amount_minor INTEGER NOT NULL,
  reverses_id TEXT REFERENCES folio_charges(id),
  reason TEXT,
  by_user TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE INDEX folio_charges_stay ON folio_charges(stay_id);
--> statement-breakpoint
CREATE INDEX folio_charges_night ON folio_charges(kind, night);
--> statement-breakpoint
CREATE UNIQUE INDEX folio_charges_one_reversal ON folio_charges(reverses_id) WHERE reverses_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE folio_payments (
  id TEXT PRIMARY KEY,
  stay_id TEXT NOT NULL REFERENCES stays(id) ON DELETE RESTRICT,
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'gcash', 'maya', 'bank', 'other')),
  amount_minor INTEGER NOT NULL,
  is_deposit INTEGER NOT NULL DEFAULT 0 CHECK (is_deposit IN (0, 1)),
  reference TEXT,
  reverses_id TEXT REFERENCES folio_payments(id),
  reason TEXT,
  by_user TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE INDEX folio_payments_stay ON folio_payments(stay_id);
--> statement-breakpoint
CREATE INDEX folio_payments_created ON folio_payments(created_at);
--> statement-breakpoint
CREATE UNIQUE INDEX folio_payments_one_reversal ON folio_payments(reverses_id) WHERE reverses_id IS NOT NULL;
--> statement-breakpoint
INSERT INTO settings (key, value) VALUES
  ('hotel.check_in_time', '14:00'),
  ('hotel.check_out_time', '12:00'),
  ('hotel.address', ''),
  ('hotel.phone', ''),
  ('hotel.tin', ''),
  ('receipt.title', 'Statement of Account'),
  ('receipt.footer', 'This is not an official invoice.')
  ON CONFLICT(key) DO NOTHING;
