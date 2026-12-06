//! Mode fantôme : tout le trafic réseau de l'interface passe par Tor.
//!
//! - Arti (client Tor officiel, en Rust) tourne dans l'appli : rien à installer.
//! - Un petit serveur SOCKS5 local (127.0.0.1, port aléatoire) fait le pont :
//!   la vue web est configurée pour l'utiliser comme proxy.
//! - Les noms de domaine sont résolus par Tor (pas de fuite DNS).
//! - Si Tor ne démarre pas, les connexions échouent : jamais de repli en clair.

use std::future::Future;
use std::io;
use std::net::IpAddr;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub struct GhostConfig {
    pub enabled: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct GhostStatus {
    /// Mode fantôme demandé (pris en compte au prochain démarrage).
    pub enabled: bool,
    /// Mode fantôme actif dans cette session.
    pub active: bool,
    /// "off" | "starting" | "ready" | "error"
    pub state: String,
    /// Avancement de la connexion au réseau Tor, 0 à 100.
    pub progress: u8,
    pub error: Option<String>,
}

pub type Shared = Arc<Mutex<GhostStatus>>;

fn config_file(dir: &PathBuf) -> PathBuf {
    dir.join("ghost.json")
}

pub fn load(dir: &PathBuf) -> GhostConfig {
    std::fs::read_to_string(config_file(dir))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save(dir: &PathBuf, cfg: &GhostConfig) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(config_file(dir), serde_json::to_string(cfg).unwrap_or_default())
}

// ───────────── Connecteur (Tor en vrai, connexion directe dans les tests) ─────────────

pub trait Duplex: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Duplex for T {}

pub type ConnectFuture = Pin<Box<dyn Future<Output = io::Result<Box<dyn Duplex>>> + Send>>;

pub trait Connector: Send + Sync + 'static {
    fn connect(&self, host: String, port: u16) -> ConnectFuture;
}

struct TorConnector(Arc<arti_client::TorClient<tor_rtcompat::PreferredRuntime>>);

impl Connector for TorConnector {
    fn connect(&self, host: String, port: u16) -> ConnectFuture {
        let client = self.0.clone();
        Box::pin(async move {
            let addr = match host.parse::<IpAddr>() {
                Ok(ip) => arti_client::TorAddr::dangerously_from((ip, port)),
                Err(_) => arti_client::TorAddr::from((host.as_str(), port)),
            }
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidInput, e.to_string()))?;
            let stream = client
                .connect(addr)
                .await
                .map_err(|e| io::Error::new(io::ErrorKind::ConnectionRefused, e.to_string()))?;
            Ok(Box::new(stream) as Box<dyn Duplex>)
        })
    }
}

// ───────────── Serveur SOCKS5 minimal (CONNECT seulement, sans authentification) ─────────────

const REP_OK: u8 = 0x00;
const REP_FAIL: u8 = 0x01;
const REP_HOST: u8 = 0x04;
const REP_CMD: u8 = 0x07;
const REP_ATYP: u8 = 0x08;

async fn reply(sock: &mut TcpStream, code: u8) -> io::Result<()> {
    sock.write_all(&[0x05, code, 0x00, 0x01, 0, 0, 0, 0, 0, 0]).await
}

/// Lit la demande SOCKS5 et renvoie (hôte, port). Ne fait aucune résolution DNS locale.
async fn handshake(sock: &mut TcpStream) -> io::Result<Option<(String, u16)>> {
    let mut head = [0u8; 2];
    sock.read_exact(&mut head).await?;
    if head[0] != 0x05 {
        return Ok(None);
    }
    let mut methods = vec![0u8; head[1] as usize];
    sock.read_exact(&mut methods).await?;
    if !methods.contains(&0x00) {
        sock.write_all(&[0x05, 0xFF]).await?;
        return Ok(None);
    }
    sock.write_all(&[0x05, 0x00]).await?;

    let mut req = [0u8; 4];
    sock.read_exact(&mut req).await?;
    if req[0] != 0x05 {
        return Ok(None);
    }
    if req[1] != 0x01 {
        reply(sock, REP_CMD).await?;
        return Ok(None);
    }
    let host = match req[3] {
        0x01 => {
            let mut b = [0u8; 4];
            sock.read_exact(&mut b).await?;
            IpAddr::from(b).to_string()
        }
        0x04 => {
            let mut b = [0u8; 16];
            sock.read_exact(&mut b).await?;
            IpAddr::from(b).to_string()
        }
        0x03 => {
            let mut len = [0u8; 1];
            sock.read_exact(&mut len).await?;
            let mut b = vec![0u8; len[0] as usize];
            sock.read_exact(&mut b).await?;
            match String::from_utf8(b) {
                Ok(s) if !s.is_empty() => s,
                _ => {
                    reply(sock, REP_HOST).await?;
                    return Ok(None);
                }
            }
        }
        _ => {
            reply(sock, REP_ATYP).await?;
            return Ok(None);
        }
    };
    let mut p = [0u8; 2];
    sock.read_exact(&mut p).await?;
    Ok(Some((host, u16::from_be_bytes(p))))
}

async fn handle(mut sock: TcpStream, conn: Arc<dyn Connector>) {
    let Ok(Some((host, port))) = handshake(&mut sock).await else { return };
    match conn.connect(host, port).await {
        Ok(mut remote) => {
            if reply(&mut sock, REP_OK).await.is_ok() {
                let _ = tokio::io::copy_bidirectional(&mut sock, &mut remote).await;
            }
        }
        Err(_) => {
            let _ = reply(&mut sock, REP_FAIL).await;
        }
    }
}

pub async fn serve(listener: TcpListener, conn: Arc<dyn Connector>) {
    loop {
        if let Ok((sock, peer)) = listener.accept().await {
            // Uniquement la machine elle-même (le port est lié à 127.0.0.1 de toute façon).
            if !peer.ip().is_loopback() {
                continue;
            }
            let c = conn.clone();
            tokio::spawn(handle(sock, c));
        }
    }
}

/// Démarre Tor + le relais SOCKS. Renvoie le port local à donner à la vue web.
pub fn start(data_dir: PathBuf, status: Shared) -> io::Result<u16> {
    // rustls a besoin qu'on choisisse explicitement sa cryptographie (sinon Arti panique).
    let _ = rustls::crypto::ring::default_provider().install_default();
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    std_listener.set_nonblocking(true)?;
    let port = std_listener.local_addr()?.port();
    {
        let mut s = status.lock().unwrap();
        s.active = true;
        s.state = "starting".into();
        s.progress = 0;
    }
    tauri::async_runtime::spawn(async move {
        let set = |state: &str, progress: Option<u8>, err: Option<String>| {
            let mut s = status.lock().unwrap();
            s.state = state.into();
            if let Some(p) = progress {
                s.progress = p;
            }
            s.error = err;
        };
        let listener = match TcpListener::from_std(std_listener) {
            Ok(l) => l,
            Err(e) => return set("error", None, Some(e.to_string())),
        };
        // Banc d'essai (compilation de développement uniquement) : vérifier que la vue web
        // passe bien par le relais local, sans dépendre du réseau Tor.
        #[cfg(debug_assertions)]
        if std::env::var("GLIMIUM_GHOST_TEST").as_deref() == Ok("direct") {
            set("ready", Some(100), None);
            return serve(listener, Arc::new(DebugDirect)).await;
        }
        let cfg = match tor_config(&data_dir) {
            Ok(c) => c,
            Err(e) => return set("error", None, Some(e)),
        };
        let client = match arti_client::TorClient::builder()
            .config(cfg)
            .bootstrap_behavior(arti_client::BootstrapBehavior::OnDemand)
            .create_unbootstrapped()
        {
            Ok(c) => c,
            Err(e) => return set("error", None, Some(e.to_string())),
        };
        // Suivi de la connexion au réseau Tor (pour la barre de progression).
        {
            use futures::StreamExt;
            let mut events = client.bootstrap_events();
            let st = status.clone();
            tokio::spawn(async move {
                while let Some(ev) = events.next().await {
                    #[cfg(debug_assertions)]
                    eprintln!("[ghost] Tor {:.0} % : {}", ev.as_frac() * 100.0, ev);
                    let mut s = st.lock().unwrap();
                    s.progress = (ev.as_frac() * 100.0).round().clamp(0.0, 100.0) as u8;
                    if ev.ready_for_traffic() && s.state != "error" {
                        s.state = "ready".into();
                    }
                }
            });
        }
        {
            let c = client.clone();
            let st = status.clone();
            tokio::spawn(async move {
                if let Err(e) = c.bootstrap().await {
                    #[cfg(debug_assertions)]
                    eprintln!("[ghost] échec de connexion à Tor : {e}");
                    let mut s = st.lock().unwrap();
                    s.state = "error".into();
                    s.error = Some(e.to_string());
                } else {
                    let mut s = st.lock().unwrap();
                    s.state = "ready".into();
                    s.progress = 100;
                }
            });
        }
        serve(listener, Arc::new(TorConnector(client))).await;
    });
    Ok(port)
}

#[cfg(debug_assertions)]
struct DebugDirect;
#[cfg(debug_assertions)]
impl Connector for DebugDirect {
    fn connect(&self, host: String, port: u16) -> ConnectFuture {
        eprintln!("[ghost-test] SOCKS → {host}:{port}");
        Box::pin(async move {
            let s = TcpStream::connect((host.as_str(), port)).await?;
            Ok(Box::new(s) as Box<dyn Duplex>)
        })
    }
}

/// Configuration Arti rangée dans le dossier de données de l'appli.
fn tor_config(dir: &PathBuf) -> Result<arti_client::TorClientConfig, String> {
    arti_client::config::TorClientConfigBuilder::from_directories(dir.join("tor-state"), dir.join("tor-cache"))
        .build()
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Connexion directe (sans Tor) pour tester le relais SOCKS.
    struct Direct;
    impl Connector for Direct {
        fn connect(&self, host: String, port: u16) -> ConnectFuture {
            Box::pin(async move {
                let s = TcpStream::connect((host.as_str(), port)).await?;
                Ok(Box::new(s) as Box<dyn Duplex>)
            })
        }
    }

    async fn echo_server() -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = l.accept().await.unwrap();
                tokio::spawn(async move {
                    let mut b = [0u8; 64];
                    let n = s.read(&mut b).await.unwrap();
                    s.write_all(&b[..n]).await.unwrap();
                });
            }
        });
        port
    }

    async fn proxy() -> u16 {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(serve(l, Arc::new(Direct)));
        port
    }

    async fn socks_connect(proxy: u16, atyp: u8, addr: &[u8], port: u16) -> (TcpStream, [u8; 10]) {
        let mut s = TcpStream::connect(("127.0.0.1", proxy)).await.unwrap();
        s.write_all(&[0x05, 0x01, 0x00]).await.unwrap();
        let mut m = [0u8; 2];
        s.read_exact(&mut m).await.unwrap();
        assert_eq!(m, [0x05, 0x00]);
        let mut req = vec![0x05, 0x01, 0x00, atyp];
        if atyp == 0x03 {
            req.push(addr.len() as u8);
        }
        req.extend_from_slice(addr);
        req.extend_from_slice(&port.to_be_bytes());
        s.write_all(&req).await.unwrap();
        let mut rep = [0u8; 10];
        s.read_exact(&mut rep).await.unwrap();
        (s, rep)
    }

    #[tokio::test]
    async fn relaie_par_nom_de_domaine() {
        let echo = echo_server().await;
        let p = proxy().await;
        let (mut s, rep) = socks_connect(p, 0x03, b"localhost", echo).await;
        assert_eq!(rep[1], REP_OK);
        s.write_all(b"glimium").await.unwrap();
        let mut b = [0u8; 7];
        s.read_exact(&mut b).await.unwrap();
        assert_eq!(&b, b"glimium");
    }

    #[tokio::test]
    async fn relaie_par_ipv4() {
        let echo = echo_server().await;
        let p = proxy().await;
        let (mut s, rep) = socks_connect(p, 0x01, &[127, 0, 0, 1], echo).await;
        assert_eq!(rep[1], REP_OK);
        s.write_all(b"wizz").await.unwrap();
        let mut b = [0u8; 4];
        s.read_exact(&mut b).await.unwrap();
        assert_eq!(&b, b"wizz");
    }

    #[tokio::test]
    async fn refuse_ce_qui_n_est_pas_connect() {
        let p = proxy().await;
        let mut s = TcpStream::connect(("127.0.0.1", p)).await.unwrap();
        s.write_all(&[0x05, 0x01, 0x00]).await.unwrap();
        let mut m = [0u8; 2];
        s.read_exact(&mut m).await.unwrap();
        s.write_all(&[0x05, 0x02, 0x00, 0x01, 127, 0, 0, 1, 0, 80]).await.unwrap(); // BIND
        let mut rep = [0u8; 10];
        s.read_exact(&mut rep).await.unwrap();
        assert_eq!(rep[1], REP_CMD);
    }

    #[tokio::test]
    async fn echec_propre_si_injoignable() {
        let p = proxy().await;
        let (_s, rep) = socks_connect(p, 0x01, &[127, 0, 0, 1], 1).await;
        assert_eq!(rep[1], REP_FAIL);
    }

    #[test]
    fn config_persistante() {
        let dir = std::env::temp_dir().join(format!("glimium-ghost-{}", std::process::id()));
        assert!(!load(&dir).enabled);
        save(&dir, &GhostConfig { enabled: true }).unwrap();
        assert!(load(&dir).enabled);
        let _ = std::fs::remove_dir_all(dir);
    }
}
