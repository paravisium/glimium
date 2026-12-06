# Publier Glimium (sans jamais publier un secret)

Ce qui est publié : le **code source**, la **web app**, les **applis** Android, iPhone, Linux,
Windows et macOS. Ce qui ne l'est **jamais** : les clés de signature, les mots de passe, le
dossier `secrets/`, les fichiers `.env`, les mots de secours d'un compte.

Deux outils s'en chargent :
- `scripts/preparer-publication.sh` (sur ton PC) : vérifie l'absence de secrets, puis fabrique
  la web app, l'APK Android, les paquets Linux et l'archive du code dans `publication/<version>/`.
- `.github/workflows/` (sur GitHub) : fabrique les versions **iPhone, Windows et macOS** sur les
  machines de GitHub. Pas besoin d'avoir un Mac ou un iPhone. Gratuit pour un dépôt public.

---

## 1. Vérifier et préparer (sur ton PC)

```bash
bash scripts/preparer-publication.sh 0.2.0
```

Le script s'arrête net s'il trouve quelque chose qui ressemble à un secret (clé `nsec`, clé
privée, mot de passe de signature, jeton d'API) et te dit dans quel fichier.

## 2. Mettre le code sur GitHub

0. Une seule fois, mets en place les fabrications automatiques :

   ```bash
   mkdir -p .github/workflows && cp scripts/github-workflows/*.yml .github/workflows/
   ```

1. Crée un dépôt **public** sur github.com (par exemple `glimium`), sans README.
2. Dans le dossier du projet :

   ```bash
   git init -b main
   git add .
   git status          # relis la liste : ni secrets/, ni .env, ni .jks, ni publication/
   git commit -m "Glimium 0.2.0"
   git remote add origin https://github.com/TON-PSEUDO/glimium.git
   git push -u origin main
   ```

   `.gitignore` exclut déjà `secrets/`, `.env`, les clés (`*.jks`, `*.keystore`, `*.p12`…),
   `node_modules`, les compilations et `publication/`.

3. Pour publier une version, crée une étiquette :

   ```bash
   git tag v0.2.0 && git push origin v0.2.0
   ```

   GitHub fabrique alors tout seul (onglet **Actions**) :
   - l'appli iPhone `Glimium-unsigned.ipa` ;
   - l'APK Android ;
   - les applis bureau Linux, Windows (`.exe`) et macOS (`.dmg`, Intel + Apple Silicon).

   Elles s'ajoutent à la page **Releases** du dépôt (la publication bureau est créée en
   brouillon : relis-la puis clique *Publish*). Ajoute les fichiers de `publication/0.2.0/`
   (web app, empreintes) à la même publication.

## 3. La web app (et l'iPhone sans rien installer)

La web app marche dans n'importe quel navigateur, et **s'installe sur iPhone** comme une appli :
Safari → Partager → « Sur l'écran d'accueil ». Elle a alors son icône, s'ouvre en plein écran,
fonctionne hors ligne et peut recevoir des notifications (iOS 16.4 et plus). Glimium affiche
lui-même ce conseil aux visiteurs sur iPhone.

Hébergement gratuit, sans serveur à gérer : **Cloudflare Pages**.
1. dash.cloudflare.com → Workers & Pages → Create → Pages → **Upload assets**.
2. Nom du projet : `glimium` → dépose le **contenu** de `Glimium-0.2.0-web.zip` (dézippé).
3. Adresse : `https://glimium.pages.dev` (ou ton domaine dans Custom domains).

## 4. Android

**Clé de signature** (une seule fois, à garder précieusement, **hors** du dossier du projet) :

```bash
mkdir -p ~/cles && keytool -genkeypair -v -keystore ~/cles/glimium.jks \
  -alias glimium -keyalg RSA -keysize 4096 -validity 10000
```

Sauvegarde ce fichier et son mot de passe (clé USB, gestionnaire de mots de passe) : sans lui,
impossible de publier des mises à jour que les téléphones acceptent.

- **Sur ton PC** :
  ```bash
  export GLIMIUM_KEYSTORE=~/cles/glimium.jks GLIMIUM_KEYSTORE_PASSWORD='…' GLIMIUM_KEY_ALIAS=glimium
  bash scripts/preparer-publication.sh 0.2.0
  ```
- **Sur GitHub** : Settings → Secrets and variables → Actions → *New repository secret* :
  `GLIMIUM_KEYSTORE_B64` (le résultat de `base64 -w0 ~/cles/glimium.jks`),
  `GLIMIUM_KEYSTORE_PASSWORD`, `GLIMIUM_KEY_ALIAS`, `GLIMIUM_KEY_PASSWORD`.
  Ces secrets ne sont jamais visibles dans le code ni dans les journaux.

Sans clé, tu obtiens un APK « de test », installable mais pas publiable sur le Play Store.
Distribution : la page Releases de GitHub, F-Droid, ou le Play Store (compte 25 $ une fois).

## 5. iPhone : l'appli native, sans Mac

GitHub compile l'appli sur ses Mac et produit `Glimium-unsigned.ipa`. Apple exige ensuite une
signature, que chaque utilisateur fait lui-même **depuis un PC Windows ou un Mac** :

- **Sideloadly** (Windows/macOS) ou **AltStore** (Windows/macOS) : on branche l'iPhone, on choisit
  l'`.ipa`, on entre un identifiant Apple **gratuit**. L'appli dure 7 jours, puis se renouvelle
  (AltStore le fait tout seul quand le PC est allumé).

Pour l'**App Store** (installation en un clic pour tout le monde) : compte Apple Developer
(99 $/an) et validation d'Apple. Là encore, pas besoin de Mac : la signature et l'envoi peuvent se
faire depuis GitHub Actions avec les certificats rangés dans les secrets du dépôt.

**Limite d'iOS** : Apple interdit aux applis de rester à l'écoute en arrière-plan. Sur iPhone,
les messages et les appels arrivent quand Glimium est ouvert ; les notifications appli fermée
demanderont un petit service de notification (prochaine étape). Sur Android, c'est déjà fait.

## 6. Windows et macOS

Fabriqués par GitHub (étape 2). Ils ne sont pas signés (la signature coûte un certificat payant) :
- Windows : « Windows a protégé votre ordinateur » → *Informations complémentaires* → *Exécuter quand même* ;
- macOS : clic droit sur l'appli → *Ouvrir* (une seule fois).

## Avant chaque publication

- [ ] `bash scripts/preparer-publication.sh <version>` passe sans alerte de secret
- [ ] `npm test` passe
- [ ] `git status` ne montre ni `secrets/`, ni `.env`, ni `*.jks`
- [ ] version mise à jour dans `package.json`, étiquette `v<version>` poussée
- [ ] empreintes `SHA256SUMS.txt` jointes à la publication
