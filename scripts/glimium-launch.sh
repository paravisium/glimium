#!/usr/bin/env bash
# Lanceur Glimium — binaire natif ou AppImage (après maj Tauri).
#
# NVIDIA + GNOME/Wayland : le rendu DMA-BUF WebKit plante ou peint noir
# à cause de l’explicit sync. Correctif : __NV_DISABLE_EXPLICIT_SYNC=1.
# WEBKIT_DISABLE_DMABUF_RENDERER + GDK_BACKEND=x11 laissent souvent
# une fenêtre noire (contenu accessible, rien à l’écran) — on les retire.
export __NV_DISABLE_EXPLICIT_SYNC="${__NV_DISABLE_EXPLICIT_SYNC:-1}"

# Nettoyer l'environnement hérité d'un ancien montage AppImage (après maj in-app)
# qui pointerait vers un /tmp/.mount_* ou /tmp/appimage_extracted_* supprimé → PIN figé.
unset APPDIR APPIMAGE ARGV0 OWD LD_LIBRARY_PATH
unset GTK_DATA_PREFIX GTK_EXE_PREFIX GTK_PATH GSETTINGS_SCHEMA_DIR GI_TYPELIB_PATH GIO_MODULE_DIR GDK_PIXBUF_MODULE_FILE
if [[ -n "${XDG_DATA_DIRS:-}" ]]; then
  XDG_DATA_DIRS="$(printf '%s' "$XDG_DATA_DIRS" | tr ':' '\n' | grep -vE '^/tmp/(\.mount_|appimage_extracted_)' | paste -sd ':' -)"
  export XDG_DATA_DIRS
fi

# Nettoyer d’anciens contournements toxiques hérités du shell / d’une maj.
unset WEBKIT_DISABLE_DMABUF_RENDERER
unset WEBKIT_DISABLE_COMPOSITING_MODE
unset GDK_BACKEND
unset EGL_PLATFORM
unset __EGL_VENDOR_LIBRARY_FILENAMES
unset __GLX_VENDOR_LIBRARY_NAME
unset LIBGL_ALWAYS_SOFTWARE
unset MESA_LOADER_DRIVER_OVERRIDE

# Repli optionnel si l’écran reste noir : GLIMIUM_SAFE_WEBKIT=1
if [[ "${GLIMIUM_SAFE_WEBKIT:-}" == "1" ]]; then
  export WEBKIT_DISABLE_DMABUF_RENDERER=1
  export WEBKIT_DISABLE_COMPOSITING_MODE=1
fi

# Pavé PIN : ibus + GTK_IM_MODULE_FILE (AppImage) cassent l'entrée.
# `simple` est toujours fourni par GTK ; `xim` est souvent absent (warning puis clavier mort).
unset GTK_IM_MODULE_FILE
unset QT_IM_MODULE
if [[ -n "${GLIMIUM_GTK_IM_MODULE:-}" ]]; then
  if [[ -z "$GLIMIUM_GTK_IM_MODULE" ]]; then
    unset GTK_IM_MODULE
  else
    export GTK_IM_MODULE="$GLIMIUM_GTK_IM_MODULE"
  fi
else
  export GTK_IM_MODULE=simple
fi
export XMODIFIERS="${GLIMIUM_XMODIFIERS:-@im=none}"

# GStreamer : garantir l'accès aux plugins audio système (appsrc / autoaudiosink) même depuis un AppImage.
_gst_sys=""
for _d in /usr/lib/x86_64-linux-gnu/gstreamer-1.0 /usr/lib64/gstreamer-1.0 /usr/lib/gstreamer-1.0; do
  [[ -d "$_d" ]] && _gst_sys="${_gst_sys:+${_gst_sys}:}$_d"
done
if [[ -n "$_gst_sys" ]]; then
  export GST_PLUGIN_SYSTEM_PATH_1_0="${GST_PLUGIN_SYSTEM_PATH_1_0:+${GST_PLUGIN_SYSTEM_PATH_1_0}:}$_gst_sys"
fi

BIN="$HOME/.local/opt/Glimium/glimium"
APPIMAGE_CAND="$HOME/.local/opt/Glimium/Glimium.AppImage"
if [[ "${GLIMIUM_USE_APPIMAGE:-}" == "1" && -f "$APPIMAGE_CAND" ]]; then
  export APPIMAGE_EXTRACT_AND_RUN=1
  exec "$APPIMAGE_CAND" "$@"
fi
if [[ -f "$BIN" ]] && LC_ALL=C grep -aobU $'\x41\x49\x02' "$BIN" >/dev/null 2>&1; then
  export APPIMAGE_EXTRACT_AND_RUN=1
fi
exec "$BIN" "$@"
