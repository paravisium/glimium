#!/usr/bin/env bash
# Build Glimium pour Windows (x64) depuis Linux (MinGW).
# Résultat : desktop/Glimium.exe (+ copie versionnée).
# Installateur NSIS : nécessite un build sur Windows ou un outil dédié ; l’exe portable suffit.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
export CARGO_TARGET_DIR="$ROOT/src-tauri/target"

if ! rustup target list --installed | grep -q x86_64-pc-windows-gnu; then
  echo "→ rustup target add x86_64-pc-windows-gnu"
  rustup target add x86_64-pc-windows-gnu
fi
if ! command -v x86_64-w64-mingw32-gcc >/dev/null; then
  echo "Il manque MinGW : sudo apt install gcc-mingw-w64-x86-64"
  exit 1
fi

npm run build

# Clé de signature Tauri (pour les mises à jour automatiques signées sur Windows)
KEYFILE="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/glimium.key}"
if [ -f "$KEYFILE" ] && [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  export TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEYFILE")"
  export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
fi

if command -v makensis >/dev/null; then
  npx tauri build --target x86_64-pc-windows-gnu --bundles nsis
else
  echo "ℹ makensis (nsis) absent — build portable uniquement (sudo apt install nsis pour l'installateur)"
  npx tauri build --target x86_64-pc-windows-gnu --no-bundle
fi

EXE="$CARGO_TARGET_DIR/x86_64-pc-windows-gnu/release/glimium.exe"
if [ ! -f "$EXE" ]; then
  # repli si tauri a utilisé un autre CARGO_TARGET_DIR (sandbox)
  EXE="$(find /tmp/cursor-sandbox-cache -path '*/x86_64-pc-windows-gnu/release/glimium.exe' 2>/dev/null | head -1)"
fi
[ -f "$EXE" ] || { echo "glimium.exe introuvable après le build"; exit 1; }

mkdir -p "$ROOT/desktop"
install -m 644 "$EXE" "$ROOT/desktop/Glimium.exe"
VER="$(node -p "require('./package.json').version")"
install -m 644 "$EXE" "$ROOT/desktop/Glimium_${VER}_x64-portable.exe"
DLL="$(dirname "$EXE")/WebView2Loader.dll"
if [ -f "$DLL" ]; then
  install -m 644 "$DLL" "$ROOT/desktop/WebView2Loader.dll"
  python3 - "$ROOT/desktop/Glimium_${VER}_x64-portable.zip" "$ROOT/desktop/Glimium.exe" "$ROOT/desktop/WebView2Loader.dll" <<'PY'
import sys, zipfile
out, exe, dll = sys.argv[1:4]
with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
  z.write(exe, 'Glimium/Glimium.exe')
  z.write(dll, 'Glimium/WebView2Loader.dll')
PY
  ls -lh "$ROOT/desktop/Glimium_${VER}_x64-portable.zip"
fi

NSIS_DIR="$CARGO_TARGET_DIR/x86_64-pc-windows-gnu/release/bundle/nsis"
SETUP="$(ls -1t "$NSIS_DIR"/*-setup.exe 2>/dev/null | head -1 || true)"
if [ -n "$SETUP" ] && [ -f "$SETUP" ]; then
  install -m 644 "$SETUP" "$ROOT/desktop/Glimium_${VER}_x64-setup.exe"
  if [ -f "${SETUP}.sig" ]; then
    install -m 644 "${SETUP}.sig" "$ROOT/desktop/Glimium_${VER}_x64-setup.exe.sig"
  fi
  ls -lh "$ROOT/desktop/Glimium_${VER}_x64-setup.exe"*
fi
ls -lh "$ROOT/desktop/Glimium.exe" "$ROOT/desktop/Glimium_${VER}_x64-portable.exe"
echo "✓ Windows : installateur NSIS (-setup.exe) + archive portable (.zip avec WebView2Loader.dll) prêts."
