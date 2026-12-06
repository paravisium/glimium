# Glimium — format des messages (v1, brouillon)

Ce document fixe **ce qui circule sur le réseau** entre deux appareils Glimium : identité,
enveloppes, types de messages, fichiers, groupes, appels, bots. Il ne dit rien de l'interface.

Tant qu'un moteur (JS aujourd'hui, Rust demain) respecte ce document, il parle avec tous
les autres. C'est le contrat de la réécriture : on écrit d'abord des **tests de conformité**
à partir de ce texte, puis le moteur Rust doit les passer, comme les moteurs JS existants.

Mots-clés : **DOIT** = obligatoire, **DEVRAIT** = fortement conseillé, **PEUT** = optionnel.

Statut : brouillon. À traduire en anglais avant la publication open source.

---

## 0. Principes

1. **Standard d'abord.** On réutilise les NIP Nostr existants (17, 44, 59, 38, 65, Blossom).
   On n'invente un format que si aucun standard ne convient, et on le marque « extension Glimium ».
2. **Seul ce qui s'affiche est en kind 14.** Un autre client Nostr affiche tout kind 14 comme une
   bulle. Les messages de contrôle (vu, en train d'écrire, morceaux de fichier, appels) **DOIVENT**
   utiliser un autre kind de rumeur. Sinon : bulles vides et base64 illisible chez les autres.
3. **Repli lisible.** Tout ce qui s'affiche **DOIT** avoir un `content` compréhensible par un
   client qui ne connaît pas l'extension (ex. un wizz porte le texte « ⚡ Wizz ! »).
4. **Ignorer l'inconnu.** Un client **DOIT** ignorer sans erreur un kind ou un tag qu'il ne connaît pas.
5. **Le transport ne change pas le message.** Une enveloppe 1059 est identique qu'elle passe par
   un relais WSS, Tresse/MIST, le mesh local ou un QR. Le dédoublonnage se fait sur l'`id`.
6. **On ne renomme pas ce qui est déjà stocké.** Les identifiants de protocole existants
   (`d=catacomb-successor`, tag `berid`…) restent lisibles pour toujours.

---

## 1. Identité

### 1.1 Clés

- Clé secp256k1 Nostr (NIP-01). Affichée à l'utilisateur comme « identifiant » (npub), jamais le mot Nostr.
- Création : **12 mots BIP-39** (NIP-06), chemin `m/44'/1237'/<compte>'/0/0`.
- Glimium **DOIT** écrire les nouveaux comptes avec la liste de mots **anglaise** (standard,
  lisible par tous les outils). Il **DOIT** accepter à l'import la liste **française**
  (comptes Catacombium) et toute liste BIP-39 officielle, en détectant la langue.
  Attention : la même suite de mots dans deux langues ne donne pas la même clé.
- Comptes undr historiques (clé aléatoire, sans mots) : import par la clé privée. Le client
  **DEVRAIT** proposer d'en faire un nouveau compte à 12 mots et de prévenir ses contacts.

### 1.2 Une sauvegarde, deux identités (optionnel)

| Index `<compte>` | Rôle |
|---|---|
| `0` | Identité principale (fil public + messages par défaut) |
| `1` | Identité privée de messagerie (optionnelle) |

Par défaut, une seule identité (index 0). Si l'utilisateur active l'identité privée, ses
messages privés utilisent l'index 1, qui n'est jamais publié à côté de l'index 0. Il se
transmet seulement en message chiffré (« Passer en privé »). Les mêmes 12 mots restaurent les deux.

### 1.3 Profil

- Public : kind 0 (NIP-01) avec `name`, `display_name`, `picture`, `about`.
- Champ `"glimium": 1` : annonce que ce compte comprend ce format v1 (voir §9).
- Bots : champ `"bot": true` (NIP-24). Les clients **DOIVENT** afficher un badge.
- Profil privé : une rumeur **kind 0 enveloppée** (§2) envoyée à un contact remplace,
  pour lui seul, nom et photo. Remplace la carte `berid=face` d'undr.

### 1.4 Statut « façon MSN »

- Humeur et « en train d'écouter » : **NIP-38**, kind 30315, `d=general` et `d=music`,
  avec `expiration` (NIP-40) pour la musique. C'est public.
- Statut visible seulement des contacts : extension future (rumeur enveloppée), hors v1.

### 1.5 Compte de secours et code de panique

Repris tel quel de Catacombium : engagement kind 30078 `d=catacomb-successor` (tag `commit`),
migration kind 1776, règle des 72 h. Glimium **DOIT** suivre une migration acceptée pour les
messages privés aussi : on n'écrit plus à l'ancienne clé.

Le code de panique **DOIT** effacer **toutes** les identités de l'appareil (index 0, index 1,
clés de bots locales), pas seulement l'identité affichée.

---

## 2. Enveloppes

Tout message privé suit **NIP-17 + NIP-44 + NIP-59** :

```
rumeur (non signée, kind 14 / 15 / 7 / 5 / 0 / 214xx)
  └─ sceau kind 13, signé par l'expéditeur, chiffré NIP-44 pour le destinataire
       └─ cadeau (gift wrap) kind 1059, signé par une clé jetable, tag ["p", destinataire]
```

Règles :

- Un cadeau par destinataire, **plus un pour soi** (copie de synchro multi-appareil).
- `created_at` de la rumeur = heure réelle. C'est **la seule** date fiable : un client
  **NE DOIT PAS** utiliser celle du cadeau pour trier ou décider d'une notification.
- `created_at` du sceau et du cadeau : NIP-59 conseille de les tirer au hasard (jusqu'à 2 jours
  en arrière) pour brouiller l'heure. Glimium le **PEUT**, à une condition : que les relais
  utilisés comptent leur durée de conservation **depuis la réception**, pas depuis cette date.
  - Les relais undr actuels (`cf-relay`, `cf-mist`, `cf-cosp` : 3 jours ; `cf-mesh` : 2 jours)
    comptent depuis la date de l'enveloppe. Avec 2 jours de hasard, un message serait refusé ou
    effacé presque aussitôt. **Tant qu'ils ne sont pas modifiés, Glimium met l'heure réelle**
    (comme undr aujourd'hui).
  - Le gain est limité de toute façon : le relais voit l'heure d'arrivée. Le hasard ne protège
    que contre ceux qui lisent les relais plus tard.
  - Les autres clients NIP-17 (Catacombium via nostr-tools, etc.) tirent bien 2 jours au hasard :
    Glimium doit savoir **recevoir** ces enveloppes (règle suivante).
- Un abonnement aux kind 1059 **DOIT** utiliser `since` = dernière synchro **moins 2 jours**,
  sinon les enveloppes datées au hasard sont manquées. Le dédoublonnage par `id` absorbe le surplus.
  *(undr : son rattrapage rapide ne regarde que 7 minutes en arrière. Il rate donc les messages
  Catacombium envoyés pendant une coupure, jusqu'au rattrapage complet suivant.)*
- À la réception, le client **DOIT** vérifier : signature du cadeau, `p` = moi,
  `pubkey` du sceau = `pubkey` de la rumeur, `id` de la rumeur recalculé, et que je figure
  dans les `p` de la rumeur (ou que j'en suis l'auteur). Codes d'erreur et cas d'attaque :
  `glimium-protocol/vectors/envelopes.json`.
- Taille : un cadeau **DEVRAIT** rester sous **64 Ko** (limite courante des relais).

### 2.0 Signaux silencieux (notifications sans déchiffrer)

Les enveloppes des signaux **vu, écrit…, réaction, suppression, morceau de fichier** **DOIVENT**
porter `["expiration", …]` (NIP-40) : 120 s pour « écrit… », 7 jours pour les autres.
Les vrais messages (texte, effet, fichier) n'en portent pas.

Un service de notification qui ne connaît que la clé **publique** (Android, appli fermée)
sonne seulement pour les enveloppes sans expiration. Contrepartie : un relais voit qu'une
enveloppe est un signal et non un message. Choix assumé : aucun secret hors de l'appli.

### 2.1 Où publier

1. Relais de messagerie du destinataire : kind **10050**.
2. Sinon, ses relais de lecture NIP-65 (kind **10002**).
3. Sinon, relais Glimium par défaut.

Chaque client **DOIT** publier son kind 10050. La copie pour soi va sur ses propres relais 10050.

---

## 3. Types de rumeurs

### 3.1 Affichables (standards)

| Kind | Quoi | Tags principaux |
|---|---|---|
| 14 | Message texte | `p` (tous les participants), `e` (réponse), `q` (citation), `subject` (nom de groupe) |
| 15 | Fichier chiffré (NIP-17) | voir §4 |
| 7 | Réaction (NIP-17/25) | `e` (cible), `k` (`14` ou `15`), `content` = un emoji |

N'importe quel emoji est valide côté protocole. Limiter le choix est une décision d'interface.

### 3.2 Extensions affichables (kind 14 + tag)

| Tag | Exemple | Repli `content` |
|---|---|---|
| `["fx", "<nom>"]` | wizz, confetti, hearts, disco, boom, knock, kiss… | « ⚡ Wizz ! », « 🎉 Confettis ! »… |
| `["ttl", "60" \| "300"]` | message éphémère : disparaît N s **après lecture** | le texte normal |

Un client Glimium joue l'effet `fx` et affiche une ligne discrète au lieu d'une bulle.
Un autre client affiche simplement le texte de repli.

`ttl` n'est pas `expiration` (NIP-40) : `expiration` compte depuis l'envoi, `ttl` depuis
la lecture. Un client **PEUT** ajouter aussi un `expiration` large (ex. 7 jours) en filet.

### 3.3 Contrôles (jamais affichés comme bulles)

Kinds de rumeur réservés par Glimium (bloc **214xx**). Ils ne quittent jamais l'enveloppe chiffrée.

| Kind | Quoi | Contenu / tags |
|---|---|---|
| 5 | Supprimer pour tout le monde (NIP-09 enveloppé) | `e` = ids des rumeurs ; seul l'auteur ou le destinataire est obéi |
| 21410 | Vu | `e` = ids lus (max 40) |
| 21411 | En train d'écrire | vide ; à ne pas envoyer plus d'une fois par 2,5 s |
| 21415 | Fichier en ligne : fiche | voir §4.3 |
| 21416 | Fichier en ligne : morceau | voir §4.3 |
| 21420 | Appel : offre | voir §6 |
| 21421 | Appel : réponse | voir §6 |
| 21422 | Appel : candidats ICE | voir §6 |
| 21423 | Appel : fin / refus / occupé | voir §6 |

Règles d'autorité (reprises de `commandAllowed` d'undr) : « vu » n'est accepté que du
destinataire du message visé ; « supprimer » que de son auteur ou de son destinataire ;
une réaction que d'un participant.

---

## 4. Fichiers

Trois chemins, du plus simple au plus lourd.

### 4.1 Gros fichiers : kind 15 + Blossom (chemin principal)

> Dans l'appli, c'est le mode d'envoi **Rapide** (par défaut, Moi → Photos et fichiers).
> Le mode **Confidentiel** garde le chemin §4.3 (morceaux par les relais, envoyés 4 à la fois).
> Le dépôt est autorisé par une clé jetable (le serveur ne relie pas le fichier à l'identité).
> À la réception, le téléchargement est automatique si l'expéditeur est connu ou si le serveur
> est connu ; sinon un bouton « Télécharger » évite de révéler son IP à un serveur choisi
> par un inconnu. Si aucun serveur n'accepte, l'appli repasse d'elle-même par les relais.

1. L'appareil chiffre le fichier (clé et nonce aléatoires, jamais réutilisés).
2. Il dépose le résultat sur un serveur **Blossom** (`PUT /upload`). Le serveur ne voit que du
   chiffré, adressé par son SHA-256.
3. Il envoie une rumeur **kind 15** (NIP-17) :

```json
{
  "kind": 15,
  "content": "https://blob.exemple.org/<sha256-du-chiffré>",
  "tags": [
    ["p", "<destinataire>"],
    ["file-type", "video/mp4"],
    ["encryption-algorithm", "aes-gcm"],
    ["decryption-key", "<hex>"],
    ["decryption-nonce", "<hex>"],
    ["x", "<sha256 du chiffré>"],
    ["ox", "<sha256 de l'original>"],
    ["size", "<octets de l'original>"],
    ["name", "vacances.mp4"],
    ["dim", "1920x1080"],
    ["blurhash", "<aperçu flou>"]
  ]
}
```

- **Jusqu'à 100 Mo** : `aes-gcm` standard (un seul passage). N'importe quel client NIP-17 peut lire.
- **Au-delà (jusqu'à plusieurs Go)** : `encryption-algorithm` = `glimium-aes-gcm-chunked`
  (extension). Le navigateur ne sait pas chiffrer 1 Go d'un seul tenant, donc on découpe :
  - morceaux de **1 Mio** de clair, chacun chiffré AES-256-GCM (16 octets de tag en plus) ;
  - nonce du morceau `i` = 8 octets aléatoires (`decryption-nonce`) ‖ `i` sur 4 octets big-endian ;
  - données associées (AAD) : `"glm-chunk"` pour un morceau normal, `"glm-last"` pour le dernier.
    Un fichier tronqué est donc détecté ;
  - tag `["chunk", "1048576"]`.
  Un autre client voit le message, mais ne peut pas déchiffrer le fichier. Le client
  **DEVRAIT** donc envoyer en plus un kind 14 « 📎 vacances.mp4 (1,1 Go), à ouvrir dans Glimium ».
  *À faire relire par un cryptographe avant la mise en production.*
- Téléchargement reprenable : Blossom gère les requêtes `Range`.

**Confidentialité de l'envoi.** Blossom exige une autorisation signée (kind **24242**). Elle
**DEVRAIT** être signée par une **clé jetable** propre à chaque envoi, pour que le serveur ne
puisse pas relier les fichiers à l'identité de l'utilisateur. Les serveurs Glimium acceptent
donc n'importe quelle clé, avec quotas et durée de vie (ex. 30 jours).

Serveurs Blossom de l'utilisateur : kind **10063** (BUD-03), facultatif.

### 4.2 Direct entre deux appareils (WebRTC)

Si les deux appareils sont en ligne, le fichier **PEUT** passer par un canal de données WebRTC,
négocié comme un appel (§6) avec `["media", "data"]`. Le message affiché reste un kind 15
sans URL (`content` vide) plus le tag `["p2p", "1"]`. Pas de serveur, mais il faut que les deux soient là.

### 4.3 Petits fichiers sans serveur (compat undr)

Pour un fichier de **moins de 5,76 Mo** quand aucun serveur Blossom n'est joignable :
fiche kind **21415** (`content` = JSON `{mime, name, bytes, parts, seconds}`, tags `fid`, `ttl`),
puis morceaux kind **21416** (`content` = 16 000 caractères base64, tags `fid`, `i`, `n`),
480 morceaux max. C'est le format undr actuel, déplacé hors du kind 14.

---

## 5. Groupes

### 5.1 v1 : petits groupes NIP-17 (jusqu'à ~20 personnes)

- Une rumeur porte un tag `p` **par membre**. Elle est enveloppée une fois par membre, plus soi.
- Le groupe **est** l'ensemble des clés (expéditeur + `p`). Le nom vient du dernier tag `subject`.
- Ajouter ou retirer quelqu'un = un nouvel ensemble, donc une nouvelle conversation (comme NIP-17).
- Coût : N enveloppes par message. Au-delà d'une vingtaine de membres, ça devient lourd.

### 5.2 Extension locale : groupes « façon forum » (admins, invitations, sujets)

Toujours du NIP-17 pur (§5.1) en dessous — aucun relais particulier requis, tout reste chiffré
de bout en bout — mais habillé d'une convention suivie par les appareils des membres, pour que
l'appli se comporte comme un vrai groupe/forum plutôt qu'une simple conversation à plusieurs :

- **Identité stable (`gid`)** : à la création, l'appli tire un identifiant aléatoire (`gid`,
  128 bits) et le pose en tag `gid` sur **toutes** les rumeurs du groupe (texte, contrôle…).
  Le fil affiché à l'écran est `g:<gid>` — il ne change jamais, même quand l'ensemble de membres
  change en dessous (donc même quand, techniquement, on recommence un nouvel ensemble de clés
  NIP-17 — §5.1). Un message sans tag `gid` retombe sur l'ancien calcul par ensemble de membres
  (compatibilité avec les groupes créés avant cette extension).
- **Messages de contrôle** (kind `21417`, jamais affichés comme une bulle) : `content` JSON
  `{ action, gid, members?, admins?, name?, pubkey?, topic?, secret? }`, où `action` est l'une de
  `add-member`, `remove-member`, `set-admin`, `unset-admin`, `create-topic`, `join-request`.
  Un ajout/retrait de membre est un message envoyé au **nouvel** ensemble complet de destinataires
  (`members`) — c'est lui qui, chez les nouveaux membres, sert de premier contact (ils y apprennent
  le `gid`, le nom et la liste des membres).
- **Admins : confiance locale, pas cryptographique.** Le créateur est admin par défaut et peut en
  nommer d'autres. Chaque appareil retient la liste d'admins qu'il connaît pour un `gid` donné, et
  **ignore** tout message `add-member`/`remove-member`/`set-admin`/`unset-admin` dont l'expéditeur
  n'y figure pas déjà — sauf le tout premier message reçu pour un `gid` inconnu, où l'on fait
  forcément confiance à l'expéditeur (impossible de faire autrement sans serveur : il nous a
  inclus, donc il savait notre clé). Rien n'empêche un membre malveillant d'ignorer cette règle de
  son côté, mais il ne peut pas forcer les *autres* appareils à accepter un changement non admis.
- **Codes d'invitation** : un admin tire un secret aléatoire et le combine (hors réseau) avec sa
  propre pubkey, le `gid` et le nom du groupe en un code auto-suffisant (`GLM1-<base64url JSON>`),
  à copier-coller par un autre canal (pas un lien cliquable — aucun schéma d'URL à enregistrer).
  Qui le reçoit envoie un message privé classique (1:1, chiffré comme toute rumeur) à l'admin avec
  `action: 'join-request'` et le secret ; l'admin, s'il reconnaît une invitation active, répond en
  émettant lui-même un `add-member` incluant le nouveau venu — c'est donc toujours l'admin, avec sa
  propre signature, qui fait entrer quelqu'un, jamais le code à lui seul.
- **Sujets façon forum** : tag `t` sur un message texte normal ; `create-topic` annonce un sujet à
  l'avance (sans attendre un premier message dedans). Pas de restriction : n'importe quel membre
  peut créer un sujet.

### 5.3 v2 : grands groupes avec Marmot (MLS)

Pour les grands groupes, la gestion des membres et la **confidentialité persistante**, Glimium
adoptera le **protocole Marmot** (MLS sur Nostr). Sa bibliothèque Rust (MDK) a été auditée
en 2026 et s'intègre directement au futur moteur Rust. Spécifié dans une v2 de ce document.

---

## 6. Appels

Signalisation entièrement dans des rumeurs enveloppées (§2). Personne ne voit qui appelle qui
au-delà des métadonnées habituelles.

| Kind | `content` | Tags |
|---|---|---|
| 21420 offre | SDP (JSON `{type, sdp}`) | `["call-id", "<32 octets hex>"]`, `["media", "audio" \| "video" \| "data"]` |
| 21421 réponse | SDP | `call-id` |
| 21422 ICE | JSON : tableau de candidats (regroupés, pas un message par candidat) | `call-id` |
| 21423 fin | `"hangup"` \| `"reject"` \| `"busy"` \| `"timeout"` \| `"failed"` (aucun chemin réseau) | `call-id` |

- Le cadeau 1059 de signalisation **DOIT** porter une expiration NIP-40 (heure d'envoi + durée).
  Les durées sont distinctes, ce qui permet à un service de notification **sans clé** (Android,
  appli fermée) de reconnaître un appel sans rien déchiffrer :

  | Signal | Durée | Usage par le service sans clé |
  |---|---|---|
  | offre (21420) | **75 s** | fait sonner le téléphone (« Appel entrant », sans nom) |
  | fin (21423) | **110 s** | arrête la sonnerie, affiche « Appel manqué » |
  | réponse, ICE (21421, 21422) | 120 s | ignorés |
  | « écrit… » | 120 s | ignoré |

  Contrepartie assumée : un relais peut deviner qu'un appel commence ou finit (il voyait déjà
  l'enchaînement rapide d'enveloppes entre deux clés). Il ne voit ni qui appelle, ni la durée.
- Pas de copie pour soi de l'offre ni des ICE (elle ferait sonner mes autres appareils en double).
  La réponse et la fin sont copiées : décrocher ou refuser sur un appareil arrête les autres.
- Une offre plus vieille de **60 s** (heure de la rumeur) est ignorée : on ne sonne pas pour
  un appel fini. On sonne 45 s au plus.
- Échange **non-trickle** au départ (candidats rassemblés ≤ 2,5 s dans le SDP), puis ICE
  supplémentaires regroupés (400 ms) dans des 21422.
- **Relais TURN** pour les réseaux mobiles / CGNAT. Identifiants temporaires obtenus auprès d'un
  service choisi par l'utilisateur, avec une requête signée **NIP-98** (kind 27235, tags `u` et
  `method`, ±60 s). Implémentation de référence : `tools/turn-worker` (Cloudflare Worker →
  Cloudflare Realtime TURN), mode d'emploi `docs/TUTO-RELAIS-APPELS.md`. Ou TURN fixe (coturn).
  Le flux reste chiffré (DTLS-SRTP), le TURN n'entend rien.
- Mode fantôme : aucun appel (WebRTC révélerait l'adresse IP réelle).

### 6 bis. Chemins d'un appel et relais entre amis

Ordre d'essai (ICE, en parallèle, le meilleur gagne) : **direct IPv6** → **direct IPv4** (STUN,
perçage de NAT) → **relais TURN**. Si rien ne passe, fin `"failed"` des deux côtés et l'interface
propose un **message vocal** (fichier audio kind 15 / pièce inline, comme une photo).

Relais TURN possibles, tous chiffrés de bout en bout (DTLS-SRTP) :
1. relais prêté par un **contact** (ou par son propre PC) — sans serveur central ;
2. service d'identifiants NIP-98 choisi par l'utilisateur (ex. Worker Cloudflare) ;
3. serveur TURN fixe.

**Prêt de relais, kind 21430** (rumeur enveloppée, envoyée à chaque contact et une fois à soi) :

```json
{ "urls": ["turn:203.0.113.5:3478?transport=udp"], "username": "1794205860", "credential": "<base64>", "until": 1794205860 }
```

- Identifiants « REST TURN » : `username` = date d'expiration (8 jours), `credential` =
  base64(HMAC-SHA1(secret, username)). Le secret ne quitte jamais le PC qui relaie ;
  le révoquer = changer de secret.
- Expiration NIP-40 de l'enveloppe : 7 jours. Pas de copie pour soi par contact.
- Le destinataire **DOIT** n'accepter une offre que d'un contact suivi ou de lui-même, et
  **DOIT** refuser les adresses non publiques (réseau local, bouclage, CGNAT, lien local).
- Le relais (appli bureau, `src-tauri/src/relay.rs`) **DOIT** refuser de relayer vers ou depuis
  une adresse non publique (sinon il servirait de porte d'entrée sur le réseau local), limiter
  les allocations simultanées (8) et ne pas fonctionner en mode fantôme.
- Ouverture des ports de la box par UPnP (UDP 3478 et 3479–3494), sinon redirection manuelle ;
  derrière un CGNAT d'opérateur, le relais est impossible et l'interface le dit.
- Usage par le client : son propre relais d'abord, puis celui du correspondant, puis les deux
  plus récents des autres contacts (4 au plus).
- Option « Cacher mon adresse IP » : `iceTransportPolicy: "relay"`.
- v1 : appels à deux. Appels de groupe : serveur de mixage (SFU) en v2.

---

## 7. Bots, « Mon espace », partage

- **Bot** = un compte normal avec `"bot": true` dans son profil et **sa propre clé**. Il envoie
  des kind 14 / 15 comme n'importe qui, publie sa liste de relais de messagerie (kind 10050)
  et les clients affichent un badge « Bot ». Kit de référence : `tools/glimium-bot`
  (réutilise `src/core/chat/engine.ts`), mode d'emploi `docs/DEV-BOTS.md`.
- **Relais** : implémentation de référence `tools/relay-worker` (Cloudflare Worker + Durable
  Object SQLite ; NIP-01/09/11/40/45, mode privé par liste blanche qui accepte quand même les
  1059 adressés aux membres). Mode d'emploi `docs/DEV-RELAIS.md`.
- **Demandes de message.** Un expéditeur inconnu (ni contact, ni accepté) **DOIT** arriver dans
  une file « Demandes », pas dans les discussions, et sans notification sonore. *(undr ajoute
  aujourd'hui tout inconnu en contact : porte ouverte au spam, à corriger.)*
- **Mon espace** (notes à soi) : rumeur dont le seul `p` est soi, enveloppée une seule fois pour soi.
- **« Partager vers… »** (Android, PWA Web Share Target) produit des kind 14 / 15 ordinaires.

---

## 8. Transports

| Transport | Statut | Remarque |
|---|---|---|
| Relais WSS (NIP-01) | **obligatoire** | base de tout |
| HTTP de secours (POST `/event`, `/req`) | optionnel | réseaux qui bloquent WebSocket |
| Tresse / MIST, COSP (oignon) | optionnel | boîtes aux lettres undr ; quota ~80 enveloppes, 7 jours : **pas** pour les fichiers |
| Boîtes aux lettres de relais signées | optionnel | reprise de Catacombium (`CATACOMB1.`) |
| Mesh local (Wi-Fi, WebRTC LAN, QR) | optionnel | hors ligne |
| Mode fantôme (Tor) | optionnel | PC : Arti intégré + SOCKS5 local ; Android : Orbot (proxy HTTP 8118) |

**Mode fantôme.** Tout le trafic de l'interface (relais WSS, serveurs média, DoH) passe par Tor ;
les noms sont résolus par Tor (pas de fuite DNS). WebRTC est coupé (il révélerait l'IP).
En cas d'échec de Tor, rien ne part en clair : le proxy reste en place et les connexions échouent.

Tous transportent les mêmes événements, sans les modifier. File d'envoi : un envoi n'est
retiré de la file qu'après un accusé de stockage d'au moins un relais.

---

## 9. Compatibilité et transition

### 9.1 Ce que Glimium DOIT encore lire (anciens clients)

| Ancien format (undr) | Équivalent Glimium |
|---|---|
| kind 14 + `["berid","msg"]` | kind 14 |
| kind 14 + `["berid","seen"]` | 21410 |
| kind 14 + `["berid","type"]` | 21411 |
| kind 14 + `["berid","del"]` | kind 5 enveloppé |
| kind 14 + `["berid","react"]`, `["emoji",…]` | kind 7 |
| kind 14 + `["berid","fx"]`, `["fx",…]` | kind 14 + `fx` |
| kind 14 + `["berid","file"]` / `"part"` | 21415 / 21416 |
| kind 14 + `["berid","face"]` | kind 0 enveloppé |
| kind 14 + `berid` = `offer`/`answer`/`ice`/`hang`/`call`/`talk` | ignorés (jamais finalisés) |

### 9.2 Ce que Glimium écrit, selon le destinataire

- Profil avec `"glimium": 1` → format de ce document.
- Sinon (undr ou Catacombium pas encore mis à jour) → **mode compatible** : formats `berid`
  ci-dessus pour un ancien undr, kind 14 texte simple seulement pour un ancien Catacombium.
- Le mode compatible disparaît quand les anciens clients ne sont plus distribués.

### 9.3 Corrections dans les applis actuelles

- ✅ **Catacombium** (31/10/2026, `src/core/crypto/dm-filter.ts`) : `openGiftWrap` transformait
  toute rumeur reçue en bulle. Il n'affiche plus que les kind 14 sans tag `berid` de contrôle.
  Il refuse aussi désormais une rumeur dont l'id est trafiqué ou qui ne lui est pas adressée
  (nostr-tools ne le vérifie pas). Version minimale de nostr-tools relevée à 2.25.2 : la 2.17
  ne vérifiait même pas que l'auteur affiché a signé le sceau.
- ✅ **undr** (31/10/2026) : la décision de notifier se fonde sur l'heure de la rumeur.
- ⏸️ **undr, dates au hasard** : volontairement **pas** fait (voir §2, conservation des relais).
- À faire dans Glimium : rattrapage sur 2 jours (§2), file « Demandes » (§7).

---

## 10. Registre des kinds (et conflits à régler)

| Kind | Usage Glimium | Conflit / note |
|---|---|---|
| 0, 3, 5, 7, 13, 14, 15, 1059 | standards | — |
| 1776 | migration (kill-switch) | spécifique Catacombium, conservé |
| 10002, 10050, 10063 | relais, relais DM, serveurs Blossom | standards |
| 21410–21423, 21417 | contrôles enveloppés (§3.3, §6) ; 21417 = contrôle de groupe (§5.2) | jamais publiés en clair |
| 24242 | autorisation Blossom | Catacombium l'utilise aussi pour ses morceaux média. Pas de collision réelle : l'autorisation Blossom part dans un en-tête HTTP, jamais sur un relais. À renommer pendant la réécriture, pas avant (le client bureau Rust lit 24242). |
| 24250 | auth boîte Tresse | undr, conservé |
| 25050 | signalisation essaim média | utilisé aussi par d'autres projets Nostr pour WebRTC ; garder seulement pour l'essaim public, jamais pour les appels |
| 27235 | autorisation HTTP NIP-98 (TURN) | Catacombium l'utilise aussi pour proof-of-capture. Même remarque : NIP-98 ne passe jamais par un relais. À renommer pendant la réécriture. |
| 30078 | `d=catacomb-successor`, `d=catacomb-relays` | conservés tels quels |
| 30315 | statuts (humeur, musique) | NIP-38 |

---

## 11. Sécurité : ce que v1 protège, et ce qu'elle ne protège pas

- ✅ Contenu, expéditeur réel et heure réelle : invisibles pour les relais.
- ✅ Fichiers : chiffrés avant de quitter l'appareil. Le serveur ne voit que du chiffré.
- ⚠️ Métadonnées : un relais voit qu'**une** enveloppe arrive pour telle clé, quand, quelle taille,
  et souvent l'IP de qui la dépose ou la relève. Les transports oignon (COSP/MIST) réduisent ça.
- ⚠️ **Pas de confidentialité persistante en v1** (comme NIP-17, comme Session aujourd'hui) :
  si une clé privée est volée, les anciens messages encore stockés sur les relais deviennent
  lisibles. Atténuations : messages éphémères, suppression (kind 5 envoyé aussi aux relais),
  code de panique. La vraie réponse viendra avec Marmot (MLS) en v2.
- Le dire honnêtement dans l'appli et le README. Ne jamais promettre plus.

---

## 11 bis. Modération : contenu sensible, signalements, blocage automatique

Il n'y a pas de serveur central : chaque Glimium décide seul, sur l'appareil.

**Contenu sensible.** Est considéré sensible : un tag NIP-36 `content-warning`, un tag `t`
ou un hashtag (`nsfw`, `porn`, `nude`… / `gore`, `nsfl`…), un auto-label NIP-32, ou une
image que le classifieur local (nsfwjs, MobileNetV2, hors ligne) juge adulte. Réglage :
Masquer (défaut) / Flouter / Afficher. Le gore reste toujours derrière un avertissement.
Les images des personnes non suivies sont floutées jusqu'au tap (réglable).

**Signalement.** NIP-56, kind 1984, signé par la personne qui signale :

```
["p", <pubkey>, <type NIP-56>]      // nudity | illegal | spam | profanity | other
["e", <id>, <type>]                  // seulement pour une publication publique
["L", "social.glimium.report"]
["l", <catégorie>, "social.glimium.report"]   // csam | gore | illegal | nudity | spam | harass
```

Un signalement venant d'une conversation privée ne contient **jamais** l'id du message,
seulement la personne. Glimium lit aussi les 1984 des autres clients et les labels 1985.

**Blocage automatique.** Une voix par personne, pondérée par la confiance :
moi = effet immédiat, modérateur de confiance = 3, quelqu'un que je suis = 2,
ami d'ami = 1, inconnu = 0 (anti-raid : de faux comptes ne pèsent rien).

| Catégorie | Seuil | Effet |
|---|---|---|
| csam, gore, illegal | 2 | personne bloquée (messages, fil, notifications) |
| spam, harass | 4 | personne bloquée |
| nudity (publication) | 1 | publication floutée/masquée |
| nudity (personne) | 3 | ses médias sont traités comme sensibles |

On ne bannit pas automatiquement quelqu'un que je suis, sauf signalement grave d'un
modérateur de confiance. Tout blocage automatique est listé et réversible
(« Débloquer » : les anciens signalements ne le rebloquent pas). Les signatures sont
vérifiées avant comptage.

**Limites.** Pas de détection par empreinte (PhotoDNA et listes de hachages CSAM ne sont
pas publiables). Le classifieur ne reconnaît pas le gore : la protection repose sur les
avertissements, le flou des inconnus et les signalements.

## 11 ter. Mode discret (stéganographie)

Le mode discret cache un court secret dans une suite de phrases banales (météo, repas, sorties). Il ne remplace pas le chiffrement de bout en bout : il s'y ajoute. Il protège contre ce que NIP-17 ne couvre pas :

- quelqu'un qui lit la conversation **déchiffrée** (téléphone saisi ou déverrouillé, regard par-dessus l'épaule, export) ;
- un canal **non chiffré** hors de Glimium (SMS, e-mail, autre messagerie) : le texte de couverture se colle n'importe où.

Code : `src/core/crypto/discret.ts` (chiffrement, écriture, relecture) et `src/core/crypto/discret-grammar.ts` (grammaires). Tests : `tests/discret.test.ts`.

Le mode discret est **toujours actif**, sans aucun réglage : aucune phrase à convenir, les secrets se révèlent tout seuls entre les deux comptes.

### Clé

Deux sortes de clés discrètes, qui donnent toutes deux 64 octets : `enc` (32 premiers) et `mac` (32 suivants).

- **Par défaut, clé de conversation** : `HKDF-SHA256(ikm = clé de conversation NIP-44 (ECDH secp256k1 des deux comptes), sel = "glimium-discret-v1", info = "conversation", 64 o)`. Elle est identique des deux côtés et n'existe nulle part ailleurs. Elle protège contre tout tiers qui lit le texte de couverture (copie collée dans un SMS, capture d'écran, relais), mais pas contre quelqu'un qui détient l'un des deux comptes.
- **Phrase secrète perso** : `scrypt(NFC(trim(phrase)), sel = "glimium-discret-v1", N = 2^14, r = 8, p = 1, 64 o)`. Convenue de vive voix, jamais envoyée par Glimium. Elle protège aussi contre la saisie d'un téléphone ou d'un compte, si elle n'est pas retenue sur l'appareil.

Dans les conversations, seule la clé de conversation est utilisée ; la phrase perso sert à l'outil des Réglages.

### Charge utile

**Compression du secret.** Le texte est découpé en mots (lettres seules) et en caractères, puis écrit avec un code préfixe :

```
0    + 8 bits     un des 256 premiers mots du dictionnaire
10   + 12 bits    un des 4 096 mots suivants
110  + n × 6 bits suite de caractères : 62 symboles " a–z 0–9 .,'?!-: éèêàâçùûôîïëœ ()@/ \n",
                  62 = majuscule suivante, 63 = fin de suite
1110              fin du secret
1111              majuscule initiale sur le mot suivant
```

Une espace unique entre deux mots du dictionnaire est implicite. Le dictionnaire (`src/core/crypto/discret-dict.ts`, 4 352 mots français et anglais, fréquences de *most-common-words-by-language*, licence MIT) fait partie du format. Si un caractère n'a pas de code (émoji, alphabet non latin), le corps reste en UTF-8 brut.

```
en-tête (1 o) = bit 7 : 1 corps compressé / 0 UTF-8 brut ; bits 0–6 : octets du corps (≤ 127)
clair   = sel (1 o aléatoire) · en-tête · corps
SIV     = HMAC-SHA256(mac, "gd2" ‖ clair)[0..4]        (nonce ET étiquette d'intégrité)
flux    = HMAC-SHA256(enc, SIV ‖ compteur u64 big-endian), par blocs de 32 o
charge  = SIV · (clair XOR flux)
```

Surcoût fixe : 6 octets (contre 9 dans la première version). Le sel aléatoire fait que deux envois du même secret donnent deux textes différents ; le SIV rend une réutilisation de nonce inoffensive.

### Écriture dans les phrases

La charge est lue comme un entier `N` petit-boutiste de `B = 8 × longueur` bits. Le texte est une suite de phrases ; chaque phrase est le choix d'un **modèle** (48 par langue) puis d'une option dans chacune de ses **listes** (8 à 64 options : prénoms, villes, plats, lieux, objets, activités, moments, météo, humeurs, fins de phrase avec ou sans émoji… soit environ 700 options par langue). Chaque choix est un chiffre en base mixte :

```
P = 1
pour chaque choix de base r :
    chiffre = (N / P) mod r   si P < 2^B
            = aléatoire       sinon (fin de la phrase en cours)
    P = P × r
```

Les phrases sont séparées par une espace. Grammaires FR et EN dans le code ; un texte est relu avec toutes.

**Deux styles de couverture**, chacun en FR et en EN :

- **Discussion** (`chat`) : petites phrases de messagerie, découpées en plusieurs messages.
- **Roman** (`roman`) : un récit au passé. Le premier choix fixe la variante (personnage féminin ou masculin, donc tous les accords et pronoms du texte), le deuxième une phrase d'ouverture qui présente le personnage, puis viennent les phrases du corps (décor, souvenirs, objets, dialogues). La mise en paragraphes, avec une réplique de dialogue par paragraphe, ne porte aucune information : elle est aléatoire et effacée à la relecture. Un roman part en **un seul message**. Il est plus long (environ 11 bits par phrase, donc 25 à 30 phrases pour 30 caractères), mais un long texte n'a rien de suspect dans un récit.

Formellement, toute grammaire est un récit `[(ouverture, corps)…]` ; le style discussion est un récit à une seule variante, sans ouverture. Chiffres lus dans l'ordre : variante, ouverture (s'il y en a), puis pour chaque phrase le modèle et ses listes.

### Relecture

1. Normaliser : apostrophes typographiques → `'`, `...` → `…`, tout blanc (y compris insécables et retours à la ligne) → une espace.
2. Analyser le texte avec la grammaire (retour arrière, 64 lectures au plus) → suite de (chiffre, base).
3. Accumuler `N` et `P` chiffre par chiffre. À chaque coupure où `P ≥ 2^48`, lire SIV, sel et en-tête, en déduire `B`, et ne garder que la coupure où `P_avant < 2^B ≤ P` (le point de bascule de l'écriture).
4. Déchiffrer, recalculer le SIV sur le clair et le comparer, décoder le corps. Échec → « rien de caché ».

### Envoi dans Glimium

Aucun réglage : le mode discret est toujours disponible, avec la clé de conversation. Le bouton 🕵️ (à côté du ⚡) fait partir le prochain message caché.

- **Un seul message par secret** (kind 14 ordinaire, aucun marqueur ajouté au protocole). Style choisi automatiquement : si le secret tient en 6 phrases de discussion ou moins, discussion ; sinon, extrait de roman, seul format où un long texte paraît naturel.
- **Éphémère** : un message caché est envoyé avec `ttl = 60` (§3) : il s'efface chez les deux, une minute après avoir été lu, avec la désintégration habituelle. Les anciens secrets reçus sans durée sont effacés localement une minute après leur affichage.
- **Le secret seul** : un secret retrouvé remplace toute sa couverture par une seule bulle « message caché · s'efface 1 min après lecture ». Le texte de couverture n'est jamais affiché dans Glimium ; il ne sert qu'à ce qui transite et à ce qui serait lu hors de l'appli.
- **Relecture tolérante** : l'appli garde, pour chaque auteur, ses messages qui se lisent entièrement comme des phrases de couverture, dans l'ordre, et essaie de les assembler (24 au plus). Elle relit donc aussi les secrets en plusieurs morceaux (anciens envois, outil hors-Glimium), même entrecoupés de réponses ; si un message ordinaire qui ressemble à une phrase de couverture s'est glissé au milieu, elle réessaie en le sautant.
- La phrase secrète perso n'existe plus que dans l'outil des Réglages (Confidentialité), pour les textes collés hors de Glimium.

### Propriétés et limites

- **L'algorithme est public.** Sans la phrase secrète, relire les choix d'un texte donne des octets aléatoires, comme sur n'importe quelle conversation qui suit la grammaire. L'étiquette de 32 bits rend une fausse détection improbable (1 sur 4 milliards).
- **Débit** : environ 20 bits par phrase en discussion, 13 en roman. Avec la compression, « On se voit à 18h gare de Lyon. » tient en 11 phrases de discussion (5 à 6 messages) ou 18 phrases de roman ; « rdv demain 9h » en 6.
- **Format figé par la grammaire** : changer une liste change le format. `GRAMMAR_VERSION` (actuellement 2) doit être incrémenté, et l'ancienne grammaire conservée en relecture, dès que des textes ont circulé.
- **Le texte doit rester intact** : une phrase retouchée empêche la relecture. Les réponses intercalées ne gênent plus ; seul un message ordinaire de l'auteur qui ressemblerait par hasard à une phrase de couverture, glissé au milieu, peut encore gêner.
- **Ce n'est pas indétectable face à une analyse statistique poussée** : les choix sont uniformes, alors qu'une vraie personne a ses habitudes, et certaines combinaisons sont cocasses (« dormir au musée »). Le mode discret trompe une lecture humaine et rend impossible la **preuve** d'un secret sans la clé, pas la détection par un algorithme entraîné sur ces grammaires.
- Avec la clé par défaut, quiconque détient l'un des deux comptes peut relire les secrets, comme les messages eux-mêmes.
- La phrase secrète perso reste en mémoire le temps de la session, sauf si l'utilisateur coche « Retenir sur cet appareil » (stockage local, en clair dans le stockage de l'appli).

## 12. Avancement

1. ✅ **Tests de conformité** : `glimium-protocol/` (référence + vecteurs JSON lisibles depuis
   n'importe quel langage). undr et Catacombium (corrigé) passent les 9 cas d'enveloppes.
2. ✅ Corrections §9.3.
3. ⏸️ Kinds en double (§10) : pas de collision réelle, renommage pendant la réécriture.
4. ✅ §4.1 dans `glimium-bot` (undr `tools/glimium-bot`) : chiffrement par morceaux en flux,
   dépôt Blossom avec clé jetable, kind 15 + repli texte, commande `get`. Octet pour octet
   identique à la référence.
5. ✅ §5.1 dans l'appli : création de groupe (texte et wizz ; photos, voix et appels pas
   encore branchés sur un ensemble de membres). Quitter un groupe est purement local.
6. ✅ §5.2 dans l'appli : identité de groupe stable (`gid`), admins (confiance locale),
   ajout/retrait de membre sans recréer le fil affiché, codes d'invitation (`GLM1-…`,
   demande de rejoindre en message privé classique), sujets façon forum (tag `t`). Toujours
   chiffré de bout en bout, sans relais particulier requis.
7. À venir : réception du kind 15 dans l'appli ; moteur Rust (doit passer `glimium-protocol`) ;
   spec v2 (Marmot, appels de groupe, statut privé).
