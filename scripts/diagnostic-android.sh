#!/usr/bin/env bash
# Diagnostic Glimium sur les téléphones Android branchés en USB.
# Écrit un rapport par téléphone dans diagnostic/ (dans le dossier Glimium), sans rien modifier.
#   bash scripts/diagnostic-android.sh
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
APP_ID="app.glimium"
[ -d "$HOME/Android/Sdk/platform-tools" ] && export PATH="$PATH:$HOME/Android/Sdk/platform-tools"
command -v adb >/dev/null || { echo "adb introuvable"; exit 1; }
mkdir -p diagnostic

mapfile -t APPAREILS < <(adb devices | awk 'NR>1 && $2=="device" {print $1}')
[ ${#APPAREILS[@]} -eq 0 ] && { echo "Aucun téléphone prêt (adb devices)."; exit 1; }

for s in "${APPAREILS[@]}"; do
  modele="$(adb -s "$s" shell getprop ro.product.model | tr -d '\r')"
  out="diagnostic/$(echo "$modele" | tr ' ' '-')-$s.txt"
  {
    echo "=== $modele ($s) — $(date '+%F %T %Z')"
    echo
    echo "--- Système"
    echo "Android : $(adb -s "$s" shell getprop ro.build.version.release | tr -d '\r') (SDK $(adb -s "$s" shell getprop ro.build.version.sdk | tr -d '\r'))"
    echo "Heure du téléphone : $(adb -s "$s" shell "date '+%F %T %Z'" | tr -d '\r')"
    echo "Heure du PC        : $(date '+%F %T %Z')"
    echo "Heure automatique  : $(adb -s "$s" shell settings get global auto_time | tr -d '\r')"
    echo "WebView : $(adb -s "$s" shell dumpsys webviewupdate | grep -m1 -E 'Current WebView package' | tr -d '\r')"
    echo
    echo "--- Appli Glimium"
    adb -s "$s" shell dumpsys package "$APP_ID" | grep -E 'versionName|versionCode|firstInstallTime|lastUpdateTime|signatures' | tr -d '\r' | sed 's/^ */  /'
    echo "  Optimisation batterie ignorée : $(adb -s "$s" shell dumpsys deviceidle whitelist | grep -c "$APP_ID")"
    echo "  Service de réception actif : $(adb -s "$s" shell dumpsys activity services "$APP_ID" | grep -c InboxService)"
    echo
    echo "--- Réseau"
    adb -s "$s" shell dumpsys connectivity | grep -m3 -E 'Active default network|NetworkAgentInfo.*CONNECTED' | cut -c1-200 | tr -d '\r'
    echo "  Ping relay.damus.io : $(adb -s "$s" shell ping -c1 -W3 relay.damus.io >/dev/null 2>&1 && echo ok || echo échec)"
    echo "  VPN actif ou bloquant : $(adb -s "$s" shell dumpsys connectivity | grep -cE 'VPN.*CONNECTED|lockdown=true|Always-on VPN')"
    echo "  Mode avion : $(adb -s "$s" shell settings get global airplane_mode_on | tr -d '\r')"
    echo "  Wi-Fi activé : $(adb -s "$s" shell settings get global wifi_on | tr -d '\r')"
    echo
    echo "--- Erreurs de l'appli (journal récent)"
    adb -s "$s" logcat -d -t 4000 2>/dev/null | grep -iE "Capacitor|chromium.*(error|Uncaught)|Console.*(error|Uncaught)|glimium|InboxService|AndroidRuntime" | grep -viE "ERR_TUNNEL|favicon" | tail -120 | tr -d '\r'
  } > "$out" 2>&1
  echo "✓ $out"
done
echo
echo "Rapports écrits dans le dossier diagnostic/ — Claude peut les lire directement."
