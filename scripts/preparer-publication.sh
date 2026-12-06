#!/usr/bin/env bash
# Prépare tout ce qu'il faut publier, SANS aucun secret :
#   publication/<version>/
#     Glimium-<v>-web.zip          la web app (à déposer sur Cloudflare Pages, Netlify, un serveur…)
#     Glimium-<v>.apk              Android (signé si la clé est fournie, sinon version de test)
#     Glimium_<v>_amd64.deb / .AppImage   Linux
#     Glimium-<v>-source.zip       le code source, nettoyé
#     SHA256SUMS.txt               empreintes pour vérifier les téléchargements
#
#   bash scripts/preparer-publication.sh 0.2.0            tout
#   bash scripts/preparer-publication.sh 0.2.0 --rapide   sans Android ni bureau (web + source)
#
# Clé Android (facultative, JAMAIS dans le dossier du projet) :
#   export GLIMIUM_KEYSTORE=~/cles/glimium.jks GLIMIUM_KEYSTORE_PASSWORD=… GLIMIUM_KEY_ALIAS=glimium
# iOS, Windows, macOS : compilés par GitHub (dossier .github/workflows), voir docs/PUBLIER.md
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
V="${1:-$(node -p "require('./package.json').version")}"
RAPIDE="${2:-}"
OUT="$ROOT/publication/$V"
rm -rf "$OUT"; mkdir -p "$OUT"
ok() { printf '\033[32m✓\033[0m %s\n' "$*"; }
info() { printf '\033[36m•\033[0m %s\n' "$*"; }
stop() { printf '\033[31m✗ %s\033[0m\n' "$*"; exit 1; }

# ───────── 1. Liste des fichiers publiables ─────────
EXCLUDE_DIRS='node_modules|dist|target|publication|secrets|\.git|\.wrangler|\.gradle|build|DerivedData|Pods|promo|desktop|\.idea|\.vscode|gen'
EXCLUDE_FILES='\.(jks|keystore|p12|p8|pem|key|mobileprovision|apk|aab|ipa|deb|AppImage|msi|dmg|exe)$|(^|/)(\.env[^/]*|key\.properties|local\.properties|google-services\.json|GoogleService-Info\.plist|\.glimium-bot-state\.json|relay\.json|ghost\.json)$'
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git ls-files -co --exclude-standard > "$OUT/.liste"
else
  find . -type f | sed 's#^\./##' > "$OUT/.liste"
fi
grep -Ev "(^|/)($EXCLUDE_DIRS)/" "$OUT/.liste" | grep -Ev "$EXCLUDE_FILES" | grep -Ev '^(ios/App/App/public/|android/app/src/main/assets/(public/|capacitor\.))' | sort > "$OUT/.publiable"
ok "$(wc -l < "$OUT/.publiable") fichiers publiables"

# ───────── 2. Chasse aux secrets ─────────
info "Recherche de secrets…"
SUSPECT=$(tr '\n' '\0' < "$OUT/.publiable" | xargs -0 grep -IlE \
  'nsec1[02-9ac-hj-np-z]{50,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(storePassword|keyPassword)[[:space:]]*[=:][[:space:]]*["'"'"']?[^$"'"'"'[:space:]{]|(TURN_KEY_API_TOKEN|CLOUDFLARE_API_TOKEN|GEMINI_API_KEY|OPENAI_API_KEY)[[:space:]]*=[[:space:]]*[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}' 2>/dev/null || true)
# Les douze mots de secours (BIP-39) n'apparaissent jamais en clair dans le code.
if [ -n "$SUSPECT" ]; then
  echo "$SUSPECT" | sed 's/^/   /'
  stop "Secret possible dans ces fichiers : rien n'a été publié. Retire-le (ou ajoute le fichier à .gitignore) puis relance."
fi
ok "aucun secret trouvé"

# ───────── 3. Web app ─────────
info "Web app…"
npm run build >/dev/null
( cd dist && zip -qr "$OUT/Glimium-$V-web.zip" . )
ok "Glimium-$V-web.zip"

# ───────── 4. Code source ─────────
zip -q "$OUT/Glimium-$V-source.zip" -@ < "$OUT/.publiable"
ok "Glimium-$V-source.zip"

if [ "$RAPIDE" != "--rapide" ]; then
  # ───────── 5. Android ─────────
  if [ -d "${ANDROID_HOME:-$HOME/Android/Sdk}" ]; then
    info "Android…"
    GLIMIUM_RELEASE=1 npx cap sync android >/dev/null
    ( cd android
      test -f local.properties || echo "sdk.dir=${ANDROID_HOME:-$HOME/Android/Sdk}" > local.properties
      export JAVA_HOME="${JAVA_HOME:-$HOME/.local/jdk-21}" GLIMIUM_VERSION="$V" GLIMIUM_VERSION_CODE="${GLIMIUM_VERSION_CODE:-$(date +%y%m%d%H)}"
      if [ -n "${GLIMIUM_KEYSTORE:-}" ]; then
        case "$(realpath "$GLIMIUM_KEYSTORE")" in "$ROOT"/*) stop "La clé Android doit être HORS du dossier du projet." ;; esac
        ./gradlew -q assembleRelease && cp app/build/outputs/apk/release/app-release.apk "$OUT/Glimium-$V.apk"
      else
        ./gradlew -q assembleDebug && cp app/build/outputs/apk/debug/app-debug.apk "$OUT/Glimium-$V-test.apk"
      fi )
    npx cap sync android >/dev/null   # remet la configuration de développement
    ok "APK Android $( [ -n "${GLIMIUM_KEYSTORE:-}" ] && echo signé || echo '(test, non signé pour le Play Store)')"
  else
    info "Android SDK absent : APK ignoré (GitHub peut le compiler : workflow « Android »)"
  fi
  # ───────── 6. Bureau Linux ─────────
  if command -v cargo >/dev/null; then
    info "Bureau Linux (quelques minutes)…"
    npx tauri build --bundles deb,appimage --config "{\"version\":\"$V\"}" >/dev/null
    cp src-tauri/target/release/bundle/deb/*.deb src-tauri/target/release/bundle/appimage/*.AppImage "$OUT/" 2>/dev/null || true
    ok "Linux .deb / .AppImage"
  fi
fi

# ───────── 7. Empreintes + notice ─────────
( cd "$OUT" && rm -f .liste .publiable && sha256sum Glimium* > SHA256SUMS.txt )
cat > "$OUT/LISEZMOI.txt" <<EOF
Glimium $V
Android : installer Glimium-$V*.apk (autoriser « sources inconnues »).
Linux   : .deb (sudo apt install ./Glimium_*.deb) ou .AppImage (chmod +x puis lancer).
Web / iPhone : ouvrir l'adresse de la web app, puis Partager → « Sur l'écran d'accueil ».
iPhone (appli) : Glimium-unsigned.ipa dans la publication GitHub, via AltStore ou Sideloadly.
Vérifier un fichier : sha256sum -c SHA256SUMS.txt
EOF
ok "Prêt : publication/$V"
ls -la "$OUT"
