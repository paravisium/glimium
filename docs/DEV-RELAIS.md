# Monter un relais Glimium (Nostr)

Un **relais** est un serveur qui garde et transmet les publications et les messages
(chiffrés) des gens qui l'utilisent. Glimium en utilise plusieurs à la fois : si l'un tombe ou
est bloqué, les autres prennent le relais. Plus il y a de relais tenus par des gens différents,
plus personne ne peut faire taire personne.

Ce que ton relais **voit** : les publications publiques, et pour les messages privés seulement
des enveloppes chiffrées (taille, date, destinataire). Il **ne peut pas lire** les messages
privés (chiffrés de bout en bout, NIP-17/44/59).

| | Cloudflare (gratuit) | Ton serveur (VPS) |
|---|---|---|
| Prix | 0 € (plan gratuit Workers) | ~4 €/mois |
| Difficulté | facile, rien à administrer | Linux + Docker |
| Capacité | une communauté (famille, asso, quelques centaines de personnes) | selon la machine |
| Code | `tools/relay-worker` (ce dépôt) | strfry, nostr-rs-relay… |

---

## 1. Relais gratuit sur Cloudflare (recommandé pour commencer)

Le relais de `tools/relay-worker` tourne sur un **Durable Object** Cloudflare avec une base
SQLite intégrée, inclus dans le plan gratuit (100 000 requêtes par jour, 5 Go de stockage).
Les WebSockets « hibernent » quand personne ne parle : quasiment aucun coût au repos.

Il fait :
- NIP-01 (publier, s'abonner), NIP-11 (fiche du relais), NIP-09 (suppression par l'auteur),
  NIP-40 (expiration : les signaux « vu », « écrit… », appels s'effacent tout seuls), NIP-45 (COUNT) ;
- vérification de **toutes** les signatures ;
- profils et listes remplaçables (le plus récent gagne) ;
- **mode privé** : seuls tes membres publient, et seuls les messages privés qui leur sont
  adressés sont acceptés ;
- ménage automatique (rétention configurable, 30 jours par défaut ; profils et listes gardés) ;
- limite de débit par connexion.

### 1.1 Prérequis

- Un compte Cloudflare gratuit : <https://dash.cloudflare.com/sign-up> (ni carte bancaire, ni nom de domaine).
- [Node.js](https://nodejs.org) version 22 ou plus.

### 1.2 Déployer

```bash
cd tools/relay-worker
npm install
npx wrangler login        # ouvre le navigateur pour autoriser
npx wrangler deploy
```

À la fin, Wrangler affiche l'adresse, par exemple `https://glimium-relay.ton-pseudo.workers.dev`.
L'adresse du relais est la même en `wss://` : **`wss://glimium-relay.ton-pseudo.workers.dev`**.

Ouvre l'adresse `https://…` dans un navigateur : une petite page te montre l'adresse à copier.

### 1.3 Le personnaliser

Tout se règle dans `wrangler.toml`, section `[vars]`, puis `npx wrangler deploy` :

| Variable | Rôle | Défaut |
|---|---|---|
| `RELAY_NAME` | nom affiché | Mon relais Glimium |
| `RELAY_DESCRIPTION` | description | … |
| `RELAY_CONTACT` | ton e-mail ou ton npub | vide |
| `RELAY_PUBKEY` | ta clé publique **hex** | vide |
| `ALLOWED_PUBKEYS` | **mode privé** : clés publiques hex des membres, séparées par des virgules | vide = ouvert |
| `RETENTION_DAYS` | durée de conservation des publications et messages | 30 |
| `MAX_EVENT_BYTES` | taille maximale d'un événement | 131072 (128 Ko) |
| `MAX_EVENTS_PER_MINUTE` | envois par connexion et par minute | 120 |

Convertir un npub en hex : `node tools/glimium-bot/glimium-bot.mjs hex npub1…`.

**Relais privé pour ta famille** : mets les clés hex de chacun dans `ALLOWED_PUBKEYS`.
Les inconnus ne peuvent rien y publier ; les messages privés qu'on envoie à tes membres
passent quand même (leur enveloppe est signée par une clé jetable, le relais vérifie le destinataire).

**Ton propre nom de domaine** (facultatif) : tableau de bord Cloudflare → Workers & Pages →
`glimium-relay` → Settings → Domains & Routes → *Add custom domain* (`relais.mondomaine.fr`).

### 1.4 Vérifier

```bash
curl -H 'Accept: application/nostr+json' https://glimium-relay.ton-pseudo.workers.dev
```

Tests complets (sur ta machine, sans rien déployer) :

```bash
npx wrangler dev --port 8787          # relais local
RELAY=ws://127.0.0.1:8787 npm test     # dans un autre terminal
```

### 1.5 Suivre et limiter

- Consommation : tableau de bord → Workers & Pages → `glimium-relay` → Metrics.
- Les données : section Durable Objects du tableau de bord → `Relay` (explorateur SQL).
- Sur le plan gratuit, au-delà du quota du jour, le relais refuse les requêtes jusqu'à minuit
  UTC : jamais de facture surprise.

---

## 2. Relais sur ton serveur (VPS)

Pour une grosse communauté ou un relais toujours sous ton contrôle. Deux logiciels éprouvés :
**strfry** (C++, très rapide) et **nostr-rs-relay** (Rust, simple). Exemple avec nostr-rs-relay
et Caddy (certificat HTTPS automatique), sur Debian/Ubuntu avec Docker, et un nom de domaine
`relais.mondomaine.fr` qui pointe vers le serveur :

```bash
mkdir -p ~/relais/data && cd ~/relais
docker run -d --name relais --restart unless-stopped \
  -p 127.0.0.1:7000:8080 -v "$PWD/data:/usr/src/app/db" scsibug/nostr-rs-relay

sudo apt install caddy
echo 'relais.mondomaine.fr {
  reverse_proxy 127.0.0.1:7000
}' | sudo tee /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Adresse : `wss://relais.mondomaine.fr`. La configuration (nom, liste blanche, limites) se fait
dans un `config.toml` placé dans `data/` : voir la documentation de nostr-rs-relay.

Pour Glimium, garde ces réglages :
- accepter les **kind 1059** (messages privés) et les tags `#p` dans les filtres ;
- honorer **NIP-40** (expiration) : les signaux d'appel et « écrit… » doivent disparaître ;
- taille d'événement ≥ 128 Ko (morceaux de photos en mode confidentiel).

---

## 3. Utiliser ton relais dans Glimium

Glimium → **Réglages** → **Réseau** → *Ajouter un relais* → colle `wss://…`.
L'appli l'annonce à tes contacts (listes NIP-65 et NIP-17) : leurs messages privés pour toi y
arriveront aussi. Donne l'adresse à tes proches pour qu'ils l'ajoutent à leur tour.

---

## 4. Ce qu'un relais doit savoir de Glimium

Le protocole complet est dans `docs/GLIMIUM-PROTOCOLE.md`. En bref :

| Kind | Quoi | Remarque pour un relais |
|---|---|---|
| 0, 3, 10002, 10050 | profil, abonnements, relais, relais de messagerie | remplaçables |
| 1 | publication | |
| 1059 | message privé (enveloppe NIP-59) | signé par une clé jetable ; filtrer par `#p` |
| 1984, 1985 | signalements, étiquettes (modération) | |
| 24242, 27235 | autorisations Blossom / NIP-98 | ne sont pas publiés sur les relais |

Dans les enveloppes 1059, Glimium pose une **expiration NIP-40** sur les signaux :
« écrit… » 120 s, offre d'appel 75 s, fin d'appel 110 s, accusés de lecture et prêts de
relais d'appel 7 jours. Un relais qui les efface à l'heure dite reste léger.
