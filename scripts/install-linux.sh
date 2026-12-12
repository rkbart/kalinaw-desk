#!/usr/bin/env bash
# Installs Kalinaw Desk for the current user on any Linux (Arch/Omarchy, Fedora, Debian…), no sudo needed.
# Build first: npm run desktop:build    Remove again: bash scripts/install-linux.sh --uninstall
set -euo pipefail
cd "$(dirname "$0")/.."

BIN="$HOME/.local/bin/kalinaw-desk"
APP="$HOME/.local/share/applications/kalinaw-desk.desktop"
ICONS="$HOME/.local/share/icons/hicolor"

if [[ "${1:-}" == "--uninstall" ]]; then
  rm -f "$BIN" "$APP" "$ICONS"/{32x32,128x128,256x256}/apps/kalinaw-desk.png
  echo "Removed Kalinaw Desk. Your data in ~/.local/share/ph.kalinaw.desk was kept."
  exit 0
fi

SRC="src-tauri/target/release/kalinaw-desk"
[[ -x "$SRC" ]] || { echo "No build found at $SRC. Run: npm run desktop:build" >&2; exit 1; }

install -Dm755 "$SRC" "$BIN"
install -Dm644 src-tauri/icons/32x32.png        "$ICONS/32x32/apps/kalinaw-desk.png"
install -Dm644 src-tauri/icons/128x128.png      "$ICONS/128x128/apps/kalinaw-desk.png"
install -Dm644 src-tauri/icons/128x128@2x.png   "$ICONS/256x256/apps/kalinaw-desk.png"
mkdir -p "$(dirname "$APP")"
cat > "$APP" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Kalinaw Desk
Comment=Front desk for Hotel Kalinaw
Exec=$BIN
Icon=kalinaw-desk
StartupWMClass=kalinaw-desk
Categories=Office;
Terminal=false
DESKTOP
command -v update-desktop-database >/dev/null && update-desktop-database -q "$(dirname "$APP")" || true
echo "Installed. Open \"Kalinaw Desk\" from your app launcher, or run: $BIN"
