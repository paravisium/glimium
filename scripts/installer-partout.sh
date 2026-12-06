#!/usr/bin/env bash
# Recompile Glimium et l'installe partout, depuis ce PC Ubuntu :
#   android  → tous les téléphones branchés en USB (adb), appli relancée
#   linux    → l'appli bureau de ce PC (menu des applications)
#   windows  → desktop/Glimium.exe, à copier sur le PC Windows
#   ios      → .ipa compilée par GitHub (Mac gratuits), à installer avec SideStore / AltStore / Sideloadly
#
# Usage :
#   bash scripts/installer-partout.sh                  # tout
#   bash scripts/installer-partout.sh android linux    # seulement ces cibles
#   SANS_TESTS=1 bash scripts/installer-partout.sh     # sauter les tests
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
APP_ID="app.glimium"

# SDK Android installé par Android Studio : adb et Gradle le trouvent même hors du PATH.
if [ -d "$HOME/Android/Sdk" ]; then
  export ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}"
  export PATH="$PATH:$ANDROID_HOME/platform-tools"
fi

CIBLES=("$@")
[ ${#CIBLES[@]} -eq 0 ] && CIBLES=(android linux windows ios)
veut() { local c; for c in "${CIBLES[@]}"; do [ "$c" = "$1" ] && return 0; done; return 1; }

ok=()
rate=()
etape() { printf '\n\033[1;36m━━ %s\033[0m\n' "$*"; }
bien() { ok+=("$1"); printf '\033[1;32m✓ %s\033[0m\n' "$1"; }
mal() { rate+=("$1"); printf '\033[1;31m✗ %s\033[0m\n' "$1"; }

# ── Préparation commune ───────────────────────────────────────────────
etape "Dépendances et interface"
[ -d node_modules ] || npm install --no-audit --no-fund
if [ "${SANS_TESTS:-}" != "1" ]; then
  npm test >/tmp/glimium-tests.log 2>&1 && bien "Tests ($(grep -E '^# pass' /tmp/glimium-tests.log | awk '{print $3}') réussis)" || {
    mal "Tests en échec (voir /tmp/glimium-tests.log) — arrêt"
    echo "  Tests qui échouent :"
    grep -E "^\s*not ok" /tmp/glimium-tests.log | sed 's/^\s*/    /'
    grep -E -A14 "^\s*not ok" /tmp/glimium-tests.log | grep -E "error:|expected:|actual:|location:" | head -12 | sed 's/^\s*/      /'
    echo "  Relancer pour voir si c'est un hasard, ou passer les tests : SANS_TESTS=1 bash scripts/installer-partout.sh …"
    exit 1
  }
fi
npm run build >/tmp/glimium-build.log 2>&1 || { tail -30 /tmp/glimium-build.log; exit 1; }
bien "Interface web compilée"

# ── Android : tous les appareils branchés ─────────────────────────────
if veut android; then
  etape "Android"
  if ! command -v adb >/dev/null; then
    mal "adb introuvable (sudo apt install android-tools-adb, ou ~/Android/Sdk/platform-tools dans le PATH)"
  else
    # Capacitor 8 compile avec Java 21 : on le cherche (paquet Ubuntu, Android Studio, SDKMAN…).
    JDK21=""
    for d in "${JAVA_HOME:-}" /usr/lib/jvm/java-21-openjdk-amd64 /usr/lib/jvm/java-21-* /usr/lib/jvm/jdk-21* /usr/lib/jvm/temurin-21* \
      "$HOME"/.sdkman/candidates/java/21* /opt/android-studio/jbr /snap/android-studio/current/jbr "$HOME"/android-studio/jbr "$HOME"/Applications/android-studio/jbr; do
      [ -n "$d" ] && [ -x "$d/bin/javac" ] || continue
      if "$d/bin/java" -version 2>&1 | grep -qE 'version "(2[1-9]|[3-9][0-9])'; then JDK21="$d"; break; fi
    done
    if [ -z "$JDK21" ] && command -v apt-get >/dev/null; then
      echo "  Java 21 manquant : installation (ton mot de passe est demandé) — Java 17 reste en place."
      sudo apt-get install -y openjdk-21-jdk-headless && JDK21=/usr/lib/jvm/java-21-openjdk-amd64
    fi
    if [ -z "$JDK21" ]; then
      mal "Java 21 introuvable : sudo apt install openjdk-21-jdk-headless"
    else
      export JAVA_HOME="$JDK21"
      export PATH="$JAVA_HOME/bin:$PATH"
      echo "  Java : $JAVA_HOME"
    fi
    npx cap sync android >/tmp/glimium-cap.log 2>&1 || { tail -20 /tmp/glimium-cap.log; mal "cap sync android"; }
    if [ -n "${JDK21:-}" ] && (cd android && ./gradlew assembleDebug -q -Porg.gradle.java.installations.paths="$JDK21" >/tmp/glimium-gradle.log 2>&1); then
      APK="$ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
      cp "$APK" "$ROOT/Glimium-debug.apk"
      mapfile -t APPAREILS < <(adb devices | awk 'NR>1 && $2=="device" {print $1}')
      if [ ${#APPAREILS[@]} -eq 0 ]; then
        mal "Aucun téléphone prêt. Branche-les, active le débogage USB et accepte la clé sur l'écran (adb devices)."
        adb devices | sed 's/^/    /'
      fi
      for s in "${APPAREILS[@]}"; do
        modele="$(adb -s "$s" shell getprop ro.product.model 2>/dev/null | tr -d '\r')"
        if adb -s "$s" install -r -d "$APK" >/tmp/glimium-adb-"$s".log 2>&1; then
          adb -s "$s" shell am force-stop "$APP_ID" >/dev/null 2>&1 || true
          adb -s "$s" shell monkey -p "$APP_ID" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1 || true
          bien "Android : $modele ($s) installé et relancé"
        elif grep -q INSTALL_FAILED_UPDATE_INCOMPATIBLE /tmp/glimium-adb-"$s".log; then
          mal "Android : $modele ($s) a une version signée autrement. Désinstaller d'abord (efface les données !) : adb -s $s uninstall $APP_ID"
        else
          mal "Android : $modele ($s) — $(tail -1 /tmp/glimium-adb-"$s".log)"
        fi
      done
    else
      tail -30 /tmp/glimium-gradle.log
      mal "Compilation Android (voir /tmp/glimium-gradle.log)"
    fi
  fi
fi

# ── Linux : l'appli bureau de ce PC ───────────────────────────────────
if veut linux; then
  etape "Linux (bureau)"
  # Recompile toujours : install-desktop.sh reprendrait sinon l'ancien programme.
  if npx tauri build --no-bundle >/tmp/glimium-tauri.log 2>&1 && bash scripts/install-desktop.sh >/tmp/glimium-install.log 2>&1; then
    pkill -x glimium 2>/dev/null || true
    bien "Linux : Glimium installé dans le menu des applications (~/.local/opt/Glimium)"
  else
    tail -30 /tmp/glimium-tauri.log /tmp/glimium-install.log 2>/dev/null
    mal "Linux (voir /tmp/glimium-tauri.log)"
  fi
fi

# ── Windows : exe portable ────────────────────────────────────────────
if veut windows; then
  etape "Windows"
  if bash scripts/build-windows.sh >/tmp/glimium-win.log 2>&1; then
    bien "Windows : desktop/Glimium.exe prêt — copie-le sur le PC Windows (clé USB, partage réseau…)"
  else
    tail -15 /tmp/glimium-win.log
    mal "Windows (voir /tmp/glimium-win.log ; il faut : sudo apt install gcc-mingw-w64-x86-64)"
  fi
fi

# ── iOS : compilation sur les Mac de GitHub ───────────────────────────
if veut ios; then
  etape "iOS"
  if ! command -v gh >/dev/null || ! gh auth status >/dev/null 2>&1; then
    mal "iOS : il faut GitHub CLI connecté (sudo apt install gh && gh auth login) et le code poussé sur GitHub"
  elif ! git remote get-url origin >/dev/null 2>&1; then
    mal "iOS : ce dossier n'est pas relié à un dépôt GitHub (git remote add origin …)"
  else
    BRANCHE="$(git rev-parse --abbrev-ref HEAD)"
    if [ -n "$(git status --porcelain)" ]; then
      echo "  ⚠ Des changements ne sont pas poussés : GitHub compilera la dernière version poussée sur $BRANCHE."
    fi
    gh workflow run ios.yml --ref "$BRANCHE" >/dev/null
    sleep 8
    RUN="$(gh run list --workflow ios.yml --limit 1 --json databaseId -q '.[0].databaseId')"
    echo "  Compilation sur GitHub (environ 10 à 20 min) : $(gh run view "$RUN" --json url -q .url)"
    if gh run watch "$RUN" --exit-status >/tmp/glimium-ios.log 2>&1; then
      mkdir -p "$ROOT/desktop"
      rm -f "$ROOT/desktop/Glimium-unsigned.ipa"
      gh run download "$RUN" -n Glimium-iOS -D "$ROOT/desktop" && bien "iOS : desktop/Glimium-unsigned.ipa prêt"
      cat <<'IOS'
    Pour l'installer sur l'iPhone (identifiant Apple gratuit, à renouveler tous les 7 jours) :
      • SideStore (sur l'iPhone, renouvelle tout seul) : https://sidestore.io
      • ou AltStore + AltServer, ou Sideloadly (depuis un PC Windows ou un Mac)
      • sans rien installer : ouvre https://glimium.paravisium.com dans Safari → Partager → « Sur l'écran d'accueil »
IOS
    else
      mal "iOS : la compilation GitHub a échoué ($(gh run view "$RUN" --json url -q .url))"
    fi
  fi
fi

# ── Bilan ─────────────────────────────────────────────────────────────
etape "Bilan"
for l in "${ok[@]}"; do printf '  \033[32m✓\033[0m %s\n' "$l"; done
for l in "${rate[@]}"; do printf '  \033[31m✗\033[0m %s\n' "$l"; done
[ ${#rate[@]} -eq 0 ]
