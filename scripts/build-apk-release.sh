#!/usr/bin/env bash
# APK Android non débogable (pour publication / téléphones).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
export GLIMIUM_RELEASE=1
export GLIMIUM_VERSION="${GLIMIUM_VERSION:-$(node -p "require('./package.json').version")}"
export GLIMIUM_VERSION_CODE="${GLIMIUM_VERSION_CODE:-$(node -p "const v=require('./package.json').version.split('.').map(Number); v[0]*10000+v[1]*100+v[2]")}"
export JAVA_HOME="${JAVA_HOME:-$HOME/.local/jdk-21}"

echo "→ Build web + sync Capacitor (v$GLIMIUM_VERSION code $GLIMIUM_VERSION_CODE, RELEASE=1)"
npm run build
npx cap sync android

cd android
[[ -f local.properties ]] || echo "sdk.dir=${ANDROID_HOME:-$HOME/Android/Sdk}" > local.properties
./gradlew assembleRelease
cp app/build/outputs/apk/release/app-release.apk "$ROOT/Glimium-release.apk"
echo "✓ APK release : Glimium-release.apk (v$GLIMIUM_VERSION / $GLIMIUM_VERSION_CODE)"
