#!/usr/bin/env bash
# Corrige les hooks AppImage Glimium :
#  - GTK_IM_MODULE_FILE toxique (clavier / pavé PIN)
#  - __NV_DISABLE_EXPLICIT_SYNC (écran noir NVIDIA + Wayland)
set -euo pipefail

ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
info() { printf '\033[36m•\033[0m %s\n' "$*"; }
stop() { printf '\033[31m✗ %s\033[0m\n' "$*"; exit 1; }

patch_hook() {
  local appdir="$1"
  local hooks="$appdir/apprun-hooks"
  local hook="$hooks/linuxdeploy-plugin-gtk.sh"
  local nvhook="$hooks/zz-glimium-env.sh"
  local imlast="$hooks/zz-glimium-im-last.sh"
  [[ -f "$hook" ]] || stop "hook GTK introuvable : $hook"
  mkdir -p "$hooks"

  # 1) Neutraliser le cache IM embarqué (source du GTK_IM_MODULE_FILE toxique).
  find "$appdir" -type f \( -name 'immodules.cache' -o -name 'immodules.cache.*' \) -print -delete 2>/dev/null || true
  # Empêcher une régénération utile : fichier vide + lecture seule.
  local imcache
  while IFS= read -r imcache; do
    : # déjà effacé
  done < <(find "$appdir" -type d -name 'gtk-3.0' 2>/dev/null | head -5)
  mkdir -p "$appdir/usr/lib/gtk-3.0/3.0.0" 2>/dev/null || true
  if [[ -d "$appdir/usr/lib/gtk-3.0/3.0.0" ]]; then
    printf '# glimium: immodules disabled\n' > "$appdir/usr/lib/gtk-3.0/3.0.0/immodules.cache"
    chmod a-w "$appdir/usr/lib/gtk-3.0/3.0.0/immodules.cache" 2>/dev/null || true
  fi

  # 2) Nettoyer le hook linuxdeploy (il réexporte souvent GTK_IM_MODULE_FILE).
  if grep -q 'GTK_IM_MODULE' "$hook"; then
    sed -i \
      -e '/GTK_IM_MODULE_FILE/d' \
      -e '/^export GTK_IM_MODULE=/d' \
      -e '/^unset GTK_IM_MODULE$/d' \
      -e '/^export XMODIFIERS=/d' \
      -e '/^unset QT_IM_MODULE$/d' \
      -e '/Glimium IM fix/d' \
      "$hook"
  fi
  if ! grep -q 'Glimium IM fix' "$hook"; then
    cat >> "$hook" <<'IM'
# Glimium IM fix — pavé PIN après maj / relance AppImage
unset GTK_IM_MODULE_FILE
unset QT_IM_MODULE
export GTK_IM_MODULE=simple
export XMODIFIERS=@im=none
IM
  fi

  # 3) Hook NVIDIA (ne pas toucher au clavier ici).
  cat > "$nvhook" <<'HOOK'
# Glimium — contournements runtime (sourcés par AppRun).
export __NV_DISABLE_EXPLICIT_SYNC="${__NV_DISABLE_EXPLICIT_SYNC:-1}"
unset WEBKIT_DISABLE_DMABUF_RENDERER
unset WEBKIT_DISABLE_COMPOSITING_MODE
HOOK
  chmod +x "$nvhook"

  # 4) Dernier hook alphabétique : écrase TOUT ce qui précède (idempotent).
  cat > "$imlast" <<'HOOK'
# Glimium — dernier mot sur l'IME (après linuxdeploy-plugin-gtk).
unset GTK_IM_MODULE_FILE
unset QT_IM_MODULE
export GTK_IM_MODULE="${GLIMIUM_GTK_IM_MODULE:-simple}"
export XMODIFIERS="${GLIMIUM_XMODIFIERS:-@im=none}"
HOOK
  chmod +x "$imlast"

  # 5) Retirer les IM embarqués toxiques (ibus/xim → clics morts sur le PIN).
  # linuxdeploy les met souvent dans usr/lib/im-*.so ET dans gtk-3.0/.../immodules/.
  # « simple » est intégré à libgtk : aucun .so IM n’est nécessaire.
  # Fichiers ET symlinks (linuxdeploy pose usr/lib/im-*.so → gtk-3.0/.../immodules/).
  find "$appdir" \( -type f -o -type l \) \( -name 'im-*.so' -o -name 'libim-*.so' \) -print -delete 2>/dev/null || true

  # 5 bis) Embarquer les plugins GStreamer essentiels (WebAudio / appsrc / autoaudiosink / appels / wizz).
  # Sans eux, libgstreamer-1.0.so.0 embarqué cherche dans $APPDIR/usr/lib/gstreamer-1.0 (vide) :
  # au premier clic sur l'écran PIN (AudioContext), WebKitWebProcess plante par pointeur nul !
  local gst_dst="$appdir/usr/lib/gstreamer-1.0"
  mkdir -p "$gst_dst"
  local gst_src=""
  for cand in /usr/lib/x86_64-linux-gnu/gstreamer-1.0 /usr/lib64/gstreamer-1.0 /usr/lib/gstreamer-1.0; do
    if [[ -d "$cand" ]]; then gst_src="$cand"; break; fi
  done
  if [[ -n "$gst_src" ]]; then
    local p
    for p in \
      libgstcoreelements.so libgstapp.so libgstautodetect.so \
      libgstaudioconvert.so libgstaudioresample.so libgstaudioparsers.so \
      libgstaudiofx.so libgstvolume.so libgstplayback.so libgsttypefindfunctions.so \
      libgstinterleave.so libgstdeinterleave.so \
      libgstogg.so libgstvorbis.so libgstopus.so libgstopusparse.so \
      libgstmpg123.so libgstwavparse.so \
      libgstpulseaudio.so libgstpipewire.so libgstalsa.so \
      libgstmatroska.so libgstisomp4.so libgstvpx.so libgstvideoconvertscale.so; do
      [[ -f "$gst_src/$p" ]] && cp -Lf "$gst_src/$p" "$gst_dst/"
    done
  fi
  local scanner=""
  for cand in \
    /usr/lib/x86_64-linux-gnu/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner \
    /usr/libexec/gstreamer-1.0/gst-plugin-scanner \
    /usr/lib/gstreamer-1.0/gst-plugin-scanner; do
    if [[ -x "$cand" ]]; then scanner="$cand"; break; fi
  done
  if [[ -n "$scanner" ]]; then
    cp -Lf "$scanner" "$gst_dst/gst-plugin-scanner"
    chmod +x "$gst_dst/gst-plugin-scanner"
  fi

  # 6) AppRun linuxdeploy ne source QUE le hook GTK — on le remplace pour
  #    sourcer tous les hooks puis forcer l’IME et GStreamer en dernier mot.
  cat > "$appdir/AppRun" <<'APPRUN'
#! /usr/bin/env bash
# Glimium AppRun — IME sûr + GStreamer complet (évite le crash WebKitWebProcess sur le PIN).
set -e
this_dir="$(readlink -f "$(dirname "$0")")"
# Toujours écraser un éventuel APPDIR hérité d'un ancien montage AppImage en cours de fermeture.
export APPDIR="$this_dir"
if [[ -d "$this_dir/apprun-hooks" ]]; then
  # Ordre alphabétique : zz-* passent après linuxdeploy-plugin-gtk.
  while IFS= read -r -d '' hook; do
    # shellcheck disable=SC1090
    . "$hook"
  done < <(find "$this_dir/apprun-hooks" -maxdepth 1 -type f -name '*.sh' -print0 | sort -z)
fi
# GStreamer : plugins embarqués dans l'AppImage + repli système (appsrc / appsink / autoaudiosink).
_gst_paths="$this_dir/usr/lib/gstreamer-1.0"
for _d in /usr/lib/x86_64-linux-gnu/gstreamer-1.0 /usr/lib64/gstreamer-1.0 /usr/lib/gstreamer-1.0; do
  [[ -d "$_d" ]] && _gst_paths="$_gst_paths:$_d"
done
export GST_PLUGIN_SYSTEM_PATH_1_0="$_gst_paths"
export GST_PLUGIN_PATH_1_0="$_gst_paths"
if [[ -x "$this_dir/usr/lib/gstreamer-1.0/gst-plugin-scanner" ]]; then
  export GST_PLUGIN_SCANNER="$this_dir/usr/lib/gstreamer-1.0/gst-plugin-scanner"
fi
# Ceinture : même si un hook a réintroduit le poison.
unset GTK_IM_MODULE_FILE
unset QT_IM_MODULE
export GTK_IM_MODULE="${GLIMIUM_GTK_IM_MODULE:-simple}"
export XMODIFIERS="${GLIMIUM_XMODIFIERS:-@im=none}"
export __NV_DISABLE_EXPLICIT_SYNC="${__NV_DISABLE_EXPLICIT_SYNC:-1}"
exec "$this_dir"/AppRun.wrapped "$@"
APPRUN
  chmod +x "$appdir/AppRun"

  # 7) Garde-fou : aucun export toxique ne doit rester, et appsrc/autoaudiosink doivent être présents.
  if grep -R --include='*.sh' -n 'export GTK_IM_MODULE_FILE=' "$hooks" 2>/dev/null; then
    stop "GTK_IM_MODULE_FILE encore exporté dans apprun-hooks — refuse de publier"
  fi
  grep -q 'GLIMIUM_GTK_IM_MODULE:-simple' "$imlast" || stop "échec hook IM last"
  grep -q '__NV_DISABLE_EXPLICIT_SYNC' "$nvhook" || stop "échec du hook NV"
  grep -q 'Glimium AppRun' "$appdir/AppRun" || stop "échec AppRun custom"
  [[ -f "$gst_dst/libgstapp.so" && -f "$gst_dst/libgstautodetect.so" ]] || stop "plugins GStreamer manquants dans $gst_dst (WebAudio crasherait sur le PIN)"
  ok "hooks AppImage : IM neutralisé + plugins GStreamer embarqués + AppRun + NV sync"
}

rebuild_appimage() {
  local appdir="$1"
  local out="$2"
  local plugin="${TAURI_LINUXDEPLOY_APPIMAGE_PLUGIN:-$HOME/.cache/tauri/linuxdeploy-plugin-appimage.AppImage}"
  [[ -f "$plugin" ]] || stop "linuxdeploy-plugin-appimage absent : $plugin"
  local tmp
  tmp=$(mktemp -d)
  local parent
  parent="$(cd "$(dirname "$appdir")" && pwd)"
  local before
  before=$(mktemp)
  find "$parent" -maxdepth 1 -name '*.AppImage' -printf '%p\n' | sort >"$before"
  (
    cd "$parent"
    export APPIMAGE_EXTRACT_AND_RUN=1
    export ARCH="${ARCH:-x86_64}"
    "$plugin" --appdir="$(basename "$appdir")"
  )
  local produced="" cand
  while IFS= read -r cand; do
    grep -qxF "$cand" "$before" && continue
    produced="$cand"
  done < <(find "$parent" -maxdepth 1 -name '*.AppImage' -printf '%p\n' | sort)
  rm -f "$before"
  if [[ -z "$produced" ]]; then
    for cand in "$parent/Glimium-x86_64.AppImage" "$parent/$(basename "$appdir").AppImage"; do
      [[ -f "$cand" ]] && { produced="$cand"; break; }
    done
  fi
  [[ -n "$produced" && -f "$produced" ]] || stop "AppImage non produit dans $parent"
  if [[ "$(realpath "$produced")" != "$(realpath "$out")" ]]; then
    mv -f "$produced" "$out"
  fi
  rm -rf "$tmp"
  ok "AppImage rebundlé : $out"
}

resign() {
  local appimage="$1"
  local ver="${2:-}"
  local keyfile="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/glimium.key}"
  [[ -f "$keyfile" || -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]] \
    || stop "clé Tauri absente ($keyfile)"
  export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
  unset TAURI_SIGNING_PRIVATE_KEY || true
  local root
  root="$(cd "$(dirname "$0")/.." && pwd)"
  [[ -n "$ver" ]] || ver="$(node -p "require('$root/package.json').version")"
  local sign_args=(--app-version "$ver" -p "${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}")
  if [[ -f "$keyfile" ]]; then
    sign_args+=(-f "$keyfile")
  else
    stop "clé fichier absente : $keyfile"
  fi
  (
    cd "$root"
    npx tauri signer sign "${sign_args[@]}" "$appimage"
  )
  [[ -f "${appimage}.sig" ]] || stop "signature absente : ${appimage}.sig"
  ok "resigné : ${appimage}.sig (v$ver)"
}

TARGET="${1:-}"
[[ -n "$TARGET" ]] || stop "usage: $0 <AppDir|AppImage> [--resign]"

RESIGN=0
[[ "${2:-}" == "--resign" ]] && RESIGN=1

if [[ -d "$TARGET" ]]; then
  patch_hook "$TARGET"
  parent="$(cd "$(dirname "$TARGET")" && pwd)"
  root="$(cd "$(dirname "$0")/.." && pwd)"
  ver="$(node -p "require('$root/package.json').version")"
  out="$parent/Glimium_${ver}_amd64.AppImage"
  if [[ ! -f "$out" ]]; then
    mapfile -t apps < <(ls -1t "$parent"/Glimium_*_amd64.AppImage 2>/dev/null || true)
    ((${#apps[@]})) && out="${apps[0]}"
  fi
  if [[ -n "${out:-}" ]]; then
    rebuild_appimage "$TARGET" "$out"
    ((RESIGN)) && resign "$out" "$ver"
  else
    info "AppDir patché ; pas d’AppImage à rebundler dans $parent"
  fi
elif [[ -f "$TARGET" && "$TARGET" == *.AppImage ]]; then
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  info "extraction $TARGET…"
  (
    cd "$work"
    export APPIMAGE_EXTRACT_AND_RUN=1
    "$TARGET" --appimage-extract
  )
  patch_hook "$work/squashfs-root"
  mv "$work/squashfs-root" "$work/Glimium.AppDir"
  rebuild_appimage "$work/Glimium.AppDir" "$TARGET"
  ((RESIGN)) && resign "$TARGET"
else
  stop "cible invalide : $TARGET"
fi
