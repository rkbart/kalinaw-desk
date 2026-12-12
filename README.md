<p align="center"><img src="public/app-icon.svg" width="96" alt="Kalinaw Desk icon: a capiz-shell window with one pane lit"></p>

# Kalinaw Desk

A front-desk app (property management system) for **Hotel Kalinaw**, a small seaside hotel. Receptionists use it to take
reservations, check guests in and out, keep each guest's bill, and track which rooms are clean. The owner also gets
reports, rates, staff accounts and backups.

It is a desktop app that **works fully offline**. All data stays on the front-desk computer in a local SQLite database.
Hotel Kalinaw is a fictional sample business: rename it and load your own rooms to use the app for a real hotel.

**Using the app day to day?** Read the [front desk guide](docs/USER-GUIDE.md).

## What it does

| Screen | For |
|---|---|
| **Today** | Arrivals, guests in house, departures, late arrivals, and how many rooms of each type are free tonight |
| **Room rack** | Every room across 14 days. Click an empty night to book that room; click a booking to open it |
| **Housekeeping** | Each room's status (dirty, clean, inspected, out of order), with rooms needed for today's arrivals marked |
| **Guests** | Guest profiles, contact details and stay history |
| **Reports** (owner) | Occupancy, average daily rate, revenue per available room, room and extras revenue, payments by method. Print or CSV |
| **Settings** (owner) | Hotel details, VAT, printed bill text, room types and rates, rooms, extras, staff accounts, backup, activity log |

Booking and billing rules:

- Rates are per room type, with a separate rate for **Friday and Saturday nights**. The owner can give a booking a special rate, with a reason.
- A night is booked when `check-in ≤ night < check-out`. The app refuses a booking when no room of that type is free on any of its nights.
- At check-in, every night of the stay is added to the bill. Leaving early takes the unused nights off; extending adds nights.
- Payments are recorded by method (cash, card, GCash, Maya, bank transfer, other). **The app records payments; it does not charge cards or wallets.**
- Nothing on a bill is ever deleted. Voids and refunds add a reversing line with a reason, and every action is in the activity log.
- Only the last 4 characters of a guest's ID are stored, and never a full card number.

## Roles

| Role | Can |
|---|---|
| **Owner** | Everything |
| **Front desk** | Make, change and cancel reservations; check in and out; move rooms; add extras; take payments; update room cleaning status; manage guests |

Only the owner can change rates and prices, use a special rate, void, refund, let a guest leave with a balance, mark a
room out of order, and see reports, settings, staff accounts and the activity log. These limits are enforced by the
app's services, not only by hiding buttons.

Sign out is on every screen, and the app signs you out after 15 minutes without activity.

## Install and run

Requirements: Node 20.19+ (the tests need Node 22.5+ for `node:sqlite`), Rust (stable), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS.

| Task | Command |
|---|---|
| Install dependencies | `npm install` |
| Desktop app (development) | `npm run desktop` |
| Browser version (development) | `npm run dev` then open http://localhost:5173 |
| Tests | `npm test` |
| Type check | `npm run typecheck` |
| Build installers for this OS | `npm run desktop:build`; output goes to `src-tauri/target/release/bundle/` |

Install the built app on Linux, run from the project folder:

| Linux | Command |
|---|---|
| Any distro, including Arch / Omarchy (current user, no sudo) | `bash scripts/install-linux.sh` |
| Debian / Ubuntu (system-wide package) | `sudo apt install "./src-tauri/target/release/bundle/deb/Kalinaw Desk_0.1.0_amd64.deb"` |

The script copies the app to `~/.local/bin`, adds it to the app launcher with its icon, and is undone with
`bash scripts/install-linux.sh --uninstall` (your data is kept). Run it again after each new build to update.

Installers are built on the OS they are for: build the Windows installer on Windows, the macOS one on a Mac.

The browser version stores its data in the browser's private storage (OPFS). It is meant for development and demos;
use the desktop app for the real front desk.

## First run

1. Create the **owner account**. There is no default password.
2. Write down the **recovery code** shown once. It is the only way back in if the owner password is forgotten.
3. Choose **Load sample rooms** (18 rooms in four types, with common extras) and edit them, or **Enter my own rooms** in Settings.
4. Fill in the hotel's address, phone, TIN and check-in/out times in **Settings → Hotel and bill**.
5. Add staff accounts in **Settings → Staff accounts**.

## Your data

| OS | Location |
|---|---|
| Linux | `~/.local/share/ph.kalinaw.desk/` |
| Windows | `%APPDATA%\ph.kalinaw.desk\` |
| macOS | `~/Library/Application Support/ph.kalinaw.desk/` |

- `app.sqlite` is the database. `backups/` holds automatic copies taken every time the app closes, before every update and before a restore (the 10 newest of each are kept).
- Those copies are on the same disk. Use **Settings → Backup → Save a backup…** at least weekly and keep it on a USB drive or a cloud-synced folder. The owner sees a reminder after 7 days without one.
- Updating or reinstalling the app keeps your data. Uninstalling does **not** delete this folder.

## Tax

The app starts as **not VAT-registered**: bills show no VAT lines. A VAT-registered hotel switches to "12% included in
rates" in **Settings → Hotel and bill**. The change applies to guests who check in after saving; each stay keeps the tax
setting it was checked in with. Confirm your registration and receipt wording with your accountant. **This app does not
make bills BIR-compliant**, and the printed statement of account is not an official receipt.

## Security notes

Sign-in (PBKDF2, 600,000 iterations), roles, a lockout after 5 wrong passwords, the idle sign-out and the activity log
protect the data *inside the app*. Anyone who can sign in to the computer's OS account can copy the database file, so
use OS accounts with passwords and turn on full-disk encryption.

## For developers

| Path | What |
|---|---|
| `src/app.config.ts` | Names, locale (en-PH, PHP, Asia/Manila), tax default, roles and permissions |
| `src/db/migrations/` | Schema. `0002_hotel.sql` holds the hotel tables. Add new files; never edit an applied one |
| `src/modules/*/service.ts` | All business rules and SQL: `stays` (booking, check-in/out, availability), `folio` (bill), `rooms`, `guests`, `reports`, `admin` |
| `src/modules/hotel.test.ts` | Hotel rule tests (overbooking, weekend rates, early check-out, voids, permissions…) |
| `src/screens/` | React screens; they call services, never SQL |
| `src/ui/kit.tsx` | Shared components and the save/load helpers |
| `src-tauri/` | The desktop shell: one SQLite connection, backups, restore |

Every change and its activity-log row are saved in one transaction. Rules that depend on the database's current state
(a free room on every night, the bill balance at check-out) are guarded inside that transaction, so two receptionists
can't book the last room twice.

Built with React 19, TypeScript, Vite, Tailwind CSS 4, Tauri 2 and SQLite. Fonts (Newsreader and Public Sans) are
bundled, so the app looks the same offline.

## License

[MIT](LICENSE)
