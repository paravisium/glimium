# Glimium pour les développeurs

**Paravisium** (projet indépendant) édite **Glimium** (app gratuite) et le cercle **Klenium** (membres / donateurs, sans paywall). Voir [MARQUES.md](MARQUES.md) et [PARAVISIUM-MODELE.md](PARAVISIUM-MODELE.md). Site : `paravisium-site/`.

Glimium est une messagerie et un réseau social **sans serveur central**, bâtis sur Nostr.
Tout ce que fait l'appli, tu peux le faire aussi : héberger un morceau du réseau, écrire un
bot, construire ton propre client. Aucune autorisation à demander.

## Par où commencer

| Je veux… | Tuto | Code |
|---|---|---|
| héberger un **relais** (gratuit sur Cloudflare, ou sur mon serveur) | [DEV-RELAIS.md](DEV-RELAIS.md) | `tools/relay-worker` |
| créer un **bot** (jeux, rappels, annonces, service…) | [DEV-BOTS.md](DEV-BOTS.md) | `tools/glimium-bot` |
| offrir un **relais d'appel** (appels en 4G / derrière une box) | [TUTO-RELAIS-APPELS.md](TUTO-RELAIS-APPELS.md) | `tools/turn-worker` |
| comprendre le **protocole** (kinds, chiffrement, appels, effets) | [GLIMIUM-PROTOCOLE.md](GLIMIUM-PROTOCOLE.md) | `src/core/chat` |

## Les briques, en une phrase chacune

- **Identité** : une paire de clés Nostr (secp256k1). Pas de numéro de téléphone, pas d'e-mail.
- **Publications** : événements Nostr signés (kind 1…), copiés sur plusieurs relais.
- **Messages privés** : NIP-17 (rumeurs kind 14/15) scellés NIP-44 et enveloppés NIP-59
  (kind 1059, clé jetable) : le relais ne voit ni l'expéditeur ni le contenu.
- **Signaux Glimium** (vu, écrit…, effets/wizz, appels) : rumeurs supplémentaires dans la même
  enveloppe, avec une expiration NIP-40 pour que les relais les oublient.
- **Photos et fichiers** : chiffrés AES-GCM sur l'appareil, déposés sur des serveurs Blossom ;
  la clé ne voyage que dans le message chiffré.
- **Appels** : WebRTC chiffré (DTLS-SRTP) ; direct, IPv6, ou relais TURN (le tien, celui d'un
  ami, ou un Worker Cloudflare).
- **Modération** : signalements NIP-56 pondérés par la confiance (contacts, contacts de
  contacts), filtrage des contenus sensibles sur l'appareil.

## Règles du jeu

- Logiciel libre. Les identifiants de protocole déjà publiés (kinds, tags) ne changent pas.
- Ne publie jamais de clé secrète, ni dans un dépôt, ni dans un ticket, ni dans des logs.
- Un relais ou un bot que tu héberges ne peut pas lire les messages privés : ne promets pas
  le contraire à tes utilisateurs, et ne cherche pas à contourner le chiffrement.
