#!/usr/bin/env bash
# Publie la web app + les binaires de mise à jour sur le LXC Paravisium
# (tunnel Cloudflare → glimium.paravisium.com) — SANS GitHub.
#
#   bash scripts/publier-sur-lxc.sh              # web + info.json
#   bash scripts/publier-sur-lxc.sh --avec-apk   # + APK de test
#   bash scripts/publier-sur-lxc.sh --avec-bureau  # + AppImage/deb signés (clé Tauri)
#   bash scripts/publier-sur-lxc.sh --avec-windows # + exe depuis desktop/ (manuel, pas de clé)
#
# Prérequis : clé SSH → root@192.168.1.51 (CT 100, LXC commun La Confrérie + Paravisium)
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
V="$(node -p "require('./package.json').version")"
HOST="${GLIMIUM_LXC_HOST:-root@192.168.1.51}"
KEY="${GLIMIUM_LXC_KEY:-$HOME/.ssh/laconfrerie_lxc100}"
REMOTE="/opt/paravisium/sites/glimium"
ORIGIN="https://glimium.paravisium.com"
SSH=(ssh -i "$KEY" -o BatchMode=yes "$HOST")
SCP=(scp -i "$KEY" -o BatchMode=yes)

ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
info() { printf '\033[36m•\033[0m %s\n' "$*"; }
stop() { printf '\033[31m✗ %s\033[0m\n' "$*"; exit 1; }

info "Build web $V…"
npm run build >/dev/null

# Staging sous le dépôt : /tmp est souvent en quota (Errno 122) avec les AppImage ~90 Mo.
STAGE="$ROOT/.publish-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE/releases"
trap 'rm -rf "$STAGE"' EXIT
# Web app à la racine (sans écraser /releases déjà sur le serveur : on sync séparé)
rsync -a --delete --exclude releases "$ROOT/dist/" "$STAGE/"

NOTES_JSON="$ROOT/src/release-notes.json"
NOTES="${GLIMIUM_RELEASE_NOTES:-}"
if [[ -z "$NOTES" && -f "$NOTES_JSON" ]]; then
  NOTES="$(python3 - "$NOTES_JSON" "$V" <<'PY'
import json, sys
path, ver = sys.argv[1:3]
try:
  data = json.load(open(path, encoding='utf-8'))
  entry = data.get(ver) or {}
  items = entry.get('items') or []
  lines = [f"[{i.get('type','feature')}] {i.get('text','')}" for i in items if i.get('text')]
  print('\n'.join(lines) if lines else entry.get('title', ''))
except Exception:
  pass
PY
)"
fi
NOTES="${NOTES:-Publication $V — canal Paravisium (LXC).}"
APK_URL=""
LINUX_URL=""
DEB_URL=""
WIN_URL=""
PUB_DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)

if [[ "$*" == *--avec-apk* ]]; then
  info "APK release… (pas de debug : coupe DevTools USB / run-as)"
  export GLIMIUM_VERSION="$V"
  export GLIMIUM_VERSION_CODE="${GLIMIUM_VERSION_CODE:-$(node -p "const v='$V'.split('.').map(Number); v[0]*10000+v[1]*100+v[2]")}"
  export GLIMIUM_RELEASE=1
  npm run apk:release
  cp "$ROOT/Glimium-release.apk" "$STAGE/releases/Glimium-$V.apk"
  APK_URL="$ORIGIN/releases/Glimium-$V.apk"
  ok "Glimium-$V.apk release (code $GLIMIUM_VERSION_CODE)"
fi

if [[ "$*" == *--avec-bureau* ]]; then
  KEYFILE="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/glimium.key}"
  [[ -f "$KEYFILE" || -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]] \
    || stop "Clé Tauri absente ($KEYFILE). Voir docs/MISES-A-JOUR.md."
  info "Bureau (AppImage signé)…"
  export TAURI_SIGNING_PRIVATE_KEY="${TAURI_SIGNING_PRIVATE_KEY:-$(cat "$KEYFILE")}"
  export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
  # pkg-config ayatana requis par tauri-cli (stub utilisateur si -dev absent)
  mkdir -p "$HOME/.local/lib/pkgconfig"
  if [[ ! -f "$HOME/.local/lib/pkgconfig/ayatana-appindicator3-0.1.pc" ]]; then
    cat > "$HOME/.local/lib/pkgconfig/ayatana-appindicator3-0.1.pc" <<'PC'
prefix=/usr
libdir=/usr/lib/x86_64-linux-gnu
Name: ayatana-appindicator3-0.1
Version: 0.5
Libs: -L${libdir} -layatana-appindicator3
PC
  fi
  export PKG_CONFIG_PATH="$HOME/.local/lib/pkgconfig:${PKG_CONFIG_PATH:-}"
  # Ne pas hériter d’un CARGO_TARGET_DIR sandbox (/tmp/cursor-…) : linuxdeploy et le find cassent.
  export CARGO_TARGET_DIR="$ROOT/src-tauri/target"
  export APPIMAGE_EXTRACT_AND_RUN=1
  export NO_STRIP="${NO_STRIP:-true}"
  npx tauri build --bundles appimage,deb --config "{\"version\":\"$V\"}"
  # linuxdeploy force GTK_IM_MODULE_FILE → pavé PIN mort après maj AppImage
  APPDIR="$CARGO_TARGET_DIR/release/bundle/appimage/Glimium.AppDir"
  if [[ -d "$APPDIR" ]]; then
    info "Patch GTK_IM_MODULE (AppImage)…"
    bash "$ROOT/scripts/patch-appimage-gtk-im.sh" "$APPDIR" --resign
  else
    stop "AppDir absent après build : $APPDIR"
  fi
  # Ne publier que les fichiers de cette version, même si le répertoire contient d'anciens builds.
  IMAGE="$CARGO_TARGET_DIR/release/bundle/appimage/Glimium_${V}_amd64.AppImage"
  cp "$IMAGE" "$IMAGE.sig" "$STAGE/releases/"
  find "$CARGO_TARGET_DIR/release/bundle/deb" -type f -name "Glimium_${V}_*.deb" -exec cp -t "$STAGE/releases/" {} +
  # latest.json : généré si Tauri ne l’a pas écrit, URLs absolues vers le canal Paravisium
  python3 - "$STAGE/releases" "$ORIGIN/releases" "$V" "$NOTES" <<'PY'
import json, sys, os, glob, datetime
stage, base, ver, notes = sys.argv[1:5]
path = os.path.join(stage, 'latest.json')
apps = sorted(glob.glob(os.path.join(stage, 'Glimium_*_amd64.AppImage')))
sigs = {os.path.basename(p).replace('.sig',''): open(p,encoding='utf-8').read().strip()
        for p in glob.glob(os.path.join(stage, '*.AppImage.sig'))}
if os.path.isfile(path):
  with open(path, encoding='utf-8') as f:
    data = json.load(f)
else:
  data = {'version': ver, 'notes': notes, 'pub_date': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'), 'platforms': {}}
plats = data.setdefault('platforms', {})
data['version'] = ver
data['notes'] = notes or data.get('notes') or ''
if apps:
  name = os.path.basename(apps[-1])
  meta = plats.setdefault('linux-x86_64', {})
  meta['url'] = f'{base}/{name}'
  if name in sigs:
    meta['signature'] = sigs[name]
  elif not meta.get('signature'):
    raise SystemExit(f'signature AppImage absente pour {name}')
for meta in plats.values():
  url = meta.get('url') or ''
  name = os.path.basename(url.split('?')[0]) or os.path.basename(url)
  if name and not str(meta.get('url','')).startswith('http'):
    meta['url'] = f'{base}/{name}'
  elif name and '/releases/' not in str(meta.get('url','')):
    meta['url'] = f'{base}/{name}'
with open(path, 'w', encoding='utf-8') as f:
  json.dump(data, f, indent=2)
  f.write('\n')
print('latest.json →', data.get('version'), list(plats))
PY
  if [[ -f "$STAGE/releases/Glimium_${V}_amd64.AppImage" ]]; then
    LINUX_URL="$ORIGIN/releases/Glimium_${V}_amd64.AppImage"
  elif compgen -G "$STAGE/releases/*.AppImage" >/dev/null; then
    LINUX_URL="$ORIGIN/releases/$(basename "$(ls -1t "$STAGE/releases"/*.AppImage | head -1)")"
  fi
  if [[ -f "$STAGE/releases/Glimium_${V}_amd64.deb" ]]; then
    DEB_URL="$ORIGIN/releases/Glimium_${V}_amd64.deb"
  elif compgen -G "$STAGE/releases/*.deb" >/dev/null; then
    DEB_URL="$ORIGIN/releases/$(basename "$(ls -1t "$STAGE/releases"/*.deb | head -1)")"
  fi
  ok "AppImage/deb (+ signatures / latest.json)"
fi

# Windows : binaires déjà présents dans desktop/ (pas de clé privée envoyée)
if [[ "$*" == *--avec-windows* || "$*" == *--avec-bureau* ]]; then
  DESK="$ROOT/desktop"
  if [[ -d "$DESK" ]]; then
    info "Windows (desktop/)…"
    # Installateur NSIS (-setup.exe) prioritaire ; sinon archive portable (.zip avec Glimium.exe + WebView2Loader.dll)
    WIN_SETUP="$DESK/Glimium_${V}_x64-setup.exe"
    WIN_ZIP="$DESK/Glimium_${V}_x64-portable.zip"
    if [[ ! -f "$WIN_ZIP" && -f "$DESK/Glimium_${V}_x64-portable.exe" && -f "$DESK/WebView2Loader.dll" ]]; then
      python3 - "$WIN_ZIP" "$DESK/Glimium_${V}_x64-portable.exe" "$DESK/WebView2Loader.dll" <<'PY'
import sys, zipfile
out, exe, dll = sys.argv[1:4]
with zipfile.ZipFile(out, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
  z.write(exe, 'Glimium/Glimium.exe')
  z.write(dll, 'Glimium/WebView2Loader.dll')
PY
    fi
    if [[ -f "$WIN_ZIP" ]]; then
      cp -f "$WIN_ZIP" "$STAGE/releases/Glimium_${V}_x64-portable.zip"
      WIN_URL="$ORIGIN/releases/Glimium_${V}_x64-portable.zip"
      ok "Glimium_${V}_x64-portable.zip (avec WebView2Loader.dll)"
    fi
    if [[ -f "$WIN_SETUP" ]]; then
      WIN_NAME="Glimium_${V}_x64-setup.exe"
      cp -f "$WIN_SETUP" "$STAGE/releases/$WIN_NAME"
      WIN_URL="$ORIGIN/releases/$WIN_NAME"
      if [[ -f "${WIN_SETUP}.sig" ]]; then
        cp -f "${WIN_SETUP}.sig" "$STAGE/releases/${WIN_NAME}.sig"
        # Ajoute windows-x86_64 dans latest.json si présent (mises à jour automatiques Windows)
        if [[ -f "$STAGE/releases/latest.json" ]]; then
          python3 - "$STAGE/releases/latest.json" "$ORIGIN/releases/$WIN_NAME" "${WIN_SETUP}.sig" <<'PY'
import json, sys
path, url, sig_path = sys.argv[1:4]
data = json.load(open(path, encoding='utf-8'))
sig = open(sig_path, encoding='utf-8').read().strip()
data.setdefault('platforms', {})['windows-x86_64'] = {'url': url, 'signature': sig}
open(path, 'w', encoding='utf-8').write(json.dumps(data, indent=2) + '\n')
PY
        fi
      fi
      ok "$WIN_NAME (installateur NSIS Windows)"
    elif [[ -z "$WIN_URL" ]]; then
      info "Aucun binaire Windows dans desktop/ — Windows ignoré"
    fi
  fi
fi

# info.json pour Android / web / fenêtre de notification in-app (avec notes structurées)
python3 - "$STAGE/releases/info.json" "$V" "$NOTES" "$APK_URL" "$PUB_DATE" "$ORIGIN" \
  "$LINUX_URL" "$DEB_URL" "$WIN_URL" "$NOTES_JSON" <<'PY'
import json, os, sys
path, ver, notes, apk, pub, origin, linux, deb, win, notes_json = sys.argv[1:11]
entry = {}
if notes_json and os.path.isfile(notes_json):
  try:
    entry = json.load(open(notes_json, encoding="utf-8")).get(ver) or {}
  except Exception:
    entry = {}
info = {
  "version": ver,
  "title": entry.get("title") or None,
  "kind": entry.get("kind") or None,
  "items": entry.get("items") or [],
  "notes": notes,
  "url": apk or linux or win or f"{origin}/releases/",
  "apk": apk or None,
  "linux": linux or None,
  "deb": deb or None,
  "windows": win or None,
  "publishedAt": pub,
}
with open(path, "w", encoding="utf-8") as f:
  json.dump(info, f, ensure_ascii=False, indent=2)
  f.write("\n")
PY

# Page index releases (APK + iOS PWA mis en avant)
cp "$ROOT/scripts/releases-index.html" "$STAGE/releases/index.html"

# nginx lit en tant qu’utilisateur non-root : jamais de fichiers 600 (umask local).
find "$STAGE" -type d -exec chmod a+rx {} +
find "$STAGE" -type f -exec chmod a+r {} +

info "Envoi vers $HOST:$REMOTE …"
"${SSH[@]}" "mkdir -p $REMOTE/releases"
# Web (sauf releases)
rsync -az --delete --exclude releases -e "ssh -i $KEY -o BatchMode=yes" "$STAGE/" "$HOST:$REMOTE/"
# Releases (merge)
rsync -az -e "ssh -i $KEY -o BatchMode=yes" "$STAGE/releases/" "$HOST:$REMOTE/releases/"
# Ceinture : droits lisibles côté conteneur même si rsync a préservé un 600.
"${SSH[@]}" "chmod -R a+rX $REMOTE && find $REMOTE -type d -exec chmod a+rx {} + && find $REMOTE -type f -exec chmod a+r {} +"
"${SSH[@]}" 'docker restart paravisium-nginx >/dev/null'
ok "En ligne : $ORIGIN/  et  $ORIGIN/releases/"
echo "DNS : glimium.paravisium.com doit être un CNAME → 809cf1b2-2b78-4b69-9a3c-7a149beccdea.cfargotunnel.com (proxied)"
