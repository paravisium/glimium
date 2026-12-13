# Déployer Paravisium — LXC + tunnel

**Plus de Cloudflare Pages.** Paravisium vit sur ton Proxmox, derrière un tunnel Cloudflare
(DNS seulement chez Cloudflare ; le contenu est chez toi).

## Carte des hôtes

| Hôte | Contenu |
|------|---------|
| `paravisium.com` / `www` | Site Paravisium (`paravisium-site/`) |
| `glimium.paravisium.com` | Web app + `/releases/` (mises à jour) |
| `code.paravisium.com` | Stub forge (Gitea / forge maison à brancher plus tard) |

Tunnel : `paravisium-web` → `809cf1b2-2b78-4b69-9a3c-7a149beccdea.cfargotunnel.com`

## Où ça tourne

| | |
|--|--|
| **Proxmox** | `192.168.1.2` (UI `:8006`) |
| **CT** | **100** `laconfrerie-web` → `192.168.1.51` (LXC commun avec La Confrérie, clé `~/.ssh/laconfrerie_lxc100`) |
| **Stack** | `/opt/paravisium/` (`paravisium-nginx` + `paravisium-tunnel`) |
| **Réseau Docker** | `172.21.0.0/16` |

CT **115** `paravisium-control` (`192.168.1.115`) = autre service (contrôle / connecteur), pas le site web.

## DNS (CLI, sans dashboard)

```bash
bash scripts/dns-paravisium-tunnel.sh
```

Pointe `@`, `www`, `glimium`, `code` en **CNAME proxied** vers  
`809cf1b2-2b78-4b69-9a3c-7a149beccdea.cfargotunnel.com`  
(via le cert cloudflared du CT **115**, zone `paravisium.com`). Les MX/TXT email sont conservés.

## Publier

```bash
# Site Paravisium + stub code (+ optionnel rebuild Glimium)
bash scripts/deploy-paravisium.sh
bash scripts/deploy-paravisium.sh --glimium

# Binaires / info.json mises à jour
bash scripts/publier-sur-lxc.sh --avec-apk
```

`publier-sur-lxc.sh` écrit dans `/opt/paravisium/sites/glimium/` (même machine).

## CT dédié

Depuis le 12/12/2026, tout tourne sur le **CT 100** (sites, tunnel, `glimium-node`, bots). L’ancien **CT 120** est arrêté côté services (à supprimer une fois la migration validée). `scripts/creer-lxc-paravisium.sh` n’est plus utilisé.

## Forge `code.paravisium.com`

UI type forge (navigation de fichiers style GitHub) + sources **filtrées** :

```bash
bash scripts/publier-code-forge.sh
# ou : npm run deploy:code
```

Exclut secrets, `.env`, clés, keystores, `node_modules`, builds, etc. Scan anti-fuite avant envoi.
URL : https://code.paravisium.com/repos/glimium/

Plus tard : Gitea / Forgejo derrière le même hôte si tu veux issues / PR.

## Email

Email Routing Cloudflare reste sur la zone (DNS). Destination + règle `contact@` à valider
dans le dashboard.

## Ancien Pages

Projets Pages `paravisium` et `glimium-web` : à supprimer (ou déjà retirés). Ne plus utiliser
`wrangler pages deploy` pour Paravisium.
