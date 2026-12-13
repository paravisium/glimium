<div align="center">

<img src="public/icon-192.png" alt="Glimium" width="96" height="96" />

# Glimium

**Free, end-to-end encrypted messaging & social network — no central server required.**

[![Web App](https://img.shields.io/badge/Web_App-glimium.paravisium.com-d4a054?style=for-the-badge)](https://glimium.paravisium.com)
[![Downloads](https://img.shields.io/badge/Downloads-All_Platforms-2b2f3a?style=for-the-badge)](https://glimium.paravisium.com/releases/)
[![E2E Encrypted](https://img.shields.io/badge/E2E_Encrypted-NIP--17_%2F_44_%2F_59-1f6feb?style=for-the-badge)](#security--privacy)
[![Free Forever](https://img.shields.io/badge/Paywalls-None_(100%25_Free)-2ea043?style=for-the-badge)](#paravisium)

[**🇬🇧 English**](#-english) &nbsp;·&nbsp; [**🇫🇷 Français**](#-français) &nbsp;·&nbsp; [Presentation](https://glimium.paravisium.com/presentation.html) &nbsp;·&nbsp; [Releases](https://glimium.paravisium.com/releases/) &nbsp;·&nbsp; [Source Forge](https://code.paravisium.com/repos/glimium/)

</div>

---

## 🇬🇧 English

### Why Glimium?

Most apps force you to choose between **privacy** and **usability**. Glimium combines both in one lightweight, open app:

- **Decentralized by design** — Built on Nostr relays (`wss://relay.paravisium.com`, `wss://relay.qnz.fr`, plus any relay you add). No single company can shut it down or lock your account.
- **Private by default** — End-to-end encrypted direct messages, groups, files, and calls. Your follow list stays private. No phone number, no email, no tracking.
- **Alive & human** — Classic MSN-style wizzes and screen effects, live mood/music status, smooth social feed with inline video playback and highlighted replies.
- **Free for everyone** — Published by **Paravisium**, an independent project funded by donations — **zero ads, zero paywalls**.

---

### Download & Platforms

| Platform | Package | Auto-Updates | Status |
|---|---|---|---|
| **Web / PWA** | [glimium.paravisium.com](https://glimium.paravisium.com) | Automatic | ✅ Ready |
| **Android** | Signed Release APK (`app.glimium`) | In-app prompt | ✅ Ready |
| **Linux Desktop** | Signed `AppImage` & `.deb` | Signed Tauri updater | ✅ Ready |
| **Windows Desktop** | Signed NSIS Installer (`-setup.exe`) & Portable `.zip` | Signed Tauri updater | ✅ Ready |
| **iPhone / iPad** | Safari → *Add to Home Screen* (PWA) | Automatic | ✅ Ready |
| **macOS** | Native bundle | — | 🔜 Planned |

> Download the latest binaries at **[glimium.paravisium.com/releases](https://glimium.paravisium.com/releases/)**.

---

### Key Features

#### 💬 Messaging & Groups
- **End-to-end encrypted DMs & groups** (NIP-17 / NIP-44 / NIP-59) with per-member encryption.
- **15 interactive wizzes & screen effects** with sound and physics (shake, confetti, hearts, disco, boom, knock, kiss, LOL, UFO suction, cracked glass, dance…).
- **Rich essentials**: read receipts, typing indicators, emoji reactions, delete for everyone, compressed photos, voice notes, and encrypted file transfers (Blossom).
- **Vanishing messages** (1 min or 5 min after reading) with anti-copy & anti-download guards.
- **Groups** with topics, admins, and one-tap invite links (`GLM1-…`).

#### 🌐 Social Feed
- **Clean, fast feed** with *For You* (tunable local ranking) and *Recent* tabs.
- **Inline video playback** right in the feed (auto-pause on scroll, fullscreen lightbox on demand) and image lightbox with 100%–400% zoom.
- **Highlighted top replies** directly under posts (thread-line preview) and collapsible long posts (*Read more*).
- **Private follows** (encrypted `kind: 30000` — nobody on the public network can scrape who you follow).
- **MSN-style live status** (mood + currently playing track via NIP-38).

#### 📞 Encrypted Calls
- **Voice & video calls** (WebRTC) with optional friend/self-hosted TURN relay so your IP stays hidden.

#### 🛡️ Security & Privacy
- **12-word recovery vault** — you own your cryptographic keys; no account recovery via Big Tech.
- **PIN lock screen** (hardware keystore backed on Android) with configurable auto-lock delay.
- **Panic code** — unlocks a clean decoy account while quietly queuing a delayed alert to trusted contacts.
- **Discreet mode** — hide a secret message inside innocent text (SMS, email, etc.) with passphrase or shared-key reveal.
- **Ghost mode** — routes traffic through Tor (desktop) or Orbot (Android) with WebRTC leak protection.
- **On-device safety** — local NSFW/gore media filter, Web-of-Trust moderation, mute & block lists.

#### 🤖 Bots & Self-Hosted Relays
- **Encrypted bot kit** (`tools/glimium-bot/`) — zero-dependency Node ≥ 22 SDK for private alerts, reminders, or social feed bots.
- **Free Cloudflare Worker relay** (`tools/relay-worker/`) — deploy your own Nostr relay in 2 minutes using SQLite Durable Objects on Cloudflare's free tier.

---

### Quick Start (Developers)

```bash
# Install dependencies
npm install

# Start local dev server (http://localhost:5173)
npm run dev

# Run the full test suite (160 tests)
npm test

# Production web build
npm run build
```

<details>
<summary><strong>Build for Android, Linux, Windows & Relays</strong></summary>

```bash
# Android APK (debug / release)
npm run apk
npm run apk:release

# Linux desktop (AppImage + .deb)
bash scripts/install-desktop.sh

# Windows x64 (signed NSIS installer + portable zip, from Linux via MinGW + NSIS)
npm run desktop:windows

# Publish all platforms to Paravisium LXC
bash scripts/publier-sur-lxc.sh --avec-apk --avec-bureau --avec-windows

# Deploy your own free Nostr relay on Cloudflare Workers
cd tools/relay-worker && npm install && npx wrangler login && npx wrangler deploy
```

</details>

<details>
<summary><strong>Project Structure</strong></summary>

```text
src/
├── core/
│   ├── chat/            # NIP-17/44/59 messaging engine & Blossom encrypted media
│   ├── call/            # WebRTC encrypted calls & TURN helpers
│   ├── crypto/          # Vault, PIN, panic code, discreet mode, PoW
│   ├── network/         # Relay pool, priority relays, dead drops, private follows
│   └── safety/          # On-device media classifier & WoT moderation
├── features/
│   ├── feed/            # Social feed, NoteCard, inline video, top replies, threads
│   ├── messages/        # DMs, groups, topics, wizzes & effects
│   ├── call/            # Voice/video call UI
│   ├── studio/          # Media composer & publisher
│   ├── resilience-hub/  # Security, relays, ghost mode, invites
│   └── settings/        # Preferences, appearance, signed updater
├── store/               # Zustand state (app, chat, groups, call, safety, status)
└── ui/                  # Shared components (Lightbox, SafeMedia, RichText, Avatar)
src-tauri/               # Desktop shell (Linux & Windows) + signed updater
android/                 # Capacitor shell + native InboxService & Hardware Keystore
tools/
├── glimium-bot/         # Zero-dep encrypted bot SDK & feed animator bots
├── relay-worker/        # Free Cloudflare Workers SQLite Nostr relay
└── turn-worker/         # Optional WebRTC call relay worker
docs/                    # Protocol specs, relay & bot guides
tests/                   # Security, protocol compliance & regression suite
```

</details>

---

### Paravisium & Spirit

Glimium is the flagship app of **Paravisium** — an independent project funded by donations with public accounts.
Learn more at **[paravisium.com](https://paravisium.com)** · Source code published openly for inspection, audit, and community contributions.

---
---

## 🇫🇷 Français

<div align="center">

**Messagerie et réseau social libres, chiffrés de bout en bout — sans serveur central obligatoire.**

[Ouvrir l'appli Web](https://glimium.paravisium.com) &nbsp;·&nbsp; [Téléchargements](https://glimium.paravisium.com/releases/) &nbsp;·&nbsp; [Présentation](https://glimium.paravisium.com/presentation.html) &nbsp;·&nbsp; [Code source](https://code.paravisium.com/repos/glimium/)

</div>

### Pourquoi Glimium ?

La plupart des applis imposent de choisir entre **vie privée** et **plaisir d'utilisation**. Glimium réunit les deux dans une seule application libre et légère :

- **Décentralisé par nature** — Basé sur des relais Nostr (`wss://relay.paravisium.com`, `wss://relay.qnz.fr`, plus tous ceux que tu veux ajouter). Personne ne peut couper le réseau ni supprimer ton compte.
- **Privé par défaut** — Messages privés, groupes, fichiers et appels chiffrés de bout en bout. Tes abonnements restent privés. Aucun numéro de téléphone, aucun e-mail, aucun pistage.
- **Vivant et chaleureux** — Wizz et effets d'écran façon MSN, statut humeur/musique en direct, fil social fluide avec lecture vidéo intégrée et aperçu de la meilleure réponse.
- **Gratuit pour tout le monde** — Édité par **Paravisium**, projet indépendant financé par les dons — **zéro pub, zéro paywall**.

---

### Téléchargements & Plateformes

| Plateforme | Format | Mises à jour | Statut |
|---|---|---|---|
| **Web / PWA** | [glimium.paravisium.com](https://glimium.paravisium.com) | Automatiques | ✅ Disponible |
| **Android** | APK release signé (`app.glimium`) | Notification intégrée | ✅ Disponible |
| **Linux Bureau** | `AppImage` signé & `.deb` | Automatiques signées (Tauri) | ✅ Disponible |
| **Windows Bureau** | Installateur NSIS signé (`-setup.exe`) & `.zip` portable | Automatiques signées (Tauri) | ✅ Disponible |
| **iPhone / iPad** | Safari → *Sur l'écran d'accueil* (PWA) | Automatiques | ✅ Disponible |
| **macOS** | Paquet natif | — | 🔜 Prévu |

> Tous les binaires sont disponibles sur **[glimium.paravisium.com/releases](https://glimium.paravisium.com/releases/)**.

---

### Fonctionnalités principales

#### 💬 Messagerie & Groupes
- **Messages privés et groupes chiffrés de bout en bout** (NIP-17 / NIP-44 / NIP-59).
- **15 wizz et effets interactifs** avec sons et animations sur l'écran (tremblement, confettis, cœurs, disco, boum, toc toc, bisou, OVNI qui aspire, vitre fêlée, danse…).
- **Tout l'essentiel** : accusés « vu », « en train d'écrire… », réactions, suppression pour tous, photos compressées, vocaux et envoi de fichiers chiffrés (Blossom).
- **Messages éphémères** (1 min ou 5 min après lecture) avec protection anti-copie et anti-téléchargement.
- **Groupes** avec sujets, administrateurs et liens d'invitation (`GLM1-…`).

#### 🌐 Fil social
- **Fil rapide et lisible** : onglets *Pour vous* (classement local réglable) et *Récents*, textes longs repliables (*Voir plus*), hashtags cliquables et bouton **↑** pour remonter.
- **Lecture vidéo directe dans le fil** (pause automatique au défilement + agrandissement en lightbox) et visionneuse photo avec zoom jusqu'à 400 %.
- **Aperçu de la meilleure réponse** directement sous les publications (façon X, avec fil vertical reliant les avatars).
- **Abonnements privés** (`kind: 30000` chiffré) : personne ne peut espionner qui tu suis.
- **Statut façon MSN** : humeur + morceau en écoute (NIP-38).

#### 📞 Appels chiffrés
- **Appels vocaux et vidéo** (WebRTC) avec relais d'appel optionnel entre amis pour ne jamais exposer ton adresse IP.

#### 🛡️ Sécurité & Confidentialité
- **Coffre de 12 mots** : tu es le seul propriétaire de tes clés.
- **Verrouillage par code PIN** (protégé par le Keystore matériel sur Android) avec délai configurable.
- **Code de panique** : ouvre un compte leurre vide tout en programmant une alerte différée vers tes proches.
- **Mode discret** : cache un message secret dans un texte banal (SMS, e-mail, autre appli), révélé par phrase secrète ou clé partagée.
- **Mode fantôme** : passe par Tor (bureau) ou Orbot (Android) avec blocage strict des fuites IP WebRTC.
- **Protection locale** : filtre médias sensibles sur l'appareil, modération par cercle de confiance (WoT), blocage et sourdine.

#### 🤖 Bots & Relais auto-hébergés
- **Kit bots chiffrés** (`tools/glimium-bot/`) : SDK Node ≥ 22 sans dépendance pour recevoir des alertes privées (sans Telegram) ou animer le fil social.
- **Relais gratuit sur Cloudflare Workers** (`tools/relay-worker/`) : monte ton propre relais Nostr en 2 minutes avec stockage SQLite inclus dans le plan gratuit.

---

### Lancer en local (Développeurs)

```bash
# Installer les dépendances
npm install

# Serveur de développement (http://localhost:5173)
npm run dev

# Lancer la suite de tests (160 tests)
npm test

# Build web de production
npm run build
```

<details>
<summary><strong>Compiler Android, Linux, Windows & déployer un relais</strong></summary>

```bash
# Android APK (debug / release)
npm run apk
npm run apk:release

# Bureau Linux (AppImage + .deb)
bash scripts/install-desktop.sh

# Windows x64 (installateur NSIS signé + archive portable .zip depuis Linux)
npm run desktop:windows

# Publier toutes les plateformes sur le LXC Paravisium
bash scripts/publier-sur-lxc.sh --avec-apk --avec-bureau --avec-windows

# Déployer son propre relais Nostr gratuit sur Cloudflare Workers
cd tools/relay-worker && npm install && npx wrangler login && npx wrangler deploy
```

</details>

---

### Paravisium & Licence

Glimium est la première application de **Paravisium** (projet indépendant, dons, comptes publics, indépendance totale).
Plus d'infos sur **[paravisium.com](https://paravisium.com)** et dans [docs/MARQUES.md](docs/MARQUES.md).

Code publié ouvertement pour lecture, audit et contribution — sans dépendance obligatoire à un géant du cloud.
