# Glimium

**Free**, **end-to-end encrypted** messaging and social network — no central server required — published by [Paravisium](https://paravisium.com).

*[Version française → README.md](README.md)*

- **Web / PWA**: [glimium.paravisium.com](https://glimium.paravisium.com)
- **Overview**: [glimium.paravisium.com/presentation.html](https://glimium.paravisium.com/presentation.html)
- **Source**: [code.paravisium.com/repos/glimium](https://code.paravisium.com/repos/glimium/)
- **Downloads**: [glimium.paravisium.com/releases](https://glimium.paravisium.com/releases/)

Free for everyone. Funded by Paravisium / [Klenium](https://paravisium.com) donations and memberships — **no paywalled features**.

---

## Features

### Messaging
- End-to-end encrypted messages (NIP-17 / 44 / 59)
- **15 wizzes and effects** with sound and animation: shake, confetti, hearts, disco, boom, knock, kiss, LOL, bam, idea, peekaboo, UFO, splash, bow, dance
- Effects that **play with the screen** (confetti on bubbles, UFO suction, cracked glass, etc.)
- **Read receipts**, **typing…**, **reactions**, **delete for everyone**
- **Vanishing** messages (1 or 5 minutes after read)
- Photos (compressed), voice notes and files
- Unread badge, clear a conversation
- **Block** / mute a contact

### Groups
- Multi-person chats, end-to-end encrypted (each member gets their own copy)
- **Topics** inside a group
- Admins (promote, demote, add / remove members)
- **Invite links** (`GLM1-…`) so people can join without knowing a key in advance

### Bots
- Bot profiles in the same messenger (alerts, reminders, scripts)
- Kit `tools/glimium-bot/` — encrypted DMs, no Telegram in the middle
- HTTP alert example (`exemples/alerte.mjs`) to plug in a watcher

### Calls
- Encrypted **voice** and **video** calls
- Friend call relay (without exposing your IP if you configure it)
- Mic / camera / flip camera

### Social feed
- Posts, replies, threads
- Peer-to-peer media (swarm)
- **Private follows**: who follows you is not public on the network
- Studio to compose / publish

### Discreet mode
- Hide a secret inside ordinary text (SMS, email, other apps)
- Reveal with a passphrase or a shared key between Glimium contacts
- Auto-delete after read

### Identity and security
- **12-word** recovery phrase vault
- **Lock screen**: PIN (without it, nothing is shown)
- **Panic code**: empty decoy for you, **delayed alert** for your contacts
- Account migration / recovery
- **Ghost** mode: desktop via local Tor; Android via Orbot
- **Signed** updates (desktop) — never silent installs

### Privacy and network
- Configurable Nostr relays, local neighbors / mesh
- QR to invite and share offline
- Sensitive-content filter
- Muted people
- Android notifications via native service (public key only — “New message”, nothing readable)

### Appearance
- Light / dark / auto themes
- Many UI languages (auto-detect, Appearance setting)
- Optional sounds
- MSN-style status (mood + now playing, NIP-38)

### Platforms
| Platform | Status |
|---|---|
| Web / PWA | ✅ |
| iPhone / iPad (Safari → Home Screen) | ✅ PWA |
| Android (APK `app.glimium`) | ✅ |
| Linux desktop (AppImage / `.deb` / binary) | ✅ |
| Windows portable | ✅ |
| iOS App Store / TestFlight | not yet |
| macOS | planned |

---

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173
npm test
npm run build
```

### Android

```bash
npm run apk            # → Glimium-debug.apk
npm run apk:install    # USB phone
```

### Linux desktop

```bash
bash scripts/install-desktop.sh
glimium
```

Publish signed updates (Paravisium LXC channel, **without** shipping the private key):

```bash
bash scripts/publier-sur-lxc.sh --avec-bureau
```

Filtered sources on the forge (no secrets / `.env` / keys):

```bash
npm run deploy:code
```

---

## Code layout

```
src/core/chat/          messaging protocol (envelopes, controls)
src/core/call/          WebRTC calls
src/core/crypto/        discreet mode, crypto
src/core/network/       relays, mesh, private follows
src/features/messages/  conversation and group UI
src/features/feed/      social feed
src/features/call/      call UI
src/features/studio/    compose / publish
src/features/settings/  settings + updates
src/features/resilience-hub/  security, network, ghost, invites
src/store/              state (chat, call, app…)
src-tauri/              desktop shell (Tauri / WebKitGTK)
android/                Capacitor shell + InboxService
tools/glimium-bot/      encrypted bots
docs/                   protocol, guides, publishing
tests/                  compliance and regressions
```

Colors: **never hard-coded** — CSS variables in `src/index.css` (`[data-theme="light"]`, etc.).

---

## Paravisium

Glimium is the first app of the **Paravisium** foundation (association, donations, public accounts).  
See [paravisium.com](https://paravisium.com) and `docs/MARQUES.md`.

---

## License / spirit

Code published for reading and contribution. No mandatory account at a cloud giant: the app and binaries go through Paravisium infra (`glimium.paravisium.com`, `code.paravisium.com`).
