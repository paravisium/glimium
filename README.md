<div align="center">

<img src="public/icon-192.png" alt="Glimium" width="96" height="96" />

# Glimium

**Free, end-to-end encrypted messaging & social network — no central server required.**

[![Version](https://img.shields.io/badge/Release-v0.2.15-d4a054?style=for-the-badge)](https://glimium.paravisium.com/releases/)
[![Downloads](https://img.shields.io/badge/Native_Apps-Android_%C2%B7_Linux_%C2%B7_Windows_%C2%B7_Apple-2b2f3a?style=for-the-badge)](https://glimium.paravisium.com/releases/)
[![E2E Encrypted](https://img.shields.io/badge/E2E_Encrypted-NIP--17_%2F_44_%2F_59-1f6feb?style=for-the-badge)](#security--privacy)
[![Built-in Tor](https://img.shields.io/badge/Ghost_Mode-Built--in_Tor-7c3aed?style=for-the-badge)](#security--privacy)
[![Free Forever](https://img.shields.io/badge/Paywalls-None_(100%25_Free)-2ea043?style=for-the-badge)](#paravisium-spirit)

[**🇬🇧 English**](#-english) &nbsp;·&nbsp; [**🇫🇷 Français**](#-français) &nbsp;·&nbsp; [Website](https://glimium.paravisium.com/) &nbsp;·&nbsp; [Releases & SHA256SUMS](https://glimium.paravisium.com/releases/) &nbsp;·&nbsp; [Klenium Key](https://paravisium.com/klenium.html)

</div>

---

## 🇬🇧 English

### Why Glimium?

Most apps force you to choose between **privacy** and **usability**. Glimium combines both in one lightweight, open app:

- **Decentralized by design** — Built on Nostr relays (`wss://relay.paravisium.com`, plus any relay you add). No single company can shut it down or lock your account.
- **Private by default** — End-to-end encrypted direct messages, groups, files, and calls. Your follow list stays private. No phone number, no email, no tracking.
- **Alive & human** — Classic MSN-style wizzes and screen effects, live mood/music status, smooth social feed with inline video playback and highlighted replies.
- **Free for everyone** — Published by **Paravisium**, an independent project funded by donations — **zero ads, zero paywalls**.

---

### Download & Platforms

> **Native apps only (no Web/PWA):** for security, Glimium is distributed exclusively as signed native applications so your cryptographic keys never depend on JavaScript served dynamically by a web server.

| Platform | Package | Auto-Updates | Status |
|---|---|---|---|
| **Android** | Release APK (`app.glimium`) with **built-in Tor** | In-app prompt | ✅ Ready |
| **Linux Desktop** | Signed `AppImage` & `.deb` with **built-in Tor (Arti)** | Signed Tauri updater | ✅ Ready |
| **Windows Desktop** | Signed NSIS Installer (`-setup.exe`) with **built-in Tor (Arti)** | Signed Tauri updater | ✅ Ready |
| **macOS** | Universal `.dmg` (Intel & Apple Silicon) | Manual | ✅ Available |
| **iPhone / iPad** | Native `.ipa` (unsigned, sideload via AltStore / SideStore) | Manual | ✅ Available |

> Download binaries & verify **minisign-signed `SHA256SUMS`** at **[glimium.paravisium.com/releases](https://glimium.paravisium.com/releases/)**.

---

### Key Features

#### 💬 Messaging & Groups
- **End-to-end encrypted DMs & groups** (NIP-17 / NIP-44 / NIP-59) with per-member encryption.
- **15 interactive wizzes & screen effects** with sound and physics (shake, confetti, hearts, disco, boom, knock, kiss, LOL, UFO suction, cracked glass, dance…).
- **Rich essentials**: read receipts, typing indicators, emoji reactions, delete for everyone, compressed photos, voice notes, and encrypted file transfers (Blossom).
- **Vanishing messages** (1 min or 5 min after reading) with **mutual-consent privacy** (screenshots & ephemeral media downloads are blocked by default and require both sides to agree).
- **Groups** with E2E-encrypted avatars, topics, admins, and one-tap invite links (`GLM1-…`).

#### 🌐 Social Feed
- **Clean, fast feed** with *For You* (tunable local ranking), *Recent* tabs, **Glimium Flow** quick-scroll view, and quote reposts.
- **Inline video playback** right in the feed (auto-pause on scroll, fullscreen lightbox on demand) and image lightbox with 100%–400% zoom.
- **Highlighted top replies** directly under posts (thread-line preview) and collapsible long posts (*Read more*).
- **Private follows** (encrypted `kind: 30000` — nobody on the public network can scrape who you follow).
- **MSN-style live status** (mood + currently playing track via NIP-38).

#### 📞 Encrypted Calls
- **Voice & video calls** (WebRTC) with optional friend/self-hosted TURN relay so your IP stays hidden.

#### 🛡️ Security & Privacy
- **12-word recovery vault** — you own your cryptographic keys; no account recovery via Big Tech.
- **PIN lock screen & Klenium hardware key** — hardware keystore backed on Android + optional **Klenium ESP32-C3** physical key (USB-C / BLE) with single-use sealed unlock challenges.
- **Panic code** — unlocks a clean decoy account while quietly queuing a delayed alert to trusted contacts.
- **Discreet mode** — hide a secret message inside innocent text (SMS, email, etc.) with passphrase or shared-key reveal.
- **Ghost mode (built-in Tor, zero external app)** — routes traffic through embedded **Arti** (Desktop) or embedded **Tor `libtor.so`** (Android, no Orbot needed) with strict WebRTC leak protection.
- **Hardened verification** — systematic Schnorr BIP-340 signature verification on all relay paths (`subscribe`, `get`, `query`, `ingestEvent`), voice room ACLs, and minisign-signed `SHA256SUMS`.
- **On-device safety** — local NSFW/gore media filter, Web-of-Trust moderation, mute & block lists.

#### 🤖 Bots & Self-Hosted Relays
- **Encrypted bot kit** (`tools/glimium-bot/`) — zero-dependency Node ≥ 22 SDK with strict Schnorr verification and DNS-resolving anti-SSRF protection.
- **Free Cloudflare Worker relay** (`tools/relay-worker/`) — deploy your own Nostr relay in 2 minutes using SQLite Durable Objects on Cloudflare's free tier.

---

### Quick Start (Developers)

```bash
# Install dependencies
npm install

# Start local dev server (http://localhost:5173)
npm run dev

# Run the full test suite (171 tests)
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

# Build the web application
npm run build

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

[Site & Présentation](https://glimium.paravisium.com/) &nbsp;·&nbsp; [Téléchargements & SHA256SUMS](https://glimium.paravisium.com/releases/) &nbsp;·&nbsp; [Clé Klenium](https://paravisium.com/klenium.html)

</div>

### Pourquoi Glimium ?

La plupart des applis imposent de choisir entre **vie privée** et **plaisir d'utilisation**. Glimium réunit les deux dans une seule application libre et légère :

- **Décentralisé par nature** — Basé sur des relais Nostr (`wss://relay.paravisium.com`, plus tous ceux que tu veux ajouter). Personne ne peut couper le réseau ni supprimer ton compte.
- **Privé par défaut** — Messages privés, groupes, fichiers et appels chiffrés de bout en bout. Tes abonnements restent privés. Aucun numéro de téléphone, aucun e-mail, aucun pistage.
- **Vivant et chaleureux** — Wizz et effets d'écran façon MSN, statut humeur/musique en direct, fil social fluide avec lecture vidéo intégrée et aperçu de la meilleure réponse.
- **Gratuit pour tout le monde** — Édité par **Paravisium**, projet indépendant financé par les dons — **zéro pub, zéro paywall**.

---

### Téléchargements & Plateformes

> **Applications natives uniquement (plus de Web/PWA) :** par choix de sécurité, Glimium est distribué exclusivement en applications natives signées afin que tes clés cryptographiques ne dépendent jamais d'un JavaScript servi par un serveur web.

| Plateforme | Format | Mises à jour | Statut |
|---|---|---|---|
| **Android** | APK (`app.glimium`) avec **Tor intégré (sans Orbot)** | Notification intégrée | ✅ Disponible |
| **Linux Bureau** | `AppImage` signé & `.deb` avec **Tor intégré (Arti)** | Automatiques signées (Tauri) | ✅ Disponible |
| **Windows Bureau** | Installateur NSIS signé (`-setup.exe`) avec **Tor intégré (Arti)** | Automatiques signées (Tauri) | ✅ Disponible |
| **macOS** | `.dmg` universel (Intel & Apple Silicon) | Manuelles | ✅ Disponible |
| **iPhone / iPad** | `.ipa` natif (non signé, sideload via AltStore / SideStore) | Manuelles | ✅ Disponible |

> Tous les binaires et les empreintes **`SHA256SUMS` signées minisign** sont disponibles sur **[glimium.paravisium.com/releases](https://glimium.paravisium.com/releases/)**.

---

### Fonctionnalités principales

#### 💬 Messagerie & Groupes
- **Messages privés et groupes chiffrés de bout en bout** (NIP-17 / NIP-44 / NIP-59).
- **15 wizz et effets interactifs** avec sons et animations sur l'écran (tremblement, confettis, cœurs, disco, boum, toc toc, bisou, OVNI qui aspire, vitre fêlée, danse…).
- **Tout l'essentiel** : accusés « vu », « en train d'écrire… », réactions, suppression pour tous, photos compressées, vocaux et envoi de fichiers chiffrés (Blossom).
- **Messages éphémères** (1 min ou 5 min après lecture) avec **accord mutuel de confidentialité** (captures d'écran et téléchargement de médias éphémères bloqués par défaut, nécessitant l'accord des deux côtés).
- **Groupes** avec photos de profil chiffrées E2E, sujets, administrateurs et liens d'invitation (`GLM1-…`).

#### 🌐 Fil social
- **Fil rapide et lisible** : onglets *Pour vous* (classement local réglable) et *Récents*, vue rapide **Glimium Flow**, citations de posts, textes longs repliables (*Voir plus*) et hashtags cliquables.
- **Lecture vidéo directe dans le fil** (pause automatique au défilement + agrandissement en lightbox) et visionneuse photo avec zoom jusqu'à 400 %.
- **Aperçu de la meilleure réponse** directement sous les publications (façon X, avec fil vertical reliant les avatars).
- **Abonnements privés** (`kind: 30000` chiffré) : personne ne peut espionner qui tu suis.
- **Statut façon MSN** : humeur + morceau en écoute (NIP-38).

#### 📞 Appels chiffrés
- **Appels vocaux et vidéo** (WebRTC) avec relais d'appel optionnel entre amis pour ne jamais exposer ton adresse IP.

#### 🛡️ Sécurité & Confidentialité
- **Coffre de 12 mots** : tu es le seul propriétaire de tes clés.
- **Verrouillage PIN & clé matérielle Klenium** : Keystore matériel sur Android + support optionnel de la clé physique **Klenium (ESP32-C3 USB-C / BLE)** à défi scellé à usage unique.
- **Code de panique** : ouvre un compte leurre vide tout en programmant une alerte différée vers tes proches.
- **Mode discret** : cache un message secret dans un texte banal (SMS, e-mail, autre appli), révélé par phrase secrète ou clé partagée.
- **Mode fantôme (Tor intégré, zéro appli externe)** : passe par **Arti** embarqué (bureau) ou **Tor `libtor.so`** embarqué (Android, sans Orbot) avec blocage strict des fuites IP WebRTC.
- **Durcissement cryptographique** : vérification systématique des signatures Schnorr BIP-340 sur tous les chemins relais (`subscribe`, `get`, `query`, `ingestEvent`), ACL sur les salons vocaux et `SHA256SUMS` signés minisign.
- **Protection locale** : filtre médias sensibles sur l'appareil, modération par cercle de confiance (WoT), blocage et sourdine.

#### 🤖 Bots & Relais auto-hébergés
- **Kit bots chiffrés** (`tools/glimium-bot/`) : SDK Node ≥ 22 sans dépendance avec vérification Schnorr stricte et protection anti-SSRF par résolution DNS.
- **Relais gratuit sur Cloudflare Workers** (`tools/relay-worker/`) : monte ton propre relais Nostr en 2 minutes avec stockage SQLite inclus dans le plan gratuit.

---

### Lancer en local (Développeurs)

```bash
# Installer les dépendances
npm install

# Serveur de développement (http://localhost:5173)
npm run dev

# Lancer la suite de tests (171 tests)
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

# Compiler la version web
npm run build

# Déployer son propre relais Nostr gratuit sur Cloudflare Workers
cd tools/relay-worker && npm install && npx wrangler login && npx wrangler deploy
```

</details>

---

### Paravisium & Licence

Glimium est la première application de **Paravisium** (projet indépendant, dons, comptes publics, indépendance totale).
Plus d'infos sur **[paravisium.com](https://paravisium.com)** et dans [docs/MARQUES.md](docs/MARQUES.md).

Code publié ouvertement pour lecture, audit et contribution — sans dépendance obligatoire à un géant du cloud.
