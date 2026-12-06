# Monter son relais d'appel Glimium (gratuit, ~15 minutes)

Les appels Glimium passent **en direct** entre les deux appareils. Mais sur certains réseaux
(4G, box d'opérateur, Wi-Fi d'entreprise ou d'école), les deux appareils ne peuvent pas se
joindre : il faut un **relais** (un serveur « TURN ») qui fait passer le son et l'image.

Ce que le relais **voit** : les adresses IP des deux appareils et la quantité de données.
Ce qu'il **ne voit pas** : le contenu. Le son et l'image sont chiffrés de bout en bout
(DTLS-SRTP) avant de lui parvenir. Ni Cloudflare ni toi ne pouvez écouter.

**Le plus simple : un ami avec l'appli bureau.** Dans Glimium sur ordinateur → **Moi** →
**Relais pour mes amis** → *Oui*. Glimium ouvre lui-même les ports de la box (UPnP) et envoie
des accès temporaires à tes contacts. Ton téléphone s'en sert aussi. Rien d'autre à faire.
Ça ne marche pas si ta box est elle-même derrière un CGNAT (certaines offres fibre/4G) :
l'appli te le dira. Les méthodes ci-dessous servent dans ce cas, ou pour un relais toujours allumé.

Deux autres méthodes :

| | Cloudflare (recommandé) | Ton propre serveur (coturn) |
|---|---|---|
| Prix | gratuit jusqu'à 1 000 Go par mois, puis 0,05 $/Go | prix du VPS (~4 €/mois) |
| Difficulté | facile, aucun serveur à gérer | il faut savoir administrer Linux |
| Vitesse | serveurs dans le monde entier | un seul endroit |

1 000 Go, c'est environ 2 000 heures d'appel vidéo relayé par mois (et la plupart des appels
n'ont pas besoin du relais du tout).

---

## Méthode 1 · Cloudflare (compte gratuit)

### 1. Créer le compte

1. Va sur <https://dash.cloudflare.com/sign-up> et crée un compte (pas besoin de carte bancaire,
   ni de nom de domaine).
2. Confirme ton adresse e-mail.

### 2. Créer la clé TURN

1. Dans le tableau de bord, menu de gauche : **Realtime** (parfois nommé « Calls ») → **TURN Server**.
2. Clique **Create** (Créer), donne un nom, par exemple `glimium`.
3. Cloudflare affiche deux valeurs. **Copie-les tout de suite** (le jeton n'est montré qu'une fois) :
   - **Turn Token ID** → c'est ton `TURN_KEY_ID`
   - **API Token** → c'est ton `TURN_KEY_API_TOKEN`

⚠️ Ne mets jamais ces deux valeurs dans Glimium, dans un message ou sur GitHub. Elles restent
dans Cloudflare : c'est le Worker (étape suivante) qui s'en sert.

### 3. Créer le Worker (le « guichet » qui distribue les identifiants)

Le Worker donne à chaque appel des identifiants temporaires, et **seulement** aux comptes
Nostr qui signent leur demande. Personne ne peut épuiser ton quota anonymement.

**Sans rien installer (tableau de bord) :**

1. Menu de gauche : **Workers & Pages** → **Create** → **Create Worker** (modèle « Hello World »).
2. Donne un nom, par exemple `glimium-turn`, puis **Deploy**.
3. Clique **Edit code**. Efface tout le contenu de `worker.js`.
4. Ouvre le fichier [`tools/turn-worker/glimium-turn-worker.js`](../tools/turn-worker/glimium-turn-worker.js)
   de ce dépôt, copie **tout** son contenu, colle-le dans l'éditeur, puis **Deploy**.
5. Retourne sur la page du Worker → **Settings** → **Variables and Secrets** → **Add** :
   - type **Secret**, nom `TURN_KEY_ID`, valeur : ton Turn Token ID
   - type **Secret**, nom `TURN_KEY_API_TOKEN`, valeur : ton API Token
   - **Deploy**.

**Ou en ligne de commande (pour les habitués) :**

```bash
cd tools/turn-worker
npm install
npx wrangler login
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_KEY_API_TOKEN
npx wrangler deploy
```

### 4. Vérifier

Ouvre l'adresse du Worker dans ton navigateur, par exemple
`https://glimium-turn.ton-pseudo.workers.dev`. Tu dois voir :

```json
{"service":"glimium-turn","ready":true, ...}
```

Si `ready` vaut `false`, les deux secrets ne sont pas (encore) enregistrés.

### 5. Le brancher dans Glimium

Glimium → **Moi** → **Appels** → *Service de relais* : colle l'adresse du Worker
(`https://glimium-turn.ton-pseudo.workers.dev`) → **Tester** → **Enregistrer**.

Le test doit afficher « Relais joignable ✓ ». Pendant un appel, l'écran indique
« via relais » quand le relais est utilisé, « en direct » sinon.

Il suffit qu'**un seul** des deux correspondants ait un relais configuré pour que l'appel passe.
Partage l'adresse avec tes proches : ils la collent au même endroit.

### Options (facultatif)

Dans **Settings → Variables and Secrets** du Worker (type *Text*) :

| Variable | Rôle | Défaut |
|---|---|---|
| `ALLOWED_PUBKEYS` | clés publiques **hex** autorisées, séparées par des virgules | **obligatoire** — vide = refus |
| `TURN_DAILY_CAP` | plafond global d’identifiants délivrés par jour UTC | `500` |
| `MAX_PER_HOUR` | demandes d'identifiants par compte et par heure | 30 |
| `TTL` | validité des identifiants, en secondes | 43200 (12 h) |

Pour suivre la consommation : **Realtime → TURN Server → Analytics**.
Pour être prévenu avant de payer : **Manage Account → Notifications** (alerte de facturation).
Sans carte bancaire enregistrée, Cloudflare ne peut rien te facturer.

---

## Méthode 2 · Ton propre serveur (coturn)

Sur un VPS Debian/Ubuntu avec une IP publique :

```bash
sudo apt install coturn
```

`/etc/turnserver.conf` :

```
listening-port=3478
tls-listening-port=5349
fingerprint
lt-cred-mech
user=glimium:UN-MOT-DE-PASSE-LONG
realm=glimium
total-quota=100
no-multicast-peers
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
# Avec un nom de domaine et un certificat (recommandé, passe les pare-feu stricts) :
# cert=/etc/letsencrypt/live/turn.exemple.org/fullchain.pem
# pkey=/etc/letsencrypt/live/turn.exemple.org/privkey.pem
```

```bash
sudo sed -i 's/#TURNSERVER_ENABLED=1/TURNSERVER_ENABLED=1/' /etc/default/coturn
sudo systemctl restart coturn
# Pare-feu : 3478 et 5349 (TCP+UDP), et 49152-65535/udp pour les flux relayés
```

Dans Glimium → **Moi** → **Appels** → *Ou serveur TURN fixe* :
`turn:IP-DU-SERVEUR:3478` (ou `turns:turn.exemple.org:5349`), identifiant `glimium`,
mot de passe choisi.

Un identifiant fixe est plus simple mais moins sûr : toute personne qui le connaît peut
utiliser ton serveur. Ne le donne qu'à des proches.

---

## Questions fréquentes

**Mes appels passent déjà, j'en ai besoin ?** Non. Le relais ne sert que quand la connexion
directe échoue (« Connexion impossible » à l'écran).

**Le mode fantôme (Tor) ?** Les appels y sont coupés : WebRTC révélerait ton adresse IP,
même avec un relais.

**Qui paie si mes amis utilisent mon relais ?** Toi, au-delà des 1 000 Go gratuits par mois.
Utilise `ALLOWED_PUBKEYS` pour le réserver à tes proches.
