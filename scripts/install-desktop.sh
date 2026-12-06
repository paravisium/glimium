#!/usr/bin/env bash
# Installe Glimium bureau pour l'utilisateur courant (pas besoin de sudo) :
#   ~/.local/opt/Glimium/glimium                       le programme
#   ~/.local/bin/glimium                               raccourci terminal
#   ~/.local/share/icons/hicolor/*/apps/glimium.png    l'icône
#   ~/.local/share/applications/glimium.desktop        l'entrée du menu
#
# Utilise le programme déjà compilé s'il tourne sur ce système, sinon le compile
# (npm run desktop:build, il faut Rust et les paquets de développement WebKitGTK).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
BIN=""

glibc_ok() { ldd "$1" >/dev/null 2>&1 && ! ldd "$1" 2>&1 | grep -qE "not found|GLIBC_.* not found"; }

# Ne pas utiliser desktop/glimium : binaire figé souvent compilé sans custom-protocol.
for cand in "$ROOT/src-tauri/target/release/glimium"; do
  [ -f "$cand" ] || continue
  chmod +x "$cand" 2>/dev/null || true   # une copie de fichier peut perdre le droit d'exécution
  if glibc_ok "$cand"; then BIN="$cand"; break; fi
done

if [ -z "$BIN" ]; then
  echo "→ Le programme fourni ne tourne pas tel quel ici : compilation locale."
  if ! pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
    echo "  Il manque WebKitGTK 4.1 (développement). Sur Debian/Ubuntu :"
    echo "    sudo apt install libwebkit2gtk-4.1-dev build-essential libssl-dev libayatana-appindicator3-dev librsvg2-dev"
    echo "  Sur Fedora : sudo dnf install webkit2gtk4.1-devel openssl-devel librsvg2-devel"
    echo "  Sur Arch :   sudo pacman -S webkit2gtk-4.1 base-devel"
    exit 1
  fi
  [ -d node_modules ] || npm install
  npm run build
  npx tauri build --no-bundle
  BIN="$ROOT/src-tauri/target/release/glimium"
fi

DEST="$HOME/.local/opt/Glimium"
mkdir -p "$DEST" "$HOME/.local/bin" "$HOME/.local/share/applications"
install -m 755 "$BIN" "$DEST/glimium"
# Lanceur : GTK_IM_MODULE=simple (ibus/AppImage cassent le PIN ; xim souvent absent).
install -m 755 "$ROOT/scripts/glimium-launch.sh" "$DEST/glimium-launch.sh"
ln -sf "$DEST/glimium-launch.sh" "$HOME/.local/bin/glimium"

for size in 32 64 128 256 512; do
  dir="$HOME/.local/share/icons/hicolor/${size}x${size}/apps"
  mkdir -p "$dir"
  case $size in
    32) src="$ROOT/src-tauri/icons/32x32.png" ;;
    64) src="$ROOT/src-tauri/icons/64x64.png" ;;
    128) src="$ROOT/src-tauri/icons/128x128.png" ;;
    256) src="$ROOT/src-tauri/icons/128x128@2x.png" ;;
    512) src="$ROOT/public/icon-512.png" ;;
  esac
  install -m 644 "$src" "$dir/glimium.png"
done
install -m 644 "$ROOT/src-tauri/icons/icon.png" "$DEST/icon.png"

cat > "$HOME/.local/share/applications/glimium.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=Glimium
GenericName=Messagerie
Comment=Messagerie et réseau social que personne ne peut couper
Exec=$DEST/glimium-launch.sh
TryExec=$DEST/glimium
Icon=$DEST/icon.png
Terminal=false
Categories=Network;InstantMessaging;Chat;
Keywords=messages;chat;wizz;nostr;glimium;
StartupWMClass=glimium
StartupNotify=true
DESK

command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true

echo "✓ Glimium est installé. Cherche « Glimium » dans le menu des applications."
echo "  Programme : $DEST/glimium"
echo "  Désinstaller : bash scripts/uninstall-desktop.sh"
