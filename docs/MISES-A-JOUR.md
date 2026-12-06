# Mises à jour à distance (sans GitHub)

Le canal officiel utilise [les téléchargements Paravisium](https://glimium.paravisium.com/releases/).

## Principes produit

- **Rien d’automatique sans accord** : case « Vérifier automatiquement » décochée par défaut.
- **Rien en mode fantôme** : le bouton est désactivé (sinon fuite d’IP hors Tor).
- **Bureau** : signature Tauri avant installation.
- **Android** : ouvre `/releases/` ; Android demande confirmation pour l’APK.
- **iOS** : App Store / TestFlight uniquement.
- **Web** : PWA / service worker (déjà en place).

## Publication

Les versions sont compilées à partir des tags Git. Voir [le guide de publication](PUBLIER.md).
Le canal HTTPS expose `/releases/info.json` et `/releases/latest.json`. Publier les paquets avant de mettre à jour les manifestes. Vérifier les signatures Tauri avec la clé publique de `src-tauri/tauri.conf.json` et conserver la clé privée hors du dépôt.

## Limites

- AppImage se met à jour ; le `.deb` / binaire nu non (réinstaller ou passer à l’AppImage).
- **Clavier / écran noir / AppImage (NVIDIA + Wayland)** :
  - Clavier PIN : **ne plus dépendre de l’IME**. L’écran de verrouillage
    utilise un `<input type="tel">` + pavé en `pointerdown` (`src/ui/pin-pad.tsx`).
    En plus : binaire Rust / lanceur forcent `GTK_IM_MODULE=simple` (pas `xim`,
    souvent absent) ; AppImage patché (cache immodules neutre +
    `zz-glimium-im-last.sh`) ; relance post-maj via `glimium-launch.sh`.
  - Écran noir : **ne pas** forcer `WEBKIT_DISABLE_DMABUF_RENDERER` ni
    `GDK_BACKEND=x11` (fenêtre grise/noire alors que le DOM est là). Le
    lanceur exporte `__NV_DISABLE_EXPLICIT_SYNC=1`. Repli :
    `GLIMIUM_SAFE_WEBKIT=1`.
- macOS : possible plus tard (même `latest.json` + URL dmg signé).
- Sans clé Tauri, le bureau ne propose pas d’install auto (le reste marche).
