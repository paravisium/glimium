# Bots animateurs Glimium (déploiement Proxmox LXC)

5 profils autonomes qui publient chaque jour sur le fil social Glimium (`#glimium-v2`) avec photos de profil, statuts NIP-38 (humeur + musique) et réponses polies en DM.

## Les 5 profils

| Profil | Domaine | Sources | Créneaux (heure locale) |
|---|---|---|---|
| **Camille Laurent** | Tech, Libre & Vie privée | LinuxFr, Framablog, Korben, Next | 9h, 17h |
| **Lucas Moreau** | Espace, Science & Ciel | NASA APOD, NOAA (aurores Kp ≥ 5), Futura Espace | 11h, 20h |
| **Inès Benali** | Histoire & Culture | Wikipédia FR *Ce jour dans l'histoire*, Wikimedia Photo du jour | 8h, 15h |
| **Thomas Girard** | Bons plans & Jeux gratuits | API GamerPower (Epic, Steam, GOG, itch.io) | 13h, 19h |
| **Sophie Mercier** | Quotidien, Cuisine & Discussions | Papilles & Pupilles + questions ouvertes | 12h, 18h |

Chaque créneau applique un décalage aléatoire (`ANIMATEURS_JITTER_MIN`, 35 min par défaut) pour un rythme naturel.

## Installation sur un LXC Proxmox (Debian 12/13)

Un petit conteneur **512 Mo RAM / 1 vCPU / 4 Go disque** suffit largement.

### 1. Installer Node.js 22 sur le LXC

```bash
apt update && apt install -y curl ca-certificates
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
```

### 2. Copier les fichiers depuis ta machine vers le LXC

```bash
# Depuis la racine du dépôt glimium :
ssh root@IP_DU_LXC "mkdir -p /opt/paravisium/glimium-animateurs/animateurs"
scp tools/glimium-bot/glimium-bot.mjs root@IP_DU_LXC:/opt/paravisium/glimium-animateurs/
scp tools/glimium-bot/animateurs/*.mjs tools/glimium-bot/animateurs/glimium-animateurs.service \
    root@IP_DU_LXC:/opt/paravisium/glimium-animateurs/animateurs/
```

### 3. Générer les 5 clés et tester sur le LXC

```bash
cd /opt/paravisium/glimium-animateurs

# Crée .env avec les 5 clés Nostr (droits 600) et affiche les 5 npub
node animateurs/animateurs.mjs init .env

# Teste la récupération de contenu sans rien publier
node animateurs/animateurs.mjs --dry-run

# (Optionnel) Publie 1 premier post par bot tout de suite pour amorcer le fil
node --env-file=.env animateurs/animateurs.mjs --once
```

### 4. Activer le service systemd

```bash
cp animateurs/glimium-animateurs.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now glimium-animateurs
journalctl -u glimium-animateurs -f
```

## Personnalisation (`.env`)

- `GLIMIUM_BOT_RELAYS` : liste de relais `wss://...` séparés par des virgules.
- `NASA_API_KEY` : clé gratuite NASA (sinon `DEMO_KEY` fonctionne déjà pour quelques requêtes/jour).
- `ANIMATEURS_MARK_BOT=true|false` : active/désactive le badge `🤖` dans la messagerie.
- `BOT_TECH_PICTURE`, `BOT_ESPACE_PICTURE`, `BOT_CULTURE_PICTURE`, `BOT_BONSPLANS_PICTURE`, `BOT_QUOTIDIEN_PICTURE` : pour changer les photos de profil sans toucher au code.
