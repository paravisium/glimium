#!/usr/bin/env bash
# code.paravisium.com : page d’accueil + lien GitHub (plus de sources hébergées ici).
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${PARAVISIUM_LXC_HOST:-root@192.168.1.51}"
KEY="${PARAVISIUM_LXC_KEY:-$HOME/.ssh/laconfrerie_lxc100}"
REMOTE="/opt/paravisium/sites/code"
SSH=(ssh -i "$KEY" -o BatchMode=yes "$HOST")

ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
info() { printf '\033[36m•\033[0m %s\n' "$*"; }

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

info "Page GitHub (sans sources)…"
cp -a paravisium-site/code-forge/. "$STAGE/"
# Ne plus publier d’arbre source
rm -rf "$STAGE/repos/glimium/src" "$STAGE/repos/glimium/tree.json"
rm -f "$STAGE/assets/browse.js" "$STAGE/assets/i18n.js"

info "Envoi vers $HOST:$REMOTE…"
"${SSH[@]}" "mkdir -p $REMOTE"
rsync -az --delete -e "ssh -i $KEY -o BatchMode=yes" "$STAGE/" "$HOST:$REMOTE/"
"${SSH[@]}" "chmod -R u=rwX,go=rX $REMOTE; docker restart paravisium-nginx >/dev/null"
ok "https://code.paravisium.com/  →  https://github.com/paravisium/Glimium"
