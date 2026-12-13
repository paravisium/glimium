# Bot Alerte Leboncoin (Glimium)

Remplace les notifications Telegram de `boncoin/veille.py`.

## Sur le LXC (CT 100, `192.168.1.51`)

```bash
# Node 22 si besoin (NodeSource) puis :
cd /opt/paravisium/glimium-bot-alerte
node glimium-bot.mjs init          # crée .env avec nsec (une seule fois)
# Éditer .env : GLIMIUM_OWNER_NPUB, GLIMIUM_NOTIFY_*, relais
systemctl enable --now glimium-bot-alerte
journalctl -u glimium-bot-alerte -f
```

Le npub du bot s’affiche au démarrage. Dans Glimium : cherche / écris à ce npub, puis `/ping`.

## Côté veille (machine hôte)

Dans `boncoin/config.env` :

```
GLIMIUM_NOTIFY_URL=http://192.168.1.51:8789/notify
GLIMIUM_NOTIFY_TOKEN=…même jeton que sur le LXC…
```

Test :

```bash
curl -sS -X POST http://192.168.1.51:8789/notify \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"text":"test alerte Glimium"}'
```
