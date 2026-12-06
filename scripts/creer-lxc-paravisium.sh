#!/usr/bin/env bash
# Crée un CT Proxmox dédié « Paravisium » (à lancer SUR l’hôte Proxmox, root).
# Aujourd’hui l’hôte n’est pas joignable en SSH depuis ce PC — garde ce script pour le jour J.
#
# Usage (sur le nœud PVE) :
#   bash creer-lxc-paravisium.sh
#
# Paramètres (surchargeables) :
#   CTID=120  IP=192.168.1.120  BRIDGE=vmbr0  STORAGE=local-lvm  MEMORY=2048
set -euo pipefail

# Sur le nœud PVE : root@192.168.1.2 (pas .50 — c’est le PC Ubuntu).
CTID="${CTID:-120}"
HOSTNAME="${HOSTNAME_CT:-paravisium}"
IP="${IP:-192.168.1.120}"
GW="${GW:-192.168.1.254}"
BRIDGE="${BRIDGE:-vmbr0}"
STORAGE="${STORAGE:-local-lvm}"
MEMORY="${MEMORY:-2048}"
CORES="${CORES:-2}"
DISK="${DISK:-16}"
TEMPLATE="${TEMPLATE:-local:vztmpl/debian-12-standard_12.12-1_amd64.tar.zst}"

command -v pct >/dev/null || { echo "À lancer sur Proxmox (pct introuvable). ex: ssh root@192.168.1.2"; exit 1; }

if pct status "$CTID" &>/dev/null; then
  echo "CT $CTID existe déjà : $(pct status "$CTID")"
  exit 0
fi

echo "→ Création CT $CTID ($HOSTNAME) $IP/24…"
pct create "$CTID" "$TEMPLATE" \
  --hostname "$HOSTNAME" \
  --memory "$MEMORY" \
  --cores "$CORES" \
  --rootfs "${STORAGE}:${DISK}" \
  --net0 "name=eth0,bridge=${BRIDGE},ip=${IP}/24,gw=${GW}" \
  --nameserver 1.1.1.1 \
  --features nesting=1,keyctl=1 \
  --unprivileged 1 \
  --onboot 1 \
  --start 1

echo "→ Docker + rsync…"
pct exec "$CTID" -- bash -c '
  apt-get update
  apt-get install -y ca-certificates curl rsync openssh-server
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
  apt-get update && apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
  mkdir -p /opt/paravisium
'

echo "✓ CT $CTID prêt. Ensuite :"
echo "  1. Copier la stack : rsync deploy/paravisium-lxc/ root@${IP}:/opt/paravisium/"
echo "  2. Copier le tunnel JSON + sites"
echo "  3. cd /opt/paravisium && docker compose up -d"
echo "  4. Arrêter l’ancienne stack Paravisium sur CT 100 si tu migres"
