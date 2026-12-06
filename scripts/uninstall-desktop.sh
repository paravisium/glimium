#!/usr/bin/env bash
# Retire Glimium bureau (installation utilisateur). Tes données restent dans ~/.local/share/app.glimium.
set -eu
rm -rf "$HOME/.local/opt/Glimium"
rm -f "$HOME/.local/bin/glimium" "$HOME/.local/share/applications/glimium.desktop"
for size in 32 64 128 256 512; do rm -f "$HOME/.local/share/icons/hicolor/${size}x${size}/apps/glimium.png"; done
command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" >/dev/null 2>&1 || true
echo "✓ Glimium bureau retiré. Tes données sont toujours dans ~/.local/share/app.glimium"
