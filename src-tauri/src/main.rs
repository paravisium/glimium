// Glimium bureau : une fenêtre native (WebKitGTK sous Linux, WebView2 sous Windows)
// qui affiche l'interface web de Glimium. Pas de Chromium embarqué : l'appli reste légère.
//
// Fermer la fenêtre la cache seulement : Glimium reste dans la barre système pour
// continuer à recevoir les messages et afficher les notifications. « Quitter » l'arrête.
//
// Mode fantôme : si activé, Tor démarre avec l'appli et toute la vue web passe par lui.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ghost;
mod klenium;
mod relay;

use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

struct GhostState(ghost::Shared);

const MAX_MEDIA_SESSIONS: usize = 8;
const MAX_MEDIA_BYTES: u64 = 256 * 1024 * 1024; // 256 Mo max par fichier

/// Téléchargements de médias vers le dossier Téléchargements système (WebKitGTK/WebView2 ignorent `<a download>` sur blob:).
#[derive(Default)]
struct MediaSaveState {
    files: Mutex<HashMap<String, (std::fs::File, PathBuf, u64)>>,
    next_id: AtomicU64,
}

fn sanitize_filename(raw: &str) -> String {
    let base = raw
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("glimium-media")
        .chars()
        .map(|c| if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') { '-' } else { c })
        .collect::<String>();
    let cleaned = base.trim_matches(['.', ' ']).to_string();
    if cleaned.is_empty() {
        format!("glimium-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))
    } else {
        cleaned.chars().take(180).collect()
    }
}

fn unique_path(dir: &PathBuf, filename: &str) -> PathBuf {
    let candidate = dir.join(filename);
    if !candidate.exists() {
        return candidate;
    }
    let (stem, ext) = match filename.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && e.len() <= 8 => (s, Some(e)),
        _ => (filename, None),
    };
    for i in 1..=9999 {
        let name = match ext {
            Some(e) => format!("{stem}-{i}.{e}"),
            None => format!("{stem}-{i}"),
        };
        let p = dir.join(name);
        if !p.exists() {
            return p;
        }
    }
    dir.join(format!("glimium-{filename}"))
}

#[tauri::command]
fn media_save_begin(app: AppHandle, state: State<MediaSaveState>, filename: String) -> Result<String, String> {
    {
        let map = state.files.lock().unwrap();
        if map.len() >= MAX_MEDIA_SESSIONS {
            return Err("trop de téléchargements simultanés".into());
        }
    }
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().home_dir().map(|h| h.join("Downloads")))
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe = sanitize_filename(&filename);
    let path = unique_path(&dir, &safe);
    let file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    let id = state.next_id.fetch_add(1, Ordering::Relaxed).to_string();
    state.files.lock().unwrap().insert(id.clone(), (file, path, 0));
    Ok(id)
}

#[tauri::command]
fn media_save_chunk(state: State<MediaSaveState>, id: String, data: String) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|e| e.to_string())?;
    let mut map = state.files.lock().unwrap();
    let Some((file, _, written)) = map.get_mut(&id) else {
        return Err("session introuvable".into());
    };
    let next = written.saturating_add(bytes.len() as u64);
    if next > MAX_MEDIA_BYTES {
        if let Some((_, path, _)) = map.remove(&id) {
            let _ = std::fs::remove_file(path);
        }
        return Err("fichier trop volumineux".into());
    }
    if let Err(e) = file.write_all(&bytes) {
        if let Some((_, path, _)) = map.remove(&id) {
            let _ = std::fs::remove_file(path);
        }
        return Err(e.to_string());
    }
    *written = next;
    Ok(())
}

#[tauri::command]
fn media_save_finish(state: State<MediaSaveState>, id: String) -> Result<String, String> {
    let mut map = state.files.lock().unwrap();
    let (mut file, path, _) = map.remove(&id).ok_or_else(|| "session introuvable".to_string())?;
    file.flush().map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Relais d'appel entre amis : état partagé + interrupteur d'arrêt de la tâche de fond.
struct RelayState {
    status: relay::Shared,
    stop: Mutex<Option<tokio::sync::watch::Sender<bool>>>,
}

fn relay_launch(app: &AppHandle, state: &RelayState, cfg: relay::RelayConfig) {
    if let Some(tx) = state.stop.lock().unwrap().take() {
        let _ = tx.send(true);
    }
    let (tx, rx) = tokio::sync::watch::channel(false);
    *state.stop.lock().unwrap() = Some(tx);
    relay::start(cfg, state.status.clone(), rx);
    let _ = app;
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval("document.documentElement.classList.remove('win-hidden')");
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[tauri::command]
async fn klenium_probe() -> Result<Option<klenium::KleniumInfo>, String> {
    tokio::task::spawn_blocking(klenium::probe_blocking)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn klenium_challenge(salt: String, pk: String) -> Result<klenium::KleniumChallengeResult, String> {
    tokio::task::spawn_blocking(move || klenium::challenge_blocking(&salt, &pk))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn ghost_status(state: State<GhostState>) -> ghost::GhostStatus {
    state.0.lock().unwrap().clone()
}

/// Enregistre le choix ; il s'applique au prochain démarrage (la vue web doit être recréée).
#[tauri::command]
fn set_ghost(app: AppHandle, state: State<GhostState>, enabled: bool) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    ghost::save(&dir, &ghost::GhostConfig { enabled }).map_err(|e| e.to_string())?;
    state.0.lock().unwrap().enabled = enabled;
    Ok(())
}

/// Appel entrant : ramène la fenêtre au premier plan (même cachée dans la barre système).
#[tauri::command]
fn show_window(app: AppHandle) {
    show(&app);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.request_user_attention(Some(tauri::UserAttentionType::Critical));
    }
}

/// Ouvre un lien web dans le navigateur du système (jamais dans la fenêtre de l'appli).
/// Seuls les liens http(s) sont acceptés ; l'adresse est passée telle quelle, sans interprétation par un shell.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if url.len() > 4096 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("lien refusé".into());
    }
    let parsed = tauri::Url::parse(&url).map_err(|_| "lien refusé".to_string())?;
    let scheme = parsed.scheme();
    if (scheme != "https" && scheme != "http") || parsed.host_str().is_none() {
        return Err("lien refusé".into());
    }
    let safe = parsed.as_str();
    #[cfg(target_os = "linux")]
    let r = {
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(safe);
        // AppImage : nettoyer l'environnement du montage (/tmp/.mount_*) sinon xdg-open / gio / le navigateur
        // système plantent silencieusement sur les bibliothèques GLib/GTK embarquées.
        for var in [
            "APPDIR",
            "APPIMAGE",
            "ARGV0",
            "OWD",
            "LD_LIBRARY_PATH",
            "GTK_DATA_PREFIX",
            "GTK_EXE_PREFIX",
            "GTK_PATH",
            "GTK_IM_MODULE_FILE",
            "GSETTINGS_SCHEMA_DIR",
            "GI_TYPELIB_PATH",
            "GIO_MODULE_DIR",
            "GDK_PIXBUF_MODULE_FILE",
            "QT_IM_MODULE",
            "PYTHONHOME",
            "PYTHONPATH",
        ] {
            cmd.env_remove(var);
        }
        if let Ok(dirs) = std::env::var("XDG_DATA_DIRS") {
            let cleaned: Vec<&str> = dirs
                .split(':')
                .filter(|d| !d.starts_with("/tmp/.mount_") && !d.starts_with("/tmp/appimage_extracted_"))
                .collect();
            if cleaned.is_empty() {
                cmd.env_remove("XDG_DATA_DIRS");
            } else {
                cmd.env("XDG_DATA_DIRS", cleaned.join(":"));
            }
        }
        cmd.spawn()
    };
    #[cfg(target_os = "windows")]
    let r = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", safe]).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(safe).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

/// Linux : WebRTC + micro/caméra (strictement désactivés en mode fantôme, audit M4/L8).
/// Écran noir NVIDIA/Wayland : géré par le lanceur (`__NV_DISABLE_EXPLICIT_SYNC=1`),
/// pas en coupant l’accélération GPU ici (Never + X11 noircit encore plus).
#[cfg(target_os = "linux")]
fn enable_calls(win: &tauri::WebviewWindow, ghost_enabled: bool) {
    let _ = win.with_webview(move |wv| {
        use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, WebViewExt};
        use webkit2gtk::glib::prelude::Cast;
        let view = wv.inner();
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_webrtc(!ghost_enabled);
            settings.set_enable_media_stream(!ghost_enabled);
            settings.set_enable_mediasource(true);
            settings.set_media_playback_requires_user_gesture(false);
        }
        view.connect_permission_request(move |_, req| {
            if ghost_enabled {
                req.deny();
                return true;
            }
            if req.downcast_ref::<UserMediaPermissionRequest>().is_some() {
                req.allow();
                return true;
            }
            false
        });
    });
}

#[cfg(not(target_os = "linux"))]
fn enable_calls(_win: &tauri::WebviewWindow, _ghost_enabled: bool) {}

#[tauri::command]
fn relay_status(state: State<RelayState>) -> relay::RelayStatus {
    state.status.lock().unwrap().clone()
}

/// Active / coupe le relais d'appel. Interdit en mode fantôme (il exposerait l'adresse IP).
#[tauri::command]
fn set_relay(app: AppHandle, state: State<RelayState>, ghost: State<GhostState>, enabled: bool) -> Result<relay::RelayStatus, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let mut cfg = relay::load(&dir);
    if enabled && ghost.0.lock().unwrap().enabled {
        return Err("indisponible en mode fantôme".into());
    }
    cfg.enabled = enabled;
    if cfg.secret.is_empty() {
        cfg.secret = relay::new_secret();
    }
    relay::save(&dir, &cfg).map_err(|e| e.to_string())?;
    if enabled {
        relay_launch(&app, &state, cfg);
    } else {
        if let Some(tx) = state.stop.lock().unwrap().take() {
            let _ = tx.send(true);
        }
        let mut s = state.status.lock().unwrap();
        s.enabled = false;
        s.state = "off".into();
        s.urls.clear();
        s.username = None;
        s.credential = None;
    }
    Ok(state.status.lock().unwrap().clone())
}

#[derive(serde::Serialize)]
struct PeerTurnCreds {
    username: String,
    credential: String,
    until: u64,
}

/// Génère un couple d'identifiants TURN distinct pour un contact donné (audit M5).
#[tauri::command]
fn relay_credentials_for(app: AppHandle, peer: String) -> Result<PeerTurnCreds, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let cfg = relay::load(&dir);
    if !cfg.enabled || cfg.secret.is_empty() {
        return Err("relais inactif".into());
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let (username, credential, until) = relay::credentials_for(&cfg.secret, &peer, now);
    Ok(PeerTurnCreds { username, credential, until })
}

/// Révoque tous les identifiants donnés aux contacts (nouveau secret).
#[tauri::command]
fn relay_revoke(app: AppHandle, state: State<RelayState>) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let mut cfg = relay::load(&dir);
    cfg.secret = relay::new_secret();
    relay::save(&dir, &cfg).map_err(|e| e.to_string())?;
    if cfg.enabled {
        relay_launch(&app, &state, cfg);
    }
    Ok(())
}

#[tauri::command]
fn restart_app(app: AppHandle) {
    // Après une maj AppImage, la relance directe héritait des variables de l'ancien montage
    // (APPDIR, LD_LIBRARY_PATH, GTK_PATH, GIO_MODULE_DIR…) qui disparaît dès que l'ancien process
    // se ferme → GTK/WebKitGTK et le champ PIN restent figés. On nettoie l'env et on laisse
    // 600 ms à l'ancienne instance pour libérer single-instance et le focus Wayland.
    #[cfg(target_os = "linux")]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let launch = std::path::PathBuf::from(home).join(".local/opt/Glimium/glimium-launch.sh");
            if launch.is_file() {
                let mut cmd = std::process::Command::new("sh");
                cmd.arg("-c").arg("sleep 0.6; exec \"$1\"").arg("_").arg(&launch);
                for var in [
                    "APPDIR",
                    "APPIMAGE",
                    "ARGV0",
                    "OWD",
                    "LD_LIBRARY_PATH",
                    "GTK_DATA_PREFIX",
                    "GTK_EXE_PREFIX",
                    "GTK_PATH",
                    "GTK_IM_MODULE_FILE",
                    "GSETTINGS_SCHEMA_DIR",
                    "GI_TYPELIB_PATH",
                    "GIO_MODULE_DIR",
                    "GDK_PIXBUF_MODULE_FILE",
                    "QT_IM_MODULE",
                ] {
                    cmd.env_remove(var);
                }
                if cmd.spawn().is_ok() {
                    app.exit(0);
                    return;
                }
            }
        }
    }
    app.restart();
}

/// Linux : après une maj Tauri, le process redémarre hors du lanceur shell.
/// Sans ça, ibus / GTK_IM_MODULE_FILE mangent le pavé PIN (chiffres invisibles).
#[cfg(target_os = "linux")]
fn fix_linux_runtime_env() {
    std::env::remove_var("GTK_IM_MODULE_FILE");
    std::env::remove_var("QT_IM_MODULE");
    // Contournements NVIDIA/WebKit hérités d'anciennes versions — toxiques.
    std::env::remove_var("WEBKIT_DISABLE_DMABUF_RENDERER");
    std::env::remove_var("WEBKIT_DISABLE_COMPOSITING_MODE");
    match std::env::var("GLIMIUM_GTK_IM_MODULE") {
        Ok(v) if v.is_empty() => std::env::remove_var("GTK_IM_MODULE"),
        Ok(v) => std::env::set_var("GTK_IM_MODULE", v),
        // `simple` est toujours dans GTK (xim manque souvent → « Loading IM context failed »
        // puis clavier mort). Le PIN UI n'en dépend plus, mais l'IME reste sain.
        Err(_) => std::env::set_var("GTK_IM_MODULE", "simple"),
    }
    if std::env::var_os("GLIMIUM_XMODIFIERS").is_none() {
        std::env::set_var("XMODIFIERS", "@im=none");
    } else if let Ok(v) = std::env::var("GLIMIUM_XMODIFIERS") {
        std::env::set_var("XMODIFIERS", v);
    }
    if std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none() {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
    // GStreamer (WebAudio / appels / wizz) : éviter le crash WebKitWebProcess si lancé en AppImage sans GST_PLUGIN_SYSTEM_PATH_1_0.
    let mut gst_dirs: Vec<String> = std::env::var("GST_PLUGIN_SYSTEM_PATH_1_0")
        .unwrap_or_default()
        .split(':')
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    if let Ok(appdir) = std::env::var("APPDIR") {
        let bundled = format!("{appdir}/usr/lib/gstreamer-1.0");
        if std::path::Path::new(&bundled).is_dir() && !gst_dirs.contains(&bundled) {
            gst_dirs.insert(0, bundled);
        }
    }
    for sys in [
        "/usr/lib/x86_64-linux-gnu/gstreamer-1.0",
        "/usr/lib64/gstreamer-1.0",
        "/usr/lib/gstreamer-1.0",
    ] {
        let s = sys.to_string();
        if std::path::Path::new(sys).is_dir() && !gst_dirs.contains(&s) {
            gst_dirs.push(s);
        }
    }
    if !gst_dirs.is_empty() {
        std::env::set_var("GST_PLUGIN_SYSTEM_PATH_1_0", gst_dirs.join(":"));
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    fix_linux_runtime_env();

    let status: ghost::Shared = Arc::new(Mutex::new(ghost::GhostStatus { state: "off".into(), ..Default::default() }));
    tauri::Builder::default()
        // Relancer Glimium depuis le menu rouvre la fenêtre existante au lieu d'une deuxième appli.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show(app)))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(GhostState(status.clone()))
        .manage(MediaSaveState::default())
        .manage(RelayState { status: Arc::new(Mutex::new(relay::RelayStatus { state: "off".into(), ..Default::default() })), stop: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![ghost_status, set_ghost, restart_app, show_window, open_url, relay_status, set_relay, relay_revoke, relay_credentials_for, media_save_begin, media_save_chunk, media_save_finish, klenium_probe, klenium_challenge])
        .setup(move |app| {
            let mut win = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Glimium")
                .inner_size(1200.0, 820.0)
                .min_inner_size(380.0, 600.0)
                .center();

            let cfg_dir = app.path().app_config_dir()?;
            let cfg = ghost::load(&cfg_dir);
            status.lock().unwrap().enabled = cfg.enabled;
            if cfg.enabled {
                // Audit M4 : source de vérité native + blocage WebRTC avant tout JS de page.
                win = win.initialization_script(
                    "window.__GLIMIUM_GHOST__=true;try{localStorage.setItem('glimium.ghost','1');}catch(e){}\
                     (function(){function B(){throw new Error('Mode fantome: WebRTC desactive');}\
                     for(var k of ['RTCPeerConnection','webkitRTCPeerConnection']){\
                     try{Object.defineProperty(window,k,{value:B,configurable:false});}catch(e){}}})();"
                );
                let data = app.path().app_data_dir()?;
                match ghost::start(data, status.clone()) {
                    Ok(port) => {
                        let url = tauri::Url::parse(&format!("socks5://127.0.0.1:{port}")).expect("adresse proxy");
                        win = win.proxy_url(url);
                    }
                    Err(e) => {
                        // Échec du relais local : on n'ouvre PAS en clair, l'interface affichera l'erreur
                        // et le réseau restera coupé (proxy vers un port fermé).
                        let mut s = status.lock().unwrap();
                        s.active = true;
                        s.state = "error".into();
                        s.error = Some(e.to_string());
                        win = win.proxy_url(tauri::Url::parse("socks5://127.0.0.1:9").unwrap());
                    }
                }
            } else {
                // Synchronise la WebView au démarrage : garantit que localStorage ne reste jamais coincé sur '1'.
                win = win.initialization_script(
                    "window.__GLIMIUM_GHOST__=false;try{localStorage.setItem('glimium.ghost','0');}catch(e){}"
                );
            }
            let main_win = win.build()?;
            let _ = main_win.set_focus();
            enable_calls(&main_win, cfg.enabled);

            // Relais d'appel entre amis (jamais en mode fantôme).
            let rcfg = relay::load(&cfg_dir);
            if rcfg.enabled && !cfg.enabled && !rcfg.secret.is_empty() {
                let st = app.state::<RelayState>();
                relay_launch(app.handle(), &st, rcfg);
            }

            let open = MenuItem::with_id(app, "open", "Ouvrir Glimium", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quitter", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::with_id("glimium")
                .tooltip(if cfg.enabled { "Glimium · mode fantôme" } else { "Glimium" })
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if let Some(wv) = window.app_handle().get_webview_window(window.label()) {
                    let _ = wv.eval("document.documentElement.classList.add('win-hidden')");
                }
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .run(tauri::generate_context!())
        .expect("Glimium n'a pas pu démarrer");
}
