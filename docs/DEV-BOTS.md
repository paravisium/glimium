# Créer un bot Glimium

Un bot Glimium est un **compte comme les autres** : il a sa propre clé, apparaît dans les
conversations avec un badge 🤖 « Bot » et parle en **messages privés chiffrés de bout en bout**.
Pas de serveur central, pas de clé d'API à demander à qui que ce soit, pas de « BotFather » :
tu lances ton programme, il est en ligne.

Le kit `tools/glimium-bot` réutilise le moteur de messagerie de l'appli Glimium lui-même :
ton bot parle exactement le même protocole (wizz et effets compris), et reste compatible avec
les autres applis Nostr qui gèrent les messages privés NIP-17.

---

## 1. En 3 minutes

Il te faut [Node.js](https://nodejs.org) **22 ou plus**. Rien d'autre à installer :
`glimium-bot.mjs` est un fichier unique, sans dépendance.

```bash
mkdir mon-bot && cd mon-bot
cp …/glimium/tools/glimium-bot/glimium-bot.mjs .
node glimium-bot.mjs init          # crée .env avec la clé du bot, affiche son npub
```

Crée `bot.mjs` :

```js
import { Bot } from './glimium-bot.mjs';

const bot = new Bot({ name: 'Écho', about: 'Je répète tout.' });

bot.on('text', (m) => m.reply(`Tu as dit : ${m.text}`));
bot.command('wizz', (m) => m.wizz(), 'je te fais trembler l’écran');

await bot.start();
```

Lance-le :

```bash
node --env-file=.env bot.mjs
```

Dans Glimium, écris au npub affiché : il répond. Essaie `/aide` et `/wizz`.

⚠️ `.env` contient la **clé secrète** du bot. Ne la partage jamais, ne la mets jamais sur
GitHub (elle est déjà dans `.gitignore` du dépôt Glimium ; pense à l'ajouter dans le tien).

---

## 2. Ce que reçoit ton bot

```js
bot.on('text', (m) => …);      // un message texte
bot.on('effect', (m) => …);    // un wizz ou un effet : m.fx = 'wizz', 'confetti', 'hearts'…
bot.on('file', (m) => …);      // une photo / un fichier : m.file.mime, m.file.download()
bot.on('message', (m) => …);   // tout ce qui précède
bot.command('meteo', (m) => …, 'aide affichée par /aide');
```

Une commande est un message qui commence par `/`. Pour `/meteo Lyon demain` :
`m.command = 'meteo'`, `m.args = ['Lyon', 'demain']`, `m.rest = 'Lyon demain'`.
Si une commande existe, les gestionnaires `text` ne sont pas appelés pour ce message.
`/aide` est créée automatiquement à partir de tes commandes.

Le message `m` :

| Champ | Contenu |
|---|---|
| `m.from` / `m.npub` | l'expéditeur (hex / npub) |
| `m.text` | le texte |
| `m.fx` | l'effet reçu |
| `m.file` | `{ url, mime, name, size, download() }` : `download()` renvoie les octets déchiffrés |
| `m.glimium` | l'expéditeur utilise Glimium (sinon : autre appli Nostr) |
| `m.id`, `m.at` | identifiant et date (secondes) |

---

## 3. Ce que peut faire ton bot

```js
await m.reply('Bonjour !');                        // répond (avec « écrit… » juste avant)
await m.reply('Ce message disparaît', { ttl: 60 }); // éphémère : 60 ou 300 secondes
await m.wizz();                                    // wizz
await m.wizz('confetti');                          // ou un autre effet
await m.react('👍');                               // réaction sur son message
await m.image(octets, 'image/png', 'carte.png');   // image chiffrée (serveurs Blossom)

await bot.send('npub1…', 'Message spontané');      // écrire à quelqu'un, à tout moment
await bot.effect('npub1…', 'hearts');
await bot.sendFile('npub1…', octets, 'application/pdf', 'facture.pdf');
```

Effets disponibles : `wizz`, `confetti`, `hearts`, `disco`, `boom`, `knock`, `kiss`, `laugh`,
`smash`, `idea`, `peek`, `ufo`, `splash`, `bow`, `dance`.

---

## 4. Options

```js
new Bot({
  key: process.env.GLIMIUM_BOT_KEY,   // par défaut
  relays: ['wss://relay.damus.io', 'wss://nos.lol'],  // ou GLIMIUM_BOT_RELAYS=… dans .env
  name: 'Mon bot', about: 'Ce que je fais', picture: 'https://…/avatar.png',
  typingMs: 600,        // « écrit… » avant chaque réponse (0 = jamais)
  seen: true,           // accusés de lecture
  perMinute: 20,        // messages acceptés par personne et par minute (anti-spam)
  allow: ['npub1…'],    // ne répondre qu'à ces personnes (bot privé)
  statePath: '.glimium-bot-state.json', // mémoire anti-doublons
});
```

Au démarrage, le bot publie son profil (avec `"bot": true`) et sa liste de relais de
messagerie (NIP-17, kind 10050) pour que les gens sachent où le joindre. Utilise de préférence
**ton propre relais** (voir `docs/DEV-RELAIS.md`) en plus de quelques relais publics.

---

## 5. Exemples fournis

Dans `tools/glimium-bot/exemples/` :

| Fichier | Ce qu'il fait |
|---|---|
| `echo.mjs` | répète les messages, renvoie les wizz |
| `fun.mjs` | dés, pile ou face, boule magique, météo (Open-Meteo), confettis |
| `rappel.mjs` | `/rappel 10m sortir le gâteau` : te wizze et t'écrit à l'heure dite |
| `diffusion.mjs` | une « chaîne » : `/abonner`, et l'administrateur publie avec `/annonce` |
| `alerte.mjs` | alertes (ex. Leboncoin) : HTTP `POST /notify` → DM ; déploiement LXC dans `deploy/` |

```bash
node --env-file=.env exemples/fun.mjs
```

---

## 6. Le faire tourner tout le temps

Un bot doit rester allumé pour répondre. Quelques possibilités :

**Un vieux PC, un Raspberry Pi ou un VPS** avec systemd (`/etc/systemd/system/mon-bot.service`) :

```ini
[Unit]
Description=Mon bot Glimium
After=network-online.target

[Service]
WorkingDirectory=/home/moi/mon-bot
ExecStart=/usr/bin/node --env-file=.env bot.mjs
Restart=always
User=moi

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now mon-bot
journalctl -u mon-bot -f
```

**Docker** :

```dockerfile
FROM node:22-alpine
WORKDIR /bot
COPY glimium-bot.mjs bot.mjs ./
CMD ["node", "bot.mjs"]
```

```bash
docker build -t mon-bot . && docker run -d --restart unless-stopped --env-file .env -v "$PWD/data:/bot/data" mon-bot
```

(Mets `statePath: 'data/state.json'` pour garder la mémoire du bot entre deux redémarrages.)

---

## 7. Bonnes pratiques

- **Une clé par bot.** Si elle fuit, crée un nouveau bot (`init`) et préviens tes utilisateurs.
- **Ne journalise jamais** la clé ni le contenu privé des messages au-delà du nécessaire.
- **Respecte le rythme** : pas plus de quelques messages par seconde ; espace les envois
  groupés (voir `diffusion.mjs`). Les relais bloquent les comptes trop bavards.
- **N'écris qu'à ceux qui t'ont écrit**, ou qui se sont abonnés. Chacun peut bloquer et
  signaler un compte dans Glimium : un bot qui spamme finit bloqué, et ses signalements
  le suivent chez les contacts des personnes qui l'ont signalé.

---

## 8. Sous le capot (pour aller plus loin)

- Messages : rumeurs NIP-17 (kind 14 texte, 15 fichier) scellées (NIP-44, kind 13) et
  enveloppées (NIP-59, kind 1059), une enveloppe pour le destinataire, une copie pour soi.
- Signaux Glimium : 21410 vu, 21411 écrit…, effets = kind 14 avec tag `fx`.
- Détails et registre des kinds : `docs/GLIMIUM-PROTOCOLE.md`.
- Tests du kit (bot et « utilisateur » à travers un vrai relais local) :

  ```bash
  (cd tools/relay-worker && npm install && npx wrangler dev --port 8787) &
  cd tools/glimium-bot && RELAY=ws://127.0.0.1:8787 npm test
  ```

- Reconstruire `glimium-bot.mjs` après une modification de `src/` : `npm run build`
  (depuis `tools/glimium-bot`, les dépendances du dépôt Glimium installées).
