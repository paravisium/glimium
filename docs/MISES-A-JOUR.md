# Mises à jour à distance (sans GitHub)

Canal officiel : **ton Proxmox LXC** + **Cloudflare Tunnel** →
`https://glimium.paravisium.com`

Pas d’obligation d’utiliser GitHub / Microsoft. L’appli vérifie un JSON **chez toi**,
et les binaires de bureau sont **signés** avec ta clé (un miroir trafiqué ne suffit pas).

## Principes produit

- **Rien d’automatique sans accord** : case « Vérifier automatiquement » décochée par défaut.
- **Rien en mode fantôme** : le bouton est désactivé (sinon fuite d’IP hors Tor).
- **Bureau** : signature Tauri avant installation.
- **Android** : ouvre `/releases/` ; Android demande confirmation pour l’APK.
- **iOS** : App Store / TestFlight uniquement.
- **Web** : PWA / service worker (déjà en place).

## Architecture

```
PC (build)  --scp/rsync-->  LXC 192.168.1.51
                            /opt/paravisium/sites/glimium/
                              index.html …     ← web app
                              releases/
                                info.json      ← Android / page
                                latest.json    ← Tauri updater
                                *.AppImage + .sig
                                *.apk
                                   │
                            paravisium-nginx (172.21.0.10)
                                   │
                            tunnel paravisium-web
                                   │
                     https://glimium.paravisium.com
```

Tunnel ID : `809cf1b2-2b78-4b69-9a3c-7a149beccdea`  
Stack Paravisium : `/opt/paravisium/` (voir [PARAVISIUM-DEPLOI.md](PARAVISIUM-DEPLOI.md)).

## DNS (une fois)

Dans Cloudflare → zone **paravisium.com** → DNS :

| Type | Nom | Cible | Proxy |
|------|-----|--------|-------|
| CNAME | `glimium` | `809cf1b2-2b78-4b69-9a3c-7a149beccdea.cfargotunnel.com` | orange (proxied) |

Si `glimium.paravisium.com` était encore attaché à **Pages**, retire d’abord le custom domain
du projet `glimium-web` (Workers & Pages → Custom domains).

La vitrine **paravisium.com** peut rester sur Pages ; seul le sous-domaine **glimium** passe par le LXC.

## Clé de signature bureau

**Déjà générée** sur ce PC : `~/.tauri/glimium.key` (+ `.pub`).
La pubkey est dans `src-tauri/tauri.conf.json`. **Ne jamais committer** la clé privée.
Sauvegarde-la hors machine (sinon plus de mises à jour signées possibles).

Endpoint déjà configuré :

```
https://glimium.paravisium.com/releases/latest.json
```

## Publier une version

```bash
# Web + info.json
bash scripts/publier-sur-lxc.sh

# + APK
bash scripts/publier-sur-lxc.sh --avec-apk

# + AppImage signé (clé Tauri requise)
bash scripts/publier-sur-lxc.sh --avec-bureau
```

Incrémente `version` dans `package.json` et `src-tauri/tauri.conf.json` avant de publier.

## Optionnel : GitHub Actions

Les workflows `.github/workflows/` restent utiles si tu veux compiler Windows/macOS
sur des runners GitHub, puis **récupérer les artifacts** et les pousser quand même
sur le LXC avec `publier-sur-lxc.sh`. Le canal utilisateur reste `glimium.paravisium.com`.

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
