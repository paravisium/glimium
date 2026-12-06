#!/usr/bin/env bash
# Déploie la fondation Paravisium sur le LXC (tunnel Cloudflare) — PLUS de Pages.
#
#   bash scripts/deploy-paravisium.sh           # www + code stub
#   bash scripts/deploy-paravisium.sh --glimium # + rebuild web app Glimium
#
# Cible : CT 120 Paravisium — root@192.168.1.120:/opt/paravisium
set -euo pipefail
cd "$(dirname "$0")/.."
HOST="${PARAVISIUM_LXC_HOST:-root@192.168.1.120}"
KEY="${PARAVISIUM_LXC_KEY:-$HOME/.ssh/id_ed25519}"
REMOTE="/opt/paravisium"
SSH=(ssh -i "$KEY" -o BatchMode=yes "$HOST")
RSYNC=(rsync -az -e "ssh -i $KEY -o BatchMode=yes")

ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
info() { printf '\033[36m•\033[0m %s\n' "$*"; }

info "Prépare la stack distante…"
"${SSH[@]}" "mkdir -p $REMOTE/{sites/www,sites/glimium/releases,sites/code,nginx,cloudflared}"

# Configs
scp -i "$KEY" -o BatchMode=yes \
  deploy/paravisium-lxc/docker-compose.yml \
  "$HOST:$REMOTE/docker-compose.yml"
scp -i "$KEY" -o BatchMode=yes \
  deploy/paravisium-lxc/nginx.conf \
  "$HOST:$REMOTE/nginx/paravisium.conf"
scp -i "$KEY" -o BatchMode=yes \
  deploy/paravisium-lxc/cloudflared.yml \
  "$HOST:$REMOTE/cloudflared/config.yml"

# Credentials tunnel (déjà sur le LXC)
"${SSH[@]}" "cp -n /root/.cloudflared/809cf1b2-2b78-4b69-9a3c-7a149beccdea.json $REMOTE/cloudflared/ 2>/dev/null || true
  chmod 600 $REMOTE/cloudflared/*.json 2>/dev/null || true"

# Site fondation
info "Site paravisium.com…"
"${RSYNC[@]}" --delete \
  --exclude code-stub --exclude wrangler.toml --exclude LISEZMOI.md \
  paravisium-site/ "$HOST:$REMOTE/sites/www/"

# Stub forge
info "Stub code.paravisium.com…"
"${RSYNC[@]}" --delete paravisium-site/code-stub/ "$HOST:$REMOTE/sites/code/"

# Glimium optionnel
if [[ "${1:-}" == "--glimium" ]]; then
  info "Build Glimium…"
  npm run build >/dev/null
  "${RSYNC[@]}" --delete --exclude releases dist/ "$HOST:$REMOTE/sites/glimium/"
  # Conserver releases si déjà présentes
  "${SSH[@]}" "mkdir -p $REMOTE/sites/glimium/releases"
fi

# Migrer l’ancien glimium vpn-hub → /opt/paravisium si présent
"${SSH[@]}" "
  if [[ -d /opt/vpn-hub/sites/glimium ]] && [[ ! -f $REMOTE/sites/glimium/index.html || -n '${1:-}' ]]; then
    rsync -a /opt/vpn-hub/sites/glimium/releases/ $REMOTE/sites/glimium/releases/ 2>/dev/null || true
  fi
  if [[ -d /opt/vpn-hub/sites/glimium && ! -f $REMOTE/sites/glimium/index.html ]]; then
    rsync -a --exclude releases /opt/vpn-hub/sites/glimium/ $REMOTE/sites/glimium/
  fi
"

info "Arrêt ancienne stack vpn-hub glimium (si présente)…"
"${SSH[@]}" "cd /opt/vpn-hub && docker compose stop nginx-glimium cf-paravisium-web 2>/dev/null || true
  docker rm -f nginx-glimium cf-paravisium-web 2>/dev/null || true
  # Remet compose vpn-hub sans les services glimium (backup déjà fait)
  true"

info "Permissions lecture nginx…"
"${SSH[@]}" "chmod -R u=rwX,go=rX $REMOTE/sites"

info "Démarre /opt/paravisium…"
"${SSH[@]}" "cd $REMOTE && docker compose up -d"

ok "Fondation en ligne (dès que le DNS pointe sur le tunnel) :"
echo "  https://paravisium.com"
echo "  https://www.paravisium.com"
echo "  https://glimium.paravisium.com"
echo "  https://code.paravisium.com"
echo ""
echo "DNS (Cloudflare, zone paravisium.com) — CNAME proxied vers :"
echo "  809cf1b2-2b78-4b69-9a3c-7a149beccdea.cfargotunnel.com"
echo "  pour @ (ou enregistrement CNAME aplati), www, glimium, code"
