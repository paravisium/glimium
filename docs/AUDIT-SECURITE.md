# Audit de sécurité de Glimium — 2 novembre 2026

Audit du code de Glimium (web, Android, iOS, bureau), des serveurs du kit (relais Nostr, serveur d'appels TURN) et des dépendances. Lecture du code, outils automatiques (`npm audit`, `cargo audit`, recherche de secrets) et tests dans un navigateur sur la version compilée.

## En bref

| # | Gravité | Problème | État |
|---|---|---|---|
| 1 | **Élevée** | Une pièce jointe piégée (page web) pouvait s'exécuter à l'intérieur de Glimium | ✅ Corrigé |
| 2 | **Élevée** | Aucune politique de sécurité du contenu (CSP) | ✅ Corrigé |
| 3 | Moyenne | Un contact bloqué, ou n'importe quel inconnu, pouvait faire sonner le téléphone | ✅ Corrigé |
| 4 | Moyenne | Android : une autre appli pouvait afficher Glimium par-dessus l'écran verrouillé | ✅ Corrigé |
| 5 | Moyenne | Code PIN de 4 chiffres : cassable hors ligne si les données de l'appli sont copiées | ✅ Corrigé (6 chiffres + Keystore Android) |
| 6 | Moyenne | Serveur d'appels (TURN) ouvert à toute clé Nostr : risque de facture | ✅ Corrigé |
| 7 | Faible | Appli fermée, un contact bloqué peut encore faire sonner Android | ✅ Corrigé (sk keystore + filtre natif) |
| 8 | Faible | Trafic non chiffré autorisé (relais `ws://`) | ✅ Corrigé |
| 9 | Faible | Mode discret : limites de la clé par défaut | Accepté, documenté |
| 10 | Info | Dépendances : rien dans le code embarqué, alertes dans les outils de compilation | Suivi |
| 11 | Info | Aucun secret dans le code | ✅ |

## Problèmes corrigés

### 1. Pièce jointe piégée exécutée dans l'appli — gravité élevée

**Le problème.** Un fichier reçu (message privé ou publication) gardait le type annoncé par l'expéditeur. Un attaquant pouvait envoyer un fichier déclaré `text/html` ou `image/svg+xml`. En le touchant, la vue web pouvait l'ouvrir comme une page **à l'adresse de Glimium**. Son code aurait alors eu accès aux données de l'appli : conversations, base locale, et sans code PIN, la clé qui déverrouille l'identité.

**La correction.** `src/lib/safe-mime.ts` : seuls les images, vidéos et sons gardent leur type. Tout le reste devient `application/octet-stream` : le fichier se télécharge, il ne s'ouvre jamais dans l'appli. C'est appliqué partout où un fichier reçu devient affichable (`src/store/chat.ts`, `src/features/feed/NoteCard.tsx`).

### 2. Aucune politique de sécurité du contenu — gravité élevée

**Le problème.** Ni la version web, ni Android, ni iOS, ni le bureau n'avaient de CSP. C'est le filet qui empêche du code injecté de s'exécuter quand une faille d'affichage laisse passer du HTML.

**La correction.** `vite.config.ts` ajoute une CSP stricte à chaque version compilée :
- scripts : uniquement ceux de l'appli, plus le petit script de thème autorisé par son empreinte SHA-256 calculée à la compilation ;
- pas de cadres, pas d'objets, pas de formulaires vers l'extérieur ;
- connexions vers les relais, Blossom et le réseau local maintenues.

Un document ouvert depuis une pièce jointe hérite de cette politique : même un fichier piégé qui passerait ne pourrait pas lancer de script.

Testé sur la version compilée : démarrage, thème, fil, messages et liens fonctionnent, sans aucune violation signalée. La CSP n'est pas ajoutée en développement, où le serveur Vite injecte ses propres scripts.

### 3. Appels des contacts bloqués et des inconnus — gravité moyenne

**Le problème.** Les signaux d'appel étaient traités avant le filtre de blocage, qui ne s'appliquait qu'aux messages. Un contact bloqué pouvait donc continuer d'appeler, et n'importe quel inconnu pouvait faire sonner le téléphone à toute heure. Décrocher à un inconnu lui aurait aussi révélé l'adresse IP.

**La correction.** `src/store/app.ts` :
- les signaux d'un contact bloqué sont ignorés ;
- un appel d'un inconnu (qu'on ne suit pas et à qui on n'a jamais écrit) ne sonne pas. Il laisse seulement la ligne « Appel d'un inconnu, ignoré (suis cette personne pour qu'elle puisse t'appeler) ».

### 4. Android : passage devant l'écran verrouillé — gravité moyenne

**Le problème.** L'écran principal est forcément accessible aux autres applis. Il passait devant l'écran verrouillé dès qu'une intention portait `glimium.call = true`. Une appli malveillante installée sur le téléphone pouvait l'envoyer et afficher Glimium sur un téléphone verrouillé.

**La correction.** `InboxService.java` crée un jeton aléatoire à usage unique à chaque sonnerie réelle. `MainActivity.java` ne passe devant le verrouillage que si l'intention porte ce jeton, puis l'efface.

## À traiter

### 5. Code PIN court — gravité moyenne

La clé est chiffrée avec une clé tirée du code PIN (PBKDF2-SHA256, 210 000 itérations), et 5 erreurs entraînent une attente croissante. Ce blocage ne vaut que dans l'appli. Quelqu'un qui copie les données de l'appli (téléphone rooté, extraction en laboratoire) essaie les 10 000 codes à 4 chiffres hors ligne, en quelques minutes sur une carte graphique.

**Corrigé en partie.** Tout nouveau code (création de compte, restauration, Réglages) fait désormais **6 chiffres minimum** (`PIN_MIN` dans `src/core/crypto/vault.ts`), ce qui donne 100 fois plus de combinaisons. Les anciens codes à 4 chiffres ouvrent toujours l'appli, qui invite alors à les renforcer : un message au déverrouillage, plus un formulaire dans Réglages → Sécurité du compte.

**Corrigé (suite).** Sur Android, le secret est scellé avec une clé AES du **Keystore matériel** (`DeviceVault`, plugin `GlimiumVaultHw`, `src/lib/native-vault-hw.ts`) : une copie des données IndexedDB ne suffit plus à le déchiffrer. Migration automatique au prochain déverrouillage (ancien format PBKDF2) ou à la création d’un code.

### 6. Serveur d'appels (TURN) ouvert — gravité moyenne

Si `ALLOWED_PUBKEYS` était vide, le worker TURN délivrait des identifiants à **toute** clé Nostr valide. Créer une clé est gratuit : quelqu'un pouvait consommer la bande passante Cloudflare à tes frais. Le compteur par compte ne protégeait pas, puisqu'il suffisait de changer de clé.

**Corrigé.** `tools/turn-worker/src/index.js` :
- `ALLOWED_PUBKEYS` vide → refus (403), plus aucune délivrance ouverte ;
- plafond global quotidien `TURN_DAILY_CAP` (défaut 500) en plus du quota par compte et par heure.

**Reste utile :** remplir `ALLOWED_PUBKEYS` avec les comptes autorisés, et activer les alertes de facturation Cloudflare.

### 7. Sonnerie Android appli fermée — limite connue

Appli fermée, le service natif écoute sans la clé secrète (choix volontaire). Il reconnaît un appel à sa durée de vie, mais ne peut pas savoir qui appelle. Un contact bloqué peut donc encore faire sonner un téléphone dont l'appli est fermée ; l'appel est ensuite ignoré à l'ouverture.

**Corrigé.** `DeviceVault` conserve une copie chiffrée de la clé pour `InboxService` après redémarrage du processus ; sans identité d’appelant, aucune sonnerie.

### 8. Trafic non chiffré autorisé — gravité faible

Android autorise le trafic en clair (`cleartextTrafficPermitted`, `allowMixedContent`), nécessaire au partage sur le réseau local. Le contenu des messages reste chiffré de bout en bout, mais un relais configuré en `ws://` sur Internet laisse voir les métadonnées : qui se connecte, quand, et quels événements.

**Corrigé.** `src/lib/local-net.ts` : un relais en `ws://` n'est accepté que sur le réseau local (192.168.x, 10.x, 172.16–31.x, localhost, .local, IPv6 locales). Le filtre s'applique partout dans `relay-pool.ts` (réglages, listes de relais des contacts, envois, abonnements). Une adresse refusée dans les Réglages affiche « un relais sur Internet doit commencer par wss:// ». Le trafic en clair reste autorisé par Android, mais seulement pour le partage local.

### 9. Mode discret — accepté

Par défaut, la clé discrète est la clé de conversation NIP-44 : quiconque détient l'un des deux comptes relit les secrets, comme les messages eux-mêmes. L'étiquette d'intégrité fait 32 bits. Les phrases de couverture trompent une lecture humaine, mais pas forcément un algorithme entraîné sur ces grammaires. Ces limites sont documentées dans `GLIMIUM-PROTOCOLE.md` § 11 ter.

## Dépendances et secrets

- **Code embarqué dans l'appli** : `npm audit` ne trouve **aucune** vulnérabilité.
- **Outils de compilation** : 18 alertes, dont 1 critique, toutes dans `@capacitor/cli` et `@capacitor/assets` (via `tar` et `sharp`). Elles ne concernent que la compilation, et seulement si on y manipule des archives ou images non fiables. À mettre à jour quand Capacitor publiera des versions corrigées.
- **Rust (appli bureau)** : `cargo audit` signale `rsa` (RUSTSEC-2023-0071) et `crypto-bigint` (RUSTSEC-2026-0387). Les deux arrivent par Arti, le client Tor du mode fantôme. Glimium ne déchiffre pas de RSA : le risque est faible. À suivre aux prochaines versions d'Arti.
- **Secrets** : aucune clé, aucun jeton dans le code. `.gitignore` couvre les clés de signature, `.env` et `.wrangler`. L'identifiant de compte Cloudflare présent dans `scripts/deploy-paravisium.sh` n'est pas un secret.

## Ce qui est solide

- **Messages privés** (NIP-17, 44, 59) : signature du sceau vérifiée, auteur de la rumeur égal au signataire, identifiant de la rumeur recalculé, et vérification que le message m'est bien adressé.
- **Relais du kit** : identifiant et signature vérifiés, limites de taille, d'abonnements et de débit, mode privé.
- **Serveur TURN** : authentification NIP-98 (60 s, adresse et méthode signées).
- **Appli bureau** :
  - permissions Tauri minimales ;
  - commande `open_url` limitée aux liens `http(s)` et sans passage par un shell ;
  - relais d'appels embarqué qui refuse les adresses privées.
- **Android** :
  - sauvegarde automatique désactivée ;
  - un seul composant accessible aux autres applis (l'écran principal) ;
  - inspection de la vue web désactivée en version publiée.
- **Liens** : seuls les liens `http(s)` sont cliquables, et ils s'ouvrent hors de l'appli.
- **Accès de test** aux données de l'appli : uniquement en développement.

## Hors du champ de cet audit

- Tests d'intrusion sur de vrais appareils.
- Version iOS compilée.
- Fuzzing des formats.
- Revue du code d'Arti (Tor) et de nostr-tools, considérés comme fiables.

Des tests automatiques (`tests/security.test.ts`) vérifient que les corrections 1, 2, 3, 5 et 8 ne disparaissent pas.
